// DEFECT-003B regression — local-time timestamp rendering in application.log.
// Deterministic timezone-controlled tests (process.env.TZ only; never the OS clock).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { tzOffsetString, formatLocalIsoTimestamp, toIsoTimestamp } = require('../timestamp.cjs');
const { LoggingService } = require('../loggingService.cjs');

const PREV_TZ = process.env.TZ;
function withTZ(tz, fn) {
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (PREV_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = PREV_TZ;
  }
}

describe('DEFECT-003B — tzOffsetString (no fixed +1 hour)', () => {
  it('formats numeric UTC offsets exactly', () => {
    assert.equal(tzOffsetString(0), '+00:00');
    assert.equal(tzOffsetString(60), '+01:00');
    assert.equal(tzOffsetString(120), '+02:00');
    assert.equal(tzOffsetString(-60), '-01:00');
    assert.equal(tzOffsetString(-240), '-04:00');
    assert.equal(tzOffsetString(-330), '-05:30');
    assert.equal(tzOffsetString(-840), '-14:00');
  });
});

describe('DEFECT-003B — same instant across UTC and local rendering', () => {
  const INSTANT = '2026-10-10T06:15:12.773Z';

  it('renders local time with explicit offset under British Summer Time (+01:00)', () => {
    withTZ('Europe/London', () => {
      const s = formatLocalIsoTimestamp(new Date(INSTANT));
      assert.equal(s, '2026-10-10T07:15:12.773+01:00');
    });
  });

  it('renders UTC itself as +00:00 when the zone is UTC', () => {
    withTZ('UTC', () => {
      const s = formatLocalIsoTimestamp(new Date(INSTANT));
      assert.equal(s, '2026-10-10T06:15:12.773+00:00');
    });
  });

  it('renders a winter/standard-time case (+00:00) deterministically', () => {
    withTZ('Europe/London', () => {
      const s = formatLocalIsoTimestamp(new Date('2026-01-10T12:00:00.000Z'));
      assert.equal(s, '2026-01-10T12:00:00.000+00:00');
    });
  });

  it('renders a non-whole-hour offset (Asia/Kathmandu +05:45)', () => {
    withTZ('Asia/Kathmandu', () => {
      const s = formatLocalIsoTimestamp(new Date(INSTANT));
      assert.equal(s, '2026-10-10T12:00:12.773+05:45');
    });
  });

  it('preserves the exact instant (round trip through Date.parse)', () => {
    withTZ('America/New_York', () => {
      const d = new Date(INSTANT);
      const rendered = formatLocalIsoTimestamp(d);
      assert.ok(rendered);
      assert.equal(Date.parse(rendered), d.getTime());
    });
  });

  it('keeps millisecond precision', () => {
    withTZ('Europe/London', () => {
      const s = formatLocalIsoTimestamp(new Date(INSTANT));
      assert.match(s, /\.773[+-]\d{2}:\d{2}$/);
    });
  });

  it('preserves correct chronological ordering via canonical UTC', () => {
    const times = [new Date('2026-10-10T05:59:59.999Z'), new Date('2026-10-10T06:00:00.000Z'), new Date('2026-10-10T06:15:12.773Z')];
    const utcStrings = times.map((d) => toIsoTimestamp(d));
    const sorted = [...utcStrings].sort();
    assert.equal(sorted[0], '2026-10-10T05:59:59.999Z');
    assert.equal(sorted[2], '2026-10-10T06:15:12.773Z');
  });

  it('interprets an existing UTC log line correctly (instant preserved; display is the only difference)', () => {
    const legacyLine = '[2026-10-10T05:15:12.773Z] [INFO] Build canceled: build_x';
    const m = legacyLine.match(/\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\]/);
    assert.ok(m, 'legacy UTC line parses');
    const instant = Date.parse(m[1]);
    withTZ('Europe/London', () => {
      // The same instant shown as local (+01:00) — the reported one-hour gap.
      assert.equal(formatLocalIsoTimestamp(new Date(instant)), '2026-10-10T06:15:12.773+01:00');
    });
  });
});

describe('DEFECT-003B — LoggingService application.log line format', () => {
  it('writes local-time ISO with explicit offset and keeps canonical UTC in memory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd3ts-'));
    const logFile = path.join(dir, 'application.log');
    try {
      const logger = new LoggingService({ logFilePath: logFile });
      withTZ('Europe/London', () => {
        logger.info('Build progress saved: build_test_001');
      });
      const line = fs.readFileSync(logFile, 'utf8').trim();
      assert.match(line, /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+01:00\] \[INFO\] Build progress saved: build_test_001$/);
      assert.ok(!line.includes('Z]'), 'application.log must not show raw UTC Z display');
      // Canonical UTC retained for machine-level consumers.
      const entry = logger.getDiagnosticsSummary().recentLogs.find((l) => l.message === 'Build progress saved: build_test_001');
      assert.ok(entry && /Z$/.test(entry.timestamp), 'in-memory canonical timestamp stays UTC');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses the machine offset, not a fixed +1h (UTC zone => +00:00 in the file)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd3ts-'));
    const logFile = path.join(dir, 'application.log');
    try {
      const logger = new LoggingService({ logFilePath: logFile });
      withTZ('UTC', () => {
        logger.info('Build progress saved: build_test_002');
      });
      const line = fs.readFileSync(logFile, 'utf8').trim();
      assert.match(line, /\+00:00\] \[INFO\] Build progress saved: build_test_002$/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});