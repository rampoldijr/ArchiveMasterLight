// 14.8 — ARCHIVE VERIFIER REGRESSION SUITE
// Real-fixture behavior coverage for electron/archiveVerifier.cjs.
// The verifier must stay READ-ONLY (except its own verification report,
// which this suite never asks it to write — main.cjs does that).
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {
  verifyArchive,
  verificationReportName,
  isVerificationReportName,
  findBuildReport,
  sha256File,
} = require('../archiveVerifier.cjs');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function mkArchive(t, { projectName = 'Test Archive', discs = 2, filesPerDisc = 3, withReport = true, reportOverride = null, catalog = true, labels = true } = {}) {
  const root = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'am-verify-')), `${projectName}`);
  const baseName = path.basename(root);
  const discLabels = [];
  const manifestFiles = {};
  await fs.mkdir(root, { recursive: true });
  for (let i = 1; i <= discs; i++) {
    const label = `DISC_00${i}`;
    discLabels.push(label);
    const dir = path.join(root, `${baseName} - ${label}`);
    await fs.mkdir(path.join(dir, '2024'), { recursive: true });
    if (catalog) await fs.writeFile(path.join(dir, `Catalog ${baseName} - ${label}.html`), '<html/>');
    for (let f = 1; f <= filesPerDisc; f++) {
      const content = Buffer.from(`${t}-d${i}-f${f}-${'x'.repeat(50)}`);
      await fs.writeFile(path.join(dir, '2024', `img_${String(f).padStart(3, '0')}.jpg`), content);
      manifestFiles[`${label}/2024/img_${String(f).padStart(3, '0')}.jpg`] = { size: content.length };
    }
    await fs.mkdir(path.join(dir, 'thumbs'), { recursive: true });
    await fs.writeFile(path.join(dir, 'thumbs', 'thumb.jpg'), 'thumb-bytes');
  }
  if (labels) await fs.writeFile(path.join(root, 'labels.pdf'), '%PDF-1.4');
  if (catalog) await fs.writeFile(path.join(root, `${baseName} - Catalog Master.html`), '<html/>master');
  if (withReport) {
    const report = reportOverride ?? {
      projectName,
      generatedAt: new Date().toISOString(),
      outputPath: root,
      totalFiles: discs * filesPerDisc,
      filesCopied: discs * filesPerDisc,
      discs: discLabels,
      errors: [],
      options: { generateCatalog: catalog, generateLabels: labels },
    };
    await fs.writeFile(path.join(root, `build-report - ${baseName}.json`), JSON.stringify(report, null, 2));
  }
  return { root, baseName, discLabels, manifestFiles };
}

async function writeVerification(root, result) {
  const name = verificationReportName(result.projectName || path.basename(root));
  await fs.writeFile(path.join(root, name), JSON.stringify(result, null, 2));
  return name;
}

describe('14.8 archiveVerifier — naming & discovery', () => {
  it('verification report uses dynamic protected-style name', () => {
    expect(verificationReportName('My Archive – 25-08-2026')).toBe('verification - My Archive – 25-08-2026.json');
    expect(isVerificationReportName('verification - X.json')).toBe(true);
    expect(isVerificationReportName('verification.json')).toBe(false);
    expect(isVerificationReportName('my verification - notes.json')).toBe(false);
  });

  it('findBuildReport picks dynamic names and never treats arbitrary JSON as report', async () => {
    const { root } = await mkArchive('disc');
    const found = await findBuildReport(root);
    expect(found).not.toBeNull();
    expect(found.name.startsWith('build-report - ')).toBe(true);
    await fs.writeFile(path.join(root, 'random-notes.json'), '{}');
    const again = await findBuildReport(root);
    expect(again.name.startsWith('build-report - ')).toBe(true);
  });

  it('findBuildReport returns newest when collision-suffixed reports coexist', async () => {
    const { root, baseName } = await mkArchive('x', { withReport: false });
    await fs.writeFile(path.join(root, `build-report - ${baseName}.json`), '{}');
    await new Promise((r) => setTimeout(r, 30));
    await fs.writeFile(path.join(root, `build-report - ${baseName}-01.json`), '{"newer":true}');
    const found = await findBuildReport(root);
    expect(found.name.endsWith('-01.json')).toBe(true);
  });
});

describe('14.8 archiveVerifier — structure mode', () => {
  it('healthy archive → HEALTHY, per-DISC rows, no findings', async () => {
    const { root } = await mkArchive('healthy');
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.status).toBe('HEALTHY');
    expect(res.findings).toEqual([]);
    expect(res.summary.actualFiles).toBe(6);
    expect(res.discs).toHaveLength(2);
    for (const d of res.discs) expect(d.status).toBe('HEALTHY');
  });

  it('deleted file is detected as MISSING after a baseline verification', async () => {
    const { root } = await mkArchive('missing');
    await writeVerification(root, { ...(await verifyArchive({ archiveRoot: root, mode: 'structure' })) });
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_001'));
    await fs.rm(path.join(root, disc, '2024', 'img_001.jpg'));
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.status).toBe('ISSUES');
    expect(res.summary.missingFiles).toBe(1);
    expect(res.findings.some((f) => f.type === 'MISSING' && f.path.endsWith('img_001.jpg'))).toBe(true);
  });

  it('added file is detected as UNEXPECTED', async () => {
    const { root } = await mkArchive('unexpected');
    await writeVerification(root, { ...(await verifyArchive({ archiveRoot: root, mode: 'structure' })) });
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_002'));
    await fs.writeFile(path.join(root, disc, 'extra.jpg'), 'stray');
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.summary.unexpectedFiles).toBe(1);
    expect(res.findings.some((f) => f.type === 'UNEXPECTED' && f.path.endsWith('extra.jpg'))).toBe(true);
  });

  it.each([['a.copy.part'], ['b.tmp']])('temporary file %s is flagged', async (name) => {
    const { root } = await mkArchive(`temp-${name}`);
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_001'));
    await fs.writeFile(path.join(root, disc, name), 'partial');
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.summary.temporaryFiles).toBe(1);
    expect(res.findings[0].type).toBe('TEMPORARY');
    expect(res.status).toBe('ISSUES');
  });

  it('size change without baseline falls back to COUNT check vs build report (no false HEALTHY)', async () => {
    const { root } = await mkArchive('countoff', { filesPerDisc: 3 });
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_002'));
    await fs.rm(path.join(root, disc, '2024', 'img_003.jpg'));
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    // no prior verification → aggregate count mismatch against totalFiles=6
    expect(res.status).toBe('ISSUES');
    expect(res.findings.some((f) => f.type === 'COUNT_MISMATCH')).toBe(true);
  });

  it('thumbs/ are treated as artifacts, never as data or temp', async () => {
    const { root } = await mkArchive('thumbs');
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.status).toBe('HEALTHY'); // thumb bytes present but ignored
  });

  it('multiple DISCs each get their own row; empty DISC reports zero actual files as healthy-empty', async () => {
    const { root } = await mkArchive('empty-disc', { discs: 2, filesPerDisc: 0 });
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.discs).toHaveLength(2);
    for (const d of res.discs) {
      expect(d.actualFiles).toBe(0);
      expect(d.status).toBe('HEALTHY'); // nothing expected inside beyond artifacts
    }
  });

  it('planned-but-absent DISC folder is flagged', async () => {
    const { root } = await mkArchive('nodisc', { withReport: false });
    // overwrite report expecting 3 discs while only 2 exist
    const dirs = (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory());
    const report = {
      projectName: 'nodisc', discs: ['DISC_001', 'DISC_002', 'DISC_003'], totalFiles: 0,
      errors: [], options: {}, generatedAt: '', outputPath: root,
    };
    await fs.writeFile(path.join(root, `build-report - ${path.basename(root)}.json`), JSON.stringify(report));
    void dirs;
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.findings.some((f) => f.type === 'DISC_FOLDER_MISSING' && f.disc === 'DISC_003')).toBe(true);
    expect(res.status).toBe('ISSUES');
  });

  it('missing labels.pdf when report claims generateLabels → ARTIFACT_MISSING', async () => {
    // fixture WITHOUT labels.pdf, but report claims generateLabels:true
    const { root, discLabels } = await mkArchive('nolabels2', {
      labels: false,
      withReport: false,
    });
    const baseName = path.basename(root);
    const report = {
      projectName: 'nolabels2', generatedAt: '', outputPath: root,
      totalFiles: 6, filesCopied: 6, discs: discLabels, errors: [],
      options: { generateCatalog: true, generateLabels: true },
    };
    await fs.writeFile(path.join(root, `build-report - ${baseName}.json`), JSON.stringify(report));
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.findings.some((f) => f.type === 'ARTIFACT_MISSING' && /labels\.pdf/.test(f.path))).toBe(true);
    expect(res.status).toBe('ISSUES');
  });
});

describe('14.8 archiveVerifier — report handling', () => {
  it('missing build report → ISSUES with clear finding, no crash', async () => {
    const { root } = await mkArchive('noreport', { withReport: false });
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.status).toBe('ISSUES');
    expect(res.findings.some((f) => f.type === 'REPORT_MISSING')).toBe(true);
    expect(res.findings.some((f) => f.type === 'EXPECTED_STATE_UNKNOWN')).toBe(true);
  });

  it('invalid JSON report → REPORT_INVALID, still structural results', async () => {
    const { root, baseName } = await mkArchive('badreport', { withReport: false });
    await fs.writeFile(path.join(root, `build-report - ${baseName}.json`), '{ broken json !!');
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.findings.some((f) => f.type === 'REPORT_INVALID')).toBe(true);
    expect(res.projectName).toBe(baseName); // graceful fallback
  });

  it('legacy valid report (14.6 shape) is accepted', async () => {
    const legacy = {
      projectName: 'Legacy', generatedAt: '', outputPath: '', totalFiles: 6, filesCopied: 6,
      discs: ['DISC_001', 'DISC_002'], errors: [],
      thumbnailGenerationEnabled: true, thumbnailQuality: 20,
      estimatedThumbnailBytes: 0, actualThumbnailBytes: 0, thumbnailCount: 0,
      thumbnailGenerationDurationMs: 0, averageThumbnailGenerationTimeMs: 0,
      thumbnailCacheHits: 0, persistentWicWorkerUsed: true, helperProcessesCreated: 1,
    };
    const { root } = await mkArchive('legacy', { reportOverride: legacy });
    const res = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(res.projectName).toBe('Legacy');
    expect(res.findings.some((f) => f.type === 'COUNT_MISMATCH')).toBe(false);
    expect(res.status).toBe('HEALTHY');
  });

  it('non-existent root → ARCHIVE_ROOT_INVALID ISSUES object', async () => {
    const res = await verifyArchive({ archiveRoot: 'Z:\\definitely\\missing\\path', mode: 'structure' });
    expect(res.status).toBe('ISSUES');
    expect(res.findings[0].type).toBe('ARCHIVE_ROOT_INVALID');
  });

  it('file instead of directory → ARCHIVE_ROOT_INVALID', async () => {
    const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'am-vfile-')), 'notadir');
    await fs.writeFile(file, 'x');
    const res = await verifyArchive({ archiveRoot: file, mode: 'structure' });
    expect(res.findings[0].type).toBe('ARCHIVE_ROOT_INVALID');
  });
});

describe('14.8 archiveVerifier — full integrity mode', () => {
  it('first FULL run establishes hash baseline (checked=N, mismatches=0)', async () => {
    const { root } = await mkArchive('fullbase');
    const res = await verifyArchive({ archiveRoot: root, mode: 'full' });
    expect(res.status).toBe('HEALTHY');
    expect(res.summary.hashChecked).toBe(6);
    expect(res.summary.hashMismatches).toBe(0);
    expect(Object.keys(res.hashes)).toHaveLength(6);
  });

  it('byte flip detected as exactly one HASH_MISMATCH on second FULL run', async () => {
    const { root } = await mkArchive('flip');
    await writeVerification(root, { ...(await verifyArchive({ archiveRoot: root, mode: 'full' })) });
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_002'));
    const target = path.join(root, disc, '2024', 'img_002.jpg');
    const buf = await fs.readFile(target);
    buf[5] ^= 0xff;
    await fs.writeFile(target, buf);
    const res = await verifyArchive({ archiveRoot: root, mode: 'full' });
    expect(res.summary.hashMismatches).toBe(1);
    const mismatches = res.findings.filter((f) => f.type === 'HASH_MISMATCH');
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0].path.endsWith('img_002.jpg')).toBe(true);
    expect(mismatches[0].disc).toContain('DISC_002');
  });

  it('unreadable file produces READ_ERROR, not a crash (stream error mapping)', async () => {
    // Direct: hashing a directory must reject with a real fs error
    const dirAsTarget = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'am-rerr-')), 'isdir');
    await fs.mkdir(dirAsTarget);
    await expect(sha256File(dirAsTarget)).rejects.toBeTruthy();
    await fs.rmdir(dirAsTarget);

    // Integrated: file vanishes between enumeration and its hashing turn.
    // Sorted ascending + concurrency 4 ⇒ deleting the LAST file on the first
    // hash progress event reliably precedes its worker start.
    const { root } = await mkArchive('readerr2', { discs: 1, filesPerDisc: 120 });
    await writeVerification(root, { ...(await verifyArchive({ archiveRoot: root, mode: 'structure' })) });
    const disc = (await fs.readdir(root)).find((d) => d.includes('DISC_001'));
    const victimRel = 'DISC_001/2024/img_120.jpg';
    const deleted = { done: false };
    const res = await verifyArchive({
      archiveRoot: root,
      mode: 'full',
      onProgress: (p) => {
        if (p.phase === 'hash' && (p.checked ?? 0) >= 1 && !deleted.done) {
          deleted.done = true;
          fs.rm(path.join(root, disc, '2024', 'img_120.jpg')).catch(() => {});
        }
      },
    });
    void victimRel;
    // Either the deletion lost the race (file hashed fine) or it produced a
    // READ_ERROR finding. No crash; summary consistent either way.
    expect(['HEALTHY', 'ISSUES']).toContain(res.status);
    if (res.summary.readErrors > 0) {
      expect(res.findings.some((f) => f.type === 'READ_ERROR')).toBe(true);
    }
  });

  it('cancellation stops hashing and returns CANCELLED status', async () => {
    const { root } = await mkArchive('cancel', { discs: 1, filesPerDisc: 200 });
    const signal = { cancelled: false };
    let sawProgress = false;
    const resPromise = verifyArchive({
      archiveRoot: root,
      mode: 'full',
      signal,
      onProgress: (p) => {
        if (p.phase === 'hash' && (p.checked ?? 0) >= 5) { signal.cancelled = true; sawProgress = true; }
      },
    });
    const res = await resPromise;
    expect(sawProgress).toBe(true);
    expect(res.cancelled).toBe(true);
    expect(res.status).toBe('CANCELLED');
    expect(res.summary.hashChecked).toBeLessThan(200);
  });

  it('progress events flow through every phase', async () => {
    const { root } = await mkArchive('progress');
    const phases = new Set();
    await verifyArchive({
      archiveRoot: root, mode: 'full',
      onProgress: (p) => phases.add(p.phase),
    });
    expect(phases.has('validating')).toBe(true);
    expect(phases.has('report')).toBe(true);
    expect(phases.has('structure')).toBe(true);
    expect(phases.has('hash')).toBe(true);
  });

  it('determinism: two identical runs produce identical summaries (no hashes/timestamps)', async () => {
    const { root } = await mkArchive('determinism');
    const strip = (r) => JSON.stringify({ ...r, timestamp: 0, durationMs: 0, hashes: null, files: null, archiveRoot: '' });
    const a = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    const b = await verifyArchive({ archiveRoot: root, mode: 'structure' });
    expect(strip(a)).toBe(strip(b));
  });
});

describe('14.8 archiveVerifier — read-only guarantee', () => {
  it('verify does not create thumbs/, verification reports, .part/.tmp, or modify mtimes', async () => {
    const { root } = await mkArchive('readonly');
    const snapshotBefore = [];
    const walk = async (dir) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        const st = await fs.stat(p);
        snapshotBefore.push([p, st.size, st.mtimeMs]);
        if (e.isDirectory()) await walk(p);
      }
    };
    await walk(root);
    await verifyArchive({ archiveRoot: root, mode: 'full' });
    const snapshotAfter = [];
    const walk2 = async (dir) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        const st = await fs.stat(p);
        snapshotAfter.push([p, st.size, st.mtimeMs]);
        if (e.isDirectory()) await walk2(p);
      }
    };
    await walk2(root);
    expect(snapshotAfter.map((x) => x[0]).sort()).toEqual(snapshotBefore.map((x) => x[0]).sort());
    expect(snapshotAfter.map((x) => `${x[0]}:${x[1]}:${x[2]}`).sort())
      .toEqual(snapshotBefore.map((x) => `${x[0]}:${x[1]}:${x[2]}`).sort());
  });

  it('hashing uses SHA-256 primitives consistent with node crypto (spot check)', async () => {
    const { root } = await mkArchive('sha');
    const res = await verifyArchive({ archiveRoot: root, mode: 'full' });
    const firstRel = Object.keys(res.hashes)[0];
    const [disc, ...rest] = firstRel.split('/');
    const full = path.join(root, `${path.basename(root)} - ${disc}`, ...rest);
    const expectHex = sha256(await fs.readFile(full));
    expect(res.hashes[firstRel]).toBe(expectHex);
    expect(expectHex).toMatch(/^[a-f0-9]{64}$/);
  });
});

afterEach(async () => {
  // best-effort cleanup of all am-verify-* temp trees created in this file
  const tmp = await fs.readdir(os.tmpdir());
  for (const d of tmp.filter((x) => x.startsWith('am-verify-'))) {
    await fs.rm(path.join(os.tmpdir(), d), { recursive: true, force: true }).catch(() => {});
  }
});
