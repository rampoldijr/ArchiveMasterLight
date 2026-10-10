// AM-DEFECT-002 regression — MID-DISC RESUME AND FALSE COMPLETION REPAIR.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { executeBuild } = require('../buildExecution.cjs');
const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function makePlan(srcDir) {
  const conf = [
    ['DISC_001', ['a1.dat', 'a2.dat']],
    ['DISC_002', ['b1.dat', 'b2.dat', 'b3.dat', 'b4.dat', 'b5.dat', 'b6.dat', 'b7.dat', 'b8.dat']],
    ['DISC_003', ['c1.dat', 'c2.dat']],
  ];
  const discs = [];
  let totalBytes = 0;
  let totalFiles = 0;
  for (const [label, names] of conf) {
    const files = [];
    for (const name of names) {
      files.push({
        name,
        path: path.join(srcDir, name),
        sizeBytes: 0,
        sha256: null,
        destPath: name.replace(/\.dat$/, '') + '/' + name,
        disc: label,
      });
    }
    discs.push({ label, files, totalBytes: 0, totalFiles: files.length });
    totalFiles += files.length;
  }
  const plan = { profileLabel: 'Custom', effectiveCapacityBytes: 10 * 1024 * 1024, safetyMarginPercent: 0, totalBytes, totalFiles, discs };
  return { plan, filesByDisc: Object.fromEntries(discs.map((d) => [d.label, d.files])) };
}

function dataFileCount(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name !== '.archive-state.json' && !/\.part$/.test(e.name)) n += 1;
    }
  };
  walk(dir);
  return n;
}

let tmpRoot;

describe('DEFECT-002 — mid-disc resume and false-completion repair', () => {
  beforeAll(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-defect002-'));
  });
  afterAll(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  async function newCase() {
    const srcDir = path.join(tmpRoot, 'src-' + Math.random().toString(36).slice(2));
    const destDir = path.join(tmpRoot, 'dest-' + Math.random().toString(36).slice(2));
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
    return { srcDir, destDir };
  }

  function populate(srcDir, filesByDisc) {
    for (const discFiles of Object.values(filesByDisc)) {
      for (const f of discFiles) {
        const content = Buffer.from(f.name + '|' + f.disc + '|' + crypto.randomBytes(24).toString('hex'));
        fs.writeFileSync(f.path, content);
        f.sizeBytes = content.length;
        f.sha256 = sha(content);
      }
    }
  }

  function options(extra = {}) {
    return { checkCapacity: false, parallelCopies: 1, verifyAfterCopy: true, safetyMargin: 0, forceFresh: true, ...extra };
  }

  it('cancelling mid-DISC_002 does NOT seal that disc; resume processes every remaining file (no false COMPLETED)', async () => {
    const { srcDir, destDir } = await newCase();
    const { plan, filesByDisc } = makePlan(srcDir);
    populate(srcDir, filesByDisc);

    let cancelled = false;
    const progressStatuses = [];
    const r1 = await executeBuild({
      plan, outputPath: destDir, destinations: [{ id: 'd1', path: destDir }], sourceFolders: [srcDir], projectId: 'proj-d2-01', projectName: 'TestD2',
      options: options({}),
      shouldStop: () => cancelled,
      waitIfPaused: async () => !cancelled,
      onProgress: (p) => {
        progressStatuses.push(p.status);
        if (!cancelled && p.currentDisc === 'DISC_002' && typeof p.filesCopied === 'number' && p.filesCopied >= 4) cancelled = true;
      },
    });
    assert.equal(r1.status, 'canceled', 'run 1 must be reported canceled, not completed');
    assert.equal(r1.success, false);
    assert.ok(!progressStatuses.includes('complete'), 'must not emit completion during cancellation');

    const statePath = path.join(destDir, '.archive-state.json');
    assert.equal(fs.existsSync(statePath), true, 'checkpoint must be persisted on cancel');
    const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(st.discStartIndex, 1, 'interrupted DISC_002 (index 1) must NOT be sealed; discStartIndex must stay at 1');
    assert.notEqual(st.status, 'COMPLETED', 'persisted status must not be COMPLETED while files are unaccounted');

    const r2 = await executeBuild({
      plan, outputPath: destDir, destinations: [{ id: 'd1', path: destDir }], sourceFolders: [srcDir], projectId: 'proj-d2-01', projectName: 'TestD2',
      options: options({ forceFresh: false }),
    });
    assert.equal(r2.success, true, 'resume must complete successfully (got ' + r2.status + ')');
    assert.equal(r2.status, 'complete');
    assert.equal(r2.filesArchived, plan.totalFiles, 'all planned files must be archived after resume');
    assert.ok(r2.filesCopied < plan.totalFiles, 'resume must not re-copy already-verified files (session=' + r2.filesCopied + ' vs total=' + plan.totalFiles + ')');
    assert.equal(dataFileCount(destDir), plan.totalFiles, 'physical destination must contain every planned file');
    assert.equal(r2.destinationMapping.DISC_001, destDir);
    assert.equal(r2.destinationMapping.DISC_002, destDir);
  });

  it('legacy stale discStartIndex (past a partial disc) cannot hide unresolved planned files; resume heals', async () => {
    const { srcDir, destDir } = await newCase();
    const { plan, filesByDisc } = makePlan(srcDir);
    populate(srcDir, filesByDisc);
    const disc1 = plan.discs[0];
    const disc2 = plan.discs[1];

    const copyPhysical = async (disc, subset) => {
      for (const f of subset) {
        const df = path.join(destDir, 'TestD2 - ' + disc.label, f.destPath);
        await fsp.mkdir(path.dirname(df), { recursive: true });
        await fsp.copyFile(f.path, df);
      }
    };
    await copyPhysical(disc1, disc1.files);
    await copyPhysical(disc2, disc2.files.slice(0, 2));

    const statePath = path.join(destDir, 'legacy', '.archive-state.json');
    await fsp.mkdir(path.dirname(statePath), { recursive: true });
    const copied = [
      ...disc1.files.map((f) => path.join(destDir, 'TestD2 - DISC_001', f.destPath)),
      ...disc2.files.slice(0, 2).map((f) => path.join(destDir, 'TestD2 - DISC_002', f.destPath)),
    ];
    await fsp.writeFile(statePath, JSON.stringify({
      buildId: 'build_legacy', outputPath: destDir, projectId: 'proj-d2-02', projectName: 'TestD2',
      status: 'PAUSED', paused: true, discStartIndex: 2, copied: copied.map((p) => p.replace(/\//g, '\\')),
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      errors: [], destinations: [{ id: 'd1', path: destDir }], destinationMapping: { DISC_001: destDir, DISC_002: destDir },
      exhaustedDestinations: [], plan,
    }, null, 2));

    const r = await executeBuild({
      plan, outputPath: destDir, destinations: [{ id: 'd1', path: destDir }], sourceFolders: [srcDir], projectId: 'proj-d2-02', projectName: 'TestD2',
      options: options({ statePath, forceFresh: false }),
    });
    assert.equal(r.success, true, 'legacy sealed-but-incomplete state must be healed (got ' + r.status + ')');
    assert.equal(r.filesArchived, plan.totalFiles, 'all planned files must be archived after healing');
    assert.equal(dataFileCount(destDir), plan.totalFiles, 'physical destination complete after healing');
  });

  it('a missing source is a blocking validation failure — never a COMPLETED result', async () => {
    const { srcDir, destDir } = await newCase();
    const { plan, filesByDisc } = makePlan(srcDir);
    populate(srcDir, filesByDisc);
    const victim = filesByDisc.DISC_003[0];
    await fsp.unlink(victim.path);

    await assert.rejects(
      () => executeBuild({ plan, outputPath: destDir, destinations: [{ id: 'd1', path: destDir }], sourceFolders: [srcDir], projectId: 'proj-d2-03', projectName: 'TestD2Fail', options: options({}) }),
      (err) => /no longer exists|PRE_BUILD_VALIDATION_FAILED/i.test(String(err && (err.message || err))),
      'missing planned source must be a blocking validation failure'
    );
    const statePath = path.join(destDir, '.archive-state.json');
    assert.equal(fs.existsSync(statePath), false, 'no persisted state may claim completion when validation blocks');
  });

  it('multiple pause/resume cycles retain a monotonic, correct per-file ledger', async () => {
    const { srcDir, destDir } = await newCase();
    const { plan, filesByDisc } = makePlan(srcDir);
    populate(srcDir, filesByDisc);
    let pauseCount = 0;
    let paused = false;
    const filesSeen = [];
    const r = await executeBuild({
      plan, outputPath: destDir, destinations: [{ id: 'd1', path: destDir }], sourceFolders: [srcDir], projectId: 'proj-d2-04', projectName: 'TestD2P',
      options: options({}),
      waitIfPaused: async () => { while (paused) { await new Promise((res) => setTimeout(res, 10)); } return true; },
      onProgress: (p) => {
        if (typeof p.filesCopied === 'number') filesSeen.push(p.filesCopied);
        if (pauseCount < 2 && typeof p.filesCopied === 'number' && p.filesCopied >= (pauseCount + 1) * 4) {
          paused = true; pauseCount += 1;
          setTimeout(() => { paused = false; }, 20);
        }
      },
    });
    assert.equal(r.success, true, 'pause/resume cycles must complete (got ' + r.status + ')');
    assert.equal(r.filesArchived, plan.totalFiles);
    assert.equal(dataFileCount(destDir), plan.totalFiles, 'no duplicate physical data after pause/resume');
    const monotonic = filesSeen.every((v, i, a) => i === 0 || v >= a[i - 1]);
    assert.equal(monotonic, true, 'filesCopied must be monotonic (' + JSON.stringify(filesSeen) + ')');
  });
});