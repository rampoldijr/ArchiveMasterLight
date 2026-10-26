// Focused test suite: Light Edition Pre-Build Capacity Validation Gate
// Validates:
// - TC-LIGHT-CAP-01: Sufficient capacity authorizes Build
// - TC-LIGHT-CAP-02: Insufficient capacity blocks Build before any disk write
// - TC-LIGHT-CAP-03: Multi-destination feasible distribution authorizes Build
// - TC-LIGHT-CAP-04A: Aggregate space sufficient, but oversized file (Case B) blocks Build
// - TC-LIGHT-CAP-04B: Aggregate space sufficient, but bin-packing fragmentation leaves unallocated files -> blocks Build
// - TC-LIGHT-CAP-05: Safety Margin strictly applied (gross free > project, but safe usable < project) -> blocks Build
// - TC-LIGHT-CAP-06: Revalidation after adding/replacing destination unlocks Build
// - TC-LIGHT-CAP-07: Pro edition behavior strictly preserved (insufficient capacity produces WARNING/INFORMATIONAL, not BLOCKING)
// - TC-LIGHT-CAP-08: Localization coverage across all 5 supported languages (en, pt, es, de, fr)

const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const planEngine = require('../plan.cjs');
const { validatePreBuild, CONFLICT_CODES, VALIDATION_SEVERITY } = require('../preBuildValidation.cjs');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');

const MB = 1024 * 1024;

describe('Light Edition Pre-Build Capacity Gate Suite (TC-LIGHT-CAP)', () => {
  let tmpDir;
  let sourceDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-light-cap-'));
    sourceDir = path.join(tmpDir, 'source');
    await fs.mkdir(sourceDir, { recursive: true });
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
  });

  afterEach(async () => {
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  async function createSourceFile(relPath, sizeBytes, fillByte = 'L') {
    const full = path.join(sourceDir, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const buf = Buffer.alloc(sizeBytes, fillByte);
    await fs.writeFile(full, buf);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      path: full,
      name: path.basename(relPath),
      sizeBytes,
      sha256: hash,
      date: '2026-10-26T12:00:00Z',
    };
  }

  // TC-LIGHT-CAP-01: Sufficient capacity authorizes Build
  it('TC-LIGHT-CAP-01: Sufficient destination capacity allows Light build to proceed without blocking', async () => {
    const f1 = await createSourceFile('data1.bin', 10 * MB);
    const destDir = path.join(tmpDir, 'dest_sufficient');
    await fs.mkdir(destDir, { recursive: true });

    // Simulate 200 MB free space (safe usable at 5% margin is 190 MB, > 10 MB)
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(200 * MB);

    const plan = {
      totalBytes: 10 * MB,
      projectedTotalBytes: 10 * MB,
      distributionFeasible: true,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
      },
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir,
        totalBytes: 10 * MB,
        projectedTotalBytes: 10 * MB,
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest1', path: destDir, order: 0 }],
      isLightEdition: true,
    });

    expect(result.valid).toBe(true);
    expect(result.canProceed).toBe(true);
    expect(result.summary.blockingCount).toBe(0);
    const capBlocking = result.conflicts.filter((c) => c.severity === VALIDATION_SEVERITY.BLOCKING);
    expect(capBlocking.length).toBe(0);
  });

  // TC-LIGHT-CAP-02: Insufficient capacity blocks Build before any disk write
  it('TC-LIGHT-CAP-02: Insufficient aggregate capacity blocks Light build with BLOCKING conflict before any write', async () => {
    const f1 = await createSourceFile('data_large.bin', 100 * MB);
    const destDir = path.join(tmpDir, 'dest_small');
    await fs.mkdir(destDir, { recursive: true });

    // Simulate only 30 MB free space
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(30 * MB);

    const plan = {
      totalBytes: 100 * MB,
      projectedTotalBytes: 100 * MB,
      distributionFeasible: false,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT',
      },
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir,
        totalBytes: 100 * MB,
        projectedTotalBytes: 100 * MB,
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    // 1. validatePreBuild directly
    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest1', path: destDir, order: 0 }],
      isLightEdition: true,
    });

    expect(result.valid).toBe(false);
    expect(result.canProceed).toBe(false);
    expect(result.summary.blockingCount).toBeGreaterThanOrEqual(1);

    const capBlocking = result.conflicts.filter(
      (c) => c.severity === VALIDATION_SEVERITY.BLOCKING &&
             (c.code === CONFLICT_CODES.AGGREGATE_CAPACITY_INSUFFICIENT ||
              c.code === CONFLICT_CODES.CAPACITY_INSUFFICIENT ||
              c.code === CONFLICT_CODES.PLAN_INFEASIBLE)
    );
    expect(capBlocking.length).toBeGreaterThanOrEqual(1);

    // 2. executeBuild must throw PRE_BUILD_VALIDATION_FAILED and NOT create outputPath
    const outputPath = path.join(destDir, 'LightArchiveProject');
    let thrownError = null;
    try {
      await executeBuild({
        plan,
        outputPath,
        destinations: [{ id: 'dest1', path: destDir, order: 0 }],
        sourceFolders: [sourceDir],
        sessionOnly: true,
        isLightEdition: true,
      });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(thrownError.code).toBe(BUILD_ERROR_CODES.PRE_BUILD_VALIDATION_FAILED);
    // Crucial check: outputPath must NOT have been created on disk!
    expect(existsSync(outputPath)).toBe(false);
  });

  // TC-LIGHT-CAP-03: Multi-destination feasible distribution authorizes Build
  it('TC-LIGHT-CAP-03: Destination 1 alone insufficient, but Dest 1 + Dest 2 sufficient and feasible -> Light build authorized', async () => {
    const f1 = await createSourceFile('part1.bin', 40 * MB);
    const f2 = await createSourceFile('part2.bin', 40 * MB);

    const dest1 = path.join(tmpDir, 'dest_part1');
    const dest2 = path.join(tmpDir, 'dest_part2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    // Dest 1 has 50 MB safe usable, Dest 2 has 50 MB safe usable. Total = 100 MB > 80 MB.
    // Each destination can hold one 40 MB disc.
    const plan = {
      totalBytes: 80 * MB,
      projectedTotalBytes: 80 * MB,
      distributionFeasible: true,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
      },
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          destinationPath: dest1,
          totalBytes: 40 * MB,
          projectedTotalBytes: 40 * MB,
          files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          destinationPath: dest2,
          totalBytes: 40 * MB,
          projectedTotalBytes: 40 * MB,
          files: [{ path: f2.path, name: f2.name, sizeBytes: f2.sizeBytes }],
        },
      ],
    };

    // Simulate 60 MB on all destinations (safe usable is 57 MB per destination > 40 MB disc)
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(60 * MB);

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest1', path: dest1, order: 0 },
        { id: 'dest2', path: dest2, order: 1 },
      ],
      isLightEdition: true,
    });

    expect(result.valid).toBe(true);
    expect(result.canProceed).toBe(true);
    expect(result.summary.blockingCount).toBe(0);
  });

  // TC-LIGHT-CAP-04A: Aggregate space sufficient, but single file exceeds all destinations (Case B)
  it('TC-LIGHT-CAP-04A: Aggregate space sufficient, but oversized file exceeds all destinations (Case B) -> Light build blocked', async () => {
    const fHuge = await createSourceFile('video_huge.raw', 80 * MB);
    const dest1 = path.join(tmpDir, 'dest_split_1');
    const dest2 = path.join(tmpDir, 'dest_split_2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    // Each destination has 50 MB. Sum = 100 MB > 80 MB.
    // BUT the single file is 80 MB and cannot fit on either destination.
    const plan = {
      totalBytes: 80 * MB,
      projectedTotalBytes: 80 * MB,
      distributionFeasible: false,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
        unfittableFiles: [{ name: fHuge.name, sizeBytes: fHuge.sizeBytes, formattedSize: '80 MB' }],
        caseB_unfittableFiles: [{ name: fHuge.name, sizeBytes: fHuge.sizeBytes, formattedSize: '80 MB' }],
      },
      discs: [],
    };

    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(50 * MB);

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest1', path: dest1, order: 0 },
        { id: 'dest2', path: dest2, order: 1 },
      ],
      isLightEdition: true,
    });

    expect(result.canProceed).toBe(false);
    expect(result.summary.blockingCount).toBeGreaterThanOrEqual(1);
    const caseBConflict = result.conflicts.find((c) => c.code === CONFLICT_CODES.CASE_B_EXCEEDS_DESTINATION_CAPACITY);
    expect(caseBConflict).toBeDefined();
    expect(caseBConflict.severity).toBe(VALIDATION_SEVERITY.BLOCKING);
  });

  // TC-LIGHT-CAP-04B: Aggregate space sufficient, but fragmentation leaves unallocated files -> blocks Build
  it('TC-LIGHT-CAP-04B: Aggregate space sufficient, but bin-packing fragmentation leaves unallocated files -> Light build blocked', async () => {
    const f1 = await createSourceFile('f1.bin', 30 * MB);
    const dest1 = path.join(tmpDir, 'dest_frag_1');
    const dest2 = path.join(tmpDir, 'dest_frag_2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const plan = {
      totalBytes: 90 * MB,
      projectedTotalBytes: 90 * MB,
      distributionFeasible: false,
      unallocatedFiles: [{ name: 'f3.bin', sizeBytes: 30 * MB }],
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT',
      },
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          destinationPath: dest1,
          totalBytes: 30 * MB,
          projectedTotalBytes: 30 * MB,
          files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
        },
      ],
    };

    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(50 * MB);

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest1', path: dest1, order: 0 },
        { id: 'dest2', path: dest2, order: 1 },
      ],
      isLightEdition: true,
    });

    expect(result.canProceed).toBe(false);
    expect(result.summary.blockingCount).toBeGreaterThanOrEqual(1);
    const infeasible = result.conflicts.find((c) => c.code === CONFLICT_CODES.PLAN_INFEASIBLE);
    expect(infeasible).toBeDefined();
    expect(infeasible.severity).toBe(VALIDATION_SEVERITY.BLOCKING);
  });

  // TC-LIGHT-CAP-05: Safety Margin strictly applied
  it('TC-LIGHT-CAP-05: Safety Margin strictly applied (gross free > project, but safe usable < project) -> Light build blocked', async () => {
    const f1 = await createSourceFile('f1.bin', 100 * MB);
    const destDir = path.join(tmpDir, 'dest_margin');
    await fs.mkdir(destDir, { recursive: true });

    // Gross free space = 102 MB (> 100 MB project size).
    // With 5% Safety Margin: safeUsableBytes = 102 * 0.95 = 96.9 MB (< 100 MB).
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(102 * MB);

    const plan = {
      totalBytes: 100 * MB,
      projectedTotalBytes: 100 * MB,
      distributionFeasible: false,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT',
      },
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir,
        totalBytes: 100 * MB,
        projectedTotalBytes: 100 * MB,
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest1', path: destDir, order: 0 }],
      safetyMarginPercent: 5,
      isLightEdition: true,
    });

    // Gross space (102 MB) was larger than plan (100 MB), but safe usable (96.9 MB) is smaller!
    expect(result.revalidatedCapacity.aggregateUsableBytes).toBeLessThan(100 * MB);
    expect(result.canProceed).toBe(false);
    expect(result.summary.blockingCount).toBeGreaterThanOrEqual(1);
  });

  // TC-LIGHT-CAP-06: Revalidation after adding/replacing destination unlocks Build
  it('TC-LIGHT-CAP-06: Adding sufficient destination clears blocking status and allows Build', async () => {
    const f1 = await createSourceFile('f1.bin', 50 * MB);
    const destSmall = path.join(tmpDir, 'dest_initial_small');
    const destLarge = path.join(tmpDir, 'dest_added_large');
    await fs.mkdir(destSmall, { recursive: true });
    await fs.mkdir(destLarge, { recursive: true });

    // Step 1: Initial state with destSmall (only 20 MB) -> blocked
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(20 * MB);

    const planInitial = {
      totalBytes: 50 * MB,
      projectedTotalBytes: 50 * MB,
      distributionFeasible: false,
      conditions: { aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT' },
      discs: [{ id: 'DISC_001', label: 'DISC_001', totalBytes: 50 * MB, destinationPath: destSmall, files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }] }],
    };

    const res1 = await validatePreBuild({
      plan: planInitial,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd1', path: destSmall, order: 0 }],
      isLightEdition: true,
    });
    expect(res1.canProceed).toBe(false);

    // Step 2: User adds destLarge with 200 MB capacity -> Re-evaluated plan
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(200 * MB);

    const planRevalidated = {
      totalBytes: 50 * MB,
      projectedTotalBytes: 50 * MB,
      distributionFeasible: true,
      conditions: { aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT' },
      discs: [{ id: 'DISC_001', label: 'DISC_001', totalBytes: 50 * MB, destinationPath: destLarge, files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }] }],
    };

    const res2 = await validatePreBuild({
      plan: planRevalidated,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'd2', path: destLarge, order: 0 }],
      isLightEdition: true,
    });
    expect(res2.canProceed).toBe(true);
    expect(res2.summary.blockingCount).toBe(0);
  });

  // TC-LIGHT-CAP-07: Pro edition behavior strictly preserved
  it('TC-LIGHT-CAP-07: Pro edition with identical insufficient capacity produces WARNING/INFORMATIONAL, allowing runtime continuation', async () => {
    const f1 = await createSourceFile('data1.bin', 100 * MB);
    const destDir = path.join(tmpDir, 'dest_pro_test');
    await fs.mkdir(destDir, { recursive: true });

    // 20 MB free space for a 100 MB project
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(20 * MB);

    const plan = {
      totalBytes: 100 * MB,
      projectedTotalBytes: 100 * MB,
      distributionFeasible: false,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT',
      },
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destDir,
        totalBytes: 100 * MB,
        projectedTotalBytes: 100 * MB,
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    // Call validatePreBuild with isLightEdition: false (Pro edition)
    const resultPro = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest1', path: destDir, order: 0 }],
      isLightEdition: false,
    });

    // In Pro edition, insufficient capacity is WARNING / INFORMATIONAL, NOT BLOCKING
    expect(resultPro.valid).toBe(true);
    expect(resultPro.canProceed).toBe(true);
    const blockingConflicts = resultPro.conflicts.filter((c) => c.severity === VALIDATION_SEVERITY.BLOCKING);
    expect(blockingConflicts.length).toBe(0);

    const capWarning = resultPro.conflicts.find((c) => c.code === CONFLICT_CODES.CAPACITY_INSUFFICIENT);
    expect(capWarning).toBeDefined();
    expect(capWarning.severity).toBe(VALIDATION_SEVERITY.WARNING);
  });

  // TC-LIGHT-CAP-08: Localization coverage across all 5 supported languages
  it('TC-LIGHT-CAP-08: Localization keys for insufficient destination capacity exist and match in all 5 languages', () => {
    const { translations } = require('../../src/app/i18n/index.ts');
    const languages = ['en', 'pt', 'es', 'de', 'fr'];

    for (const lang of languages) {
      const dict = translations[lang];
      expect(dict).toBeDefined();
      expect(typeof dict.insufficientDestinationCapacityTitle).toBe('string');
      expect(dict.insufficientDestinationCapacityTitle.trim().length).toBeGreaterThan(0);
      expect(typeof dict.insufficientDestinationCapacityMessage).toBe('string');
      expect(dict.insufficientDestinationCapacityMessage.trim().length).toBeGreaterThan(0);
    }

    // Verify exact expected contents in EN and PT
    expect(translations.en.insufficientDestinationCapacityTitle).toBe('Insufficient destination capacity.');
    expect(translations.en.insufficientDestinationCapacityMessage).toContain('The configured destinations do not have enough available space');

    expect(translations.pt.insufficientDestinationCapacityTitle).toBe('Capacidade de destino insuficiente.');
    expect(translations.pt.insufficientDestinationCapacityMessage).toContain('Os destinos configurados não têm espaço disponível suficiente');
  });
});
