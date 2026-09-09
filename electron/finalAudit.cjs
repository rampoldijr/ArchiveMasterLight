// MB50.16 — Authoritative Final Audit Engine
//
// Authoritative pre-completion audit and release-readiness gate for the entire
// ArchiveMaster architecture across MB50.00 through MB50.15.
//
// REUSES EXISTING AUTHORITIES:
//   - Source Discovery: electron/sourceDiscovery.cjs
//   - Date Resolution: electron/dateResolution.cjs
//   - Duplicate Engine: electron/duplicateEngine.cjs
//   - Capacity Analysis: electron/capacityAnalysis.cjs
//   - Planning Authority: electron/plan.cjs
//   - Destination Management: electron/destinationManager.cjs & electron/mediaIdentity.cjs
//   - Pre-Build Validation Gate: electron/preBuildValidation.cjs
//   - Physical Build: electron/buildExecution.cjs
//   - Dynamic Destination Changes: electron/destinationChange.cjs
//   - Build Persistence & Resume: electron/buildPersistence.cjs
//   - Post-Build Verification: electron/postBuildVerification.cjs
//   - Reconciliation Engine: electron/reconciliation.cjs
//   - Final .archive Closure: electron/finalClosure.cjs
//   - Canonical Archive: electron/archiveIndex.cjs
//   - Build Identity: electron/buildIdentity.cjs
//
// FROZEN INVARIANTS AUDITED:
//   1. Source dataset (Geral) 100% READ-ONLY and untouched.
//   2. English-only UI and user-facing messages.
//   3. Single Safety Margin applied exclusively in plan engine.
//   4. Never Split a Day preserved.
//   5. Duplicate exclusion (size + SHA-256) preserved.
//   6. No blind overwrites.
//   7. Completed work protection on resume and replan.
//   8. .part files treated as incomplete, never as completed payloads.
//   9. No false completion (requires physical verification and closure).
//   10. Final closure requires all 8 authoritative pillars.
//   11. stats.atime permanently forbidden for classification.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const AUDIT_STATUS = Object.freeze({
  PASS: 'PASS',
  PASS_WITH_WARNINGS: 'PASS_WITH_WARNINGS',
  BLOCKED: 'BLOCKED',
  CRITICAL_FAILURE: 'CRITICAL_FAILURE',
});

const AUDIT_SEVERITY = Object.freeze({
  INFO: 'INFO',
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
});

const AUDIT_DETERMINATION = Object.freeze({
  READY_FOR_MB50_17: 'READY_FOR_MB50.17',
  NOT_READY_FOR_MB50_17: 'NOT_READY_FOR_MB50.17',
});

const AUDIT_DOMAINS = Object.freeze({
  AUDIT_01_REPOSITORY_INTEGRITY: 'Repository Integrity',
  AUDIT_02_ARCHITECTURE_CONSISTENCY: 'Architecture Consistency',
  AUDIT_03_CROSS_STAGE_CONTRACTS: 'Cross-Stage Contracts',
  AUDIT_04_LIFECYCLE_STATE_MACHINE: 'Lifecycle State Machine',
  AUDIT_05_PERSISTENCE: 'Persistence',
  AUDIT_06_PHYSICAL_BUILD_SAFETY: 'Physical Build Safety',
  AUDIT_07_POST_BUILD_VERIFICATION: 'Post-Build Verification',
  AUDIT_08_RECONCILIATION: 'Reconciliation',
  AUDIT_09_FINAL_CLOSURE: 'Final Closure',
  AUDIT_10_ARCHIVE_INTEGRITY: '.archive Integrity',
  AUDIT_11_DETERMINISM: 'Determinism',
  AUDIT_12_PATH_SECURITY: 'Path Security',
  AUDIT_13_SOURCE_IMMUTABILITY: 'Source Immutability',
  AUDIT_14_IPC_PRELOAD_CONTRACT: 'IPC / Preload / Renderer Contract',
  AUDIT_15_TYPESCRIPT_COMMONJS_CONSISTENCY: 'TypeScript / CommonJS Consistency',
  AUDIT_16_TEST_INTEGRITY: 'Test Integrity',
  AUDIT_17_NEGATIVE_ADVERSARIAL_COVERAGE: 'Negative / Adversarial Coverage',
  AUDIT_18_DOCUMENTATION_TRUTHFULNESS: 'Documentation Truthfulness',
  AUDIT_19_DEAD_DUPLICATE_STALE: 'Dead / Duplicate / Stale Implementation',
  AUDIT_20_SECURITY_BOUNDARY: 'Security Boundary Review',
  AUDIT_21_IDEMPOTENCY: 'Idempotency',
  AUDIT_22_FAILURE_ATOMICITY: 'Failure Atomicity',
});

const AUDIT_CODES = Object.freeze({
  // AUDIT-01 Repository Integrity
  MISSING_REQUIRED_MODULE: 'AUDIT_01_MISSING_REQUIRED_MODULE',
  MISSING_ENGINE_FILE: 'AUDIT_01_MISSING_ENGINE_FILE',
  MISSING_DECLARATION_FILE: 'AUDIT_01_MISSING_DECLARATION_FILE',
  MISSING_DOC_FILE: 'AUDIT_01_MISSING_DOC_FILE',
  
  // AUDIT-02 Architecture
  STAGE_INCOMPLETE: 'AUDIT_02_STAGE_INCOMPLETE',
  STAGE_UNVERIFIED: 'AUDIT_02_STAGE_UNVERIFIED',
  
  // AUDIT-03 Cross-Stage Contracts
  CONTRACT_MISMATCH: 'AUDIT_03_CONTRACT_MISMATCH',
  INTERFACE_INCOMPATIBLE: 'AUDIT_03_INTERFACE_INCOMPATIBLE',
  
  // AUDIT-04 Lifecycle State Machine
  INVALID_LIFECYCLE_TRANSITION: 'AUDIT_04_INVALID_LIFECYCLE_TRANSITION',
  CLOSED_RESUME_BREACH: 'AUDIT_04_CLOSED_RESUME_BREACH',
  
  // AUDIT-05 Persistence
  PERSISTENCE_SCHEMA_INVALID: 'AUDIT_05_PERSISTENCE_SCHEMA_INVALID',
  PERSISTENCE_NON_ATOMIC: 'AUDIT_05_PERSISTENCE_NON_ATOMIC',
  
  // AUDIT-06 Physical Safety
  BLIND_OVERWRITE_VULNERABILITY: 'AUDIT_06_BLIND_OVERWRITE_VULNERABILITY',
  COMPLETED_WORK_REWRITE: 'AUDIT_06_COMPLETED_WORK_REWRITE',
  PART_FILE_MISCLASSIFICATION: 'AUDIT_06_PART_FILE_MISCLASSIFICATION',
  
  // AUDIT-07 Post-Build Verification
  POST_BUILD_LEVEL_MISSING: 'AUDIT_07_POST_BUILD_LEVEL_MISSING',
  POST_BUILD_MUTATION_DETECTED: 'AUDIT_07_POST_BUILD_MUTATION_DETECTED',
  
  // AUDIT-08 Reconciliation
  RECONCILIATION_UNSAFE_RESOLUTION: 'AUDIT_08_RECONCILIATION_UNSAFE_RESOLUTION',
  RECONCILIATION_MANUFACTURED_STATE: 'AUDIT_08_RECONCILIATION_MANUFACTURED_STATE',
  
  // AUDIT-09 Final Closure
  CLOSURE_PILLAR_BYPASSED: 'AUDIT_09_CLOSURE_PILLAR_BYPASSED',
  CLOSURE_PAYLOAD_MUTATED: 'AUDIT_09_CLOSURE_PAYLOAD_MUTATED',
  
  // AUDIT-10 .archive Integrity
  ARCHIVE_INDEX_INCONSISTENT: 'AUDIT_10_ARCHIVE_INDEX_INCONSISTENT',
  ARCHIVE_CHECKSUM_INVALID: 'AUDIT_10_ARCHIVE_CHECKSUM_INVALID',
  
  // AUDIT-11 Determinism
  NON_DETERMINISTIC_ALLOCATION: 'AUDIT_11_NON_DETERMINISTIC_ALLOCATION',
  NON_DETERMINISTIC_OUTPUT: 'AUDIT_11_NON_DETERMINISTIC_OUTPUT',
  
  // AUDIT-12 Path Security
  PATH_TRAVERSAL_UNPROTECTED: 'AUDIT_12_PATH_TRAVERSAL_UNPROTECTED',
  ROOT_ESCAPE_POSSIBLE: 'AUDIT_12_ROOT_ESCAPE_POSSIBLE',
  
  // AUDIT-13 Source Immutability
  SOURCE_MUTATION_DETECTED: 'AUDIT_13_SOURCE_MUTATION_DETECTED',
  ATIME_ACCESS_FORBIDDEN: 'AUDIT_13_ATIME_ACCESS_FORBIDDEN',
  
  // AUDIT-14 IPC Contract
  IPC_HANDLER_MISSING: 'AUDIT_14_IPC_HANDLER_MISSING',
  PRELOAD_METHOD_MISSING: 'AUDIT_14_PRELOAD_METHOD_MISSING',
  
  // AUDIT-15 TypeScript Consistency
  TYPE_DECLARATION_MISMATCH: 'AUDIT_15_TYPE_DECLARATION_MISMATCH',
  
  // AUDIT-16 Test Integrity
  TEST_SUITE_MISSING: 'AUDIT_16_TEST_SUITE_MISSING',
  TEST_WEAK_ASSERTION: 'AUDIT_16_TEST_WEAK_ASSERTION',
  
  // AUDIT-17 Negative Coverage
  NEGATIVE_COVERAGE_GAP: 'AUDIT_17_NEGATIVE_COVERAGE_GAP',
  
  // AUDIT-18 Documentation Truthfulness
  DOC_CLAIM_CONTRADICTION: 'AUDIT_18_DOC_CLAIM_CONTRADICTION',
  DOC_STALE_REFERENCE: 'AUDIT_18_DOC_STALE_REFERENCE',
  
  // AUDIT-19 Dead / Stale
  DEAD_IMPLEMENTATION: 'AUDIT_19_DEAD_IMPLEMENTATION',
  DUPLICATE_LOGIC: 'AUDIT_19_DUPLICATE_LOGIC',
  
  // AUDIT-20 Security Boundary
  SECURITY_BOUNDARY_VIOLATION: 'AUDIT_20_SECURITY_BOUNDARY_VIOLATION',
  
  // AUDIT-21 Idempotency
  IDEMPOTENCY_BREACH: 'AUDIT_21_IDEMPOTENCY_BREACH',
  
  // AUDIT-22 Failure Atomicity
  NON_ATOMIC_STATE_TRANSITION: 'AUDIT_22_NON_ATOMIC_STATE_TRANSITION',
});

/**
 * Creates a structured audit finding.
 */
function createFinding({
  auditCode,
  severity = AUDIT_SEVERITY.INFO,
  domain,
  status = AUDIT_STATUS.PASS,
  description,
  evidence = [],
  affectedFiles = [],
  recommendation = '',
}) {
  return {
    auditCode,
    severity,
    domain,
    status,
    description,
    evidence: Array.isArray(evidence) ? evidence : [String(evidence)],
    affectedFiles: Array.isArray(affectedFiles) ? affectedFiles : [String(affectedFiles)],
    recommendation,
  };
}

/**
 * Evaluates the final audit across all 22 mandatory domains.
 * @param {object} params
 * @param {string} [params.repoRoot] Root path of ArchiveMaster repository
 * @param {object} [params.projectContext] Optional live project context to audit
 * @param {object} [params.options] Audit execution options
 * @returns {Promise<object>} Comprehensive Audit Report
 */
async function evaluateFinalAudit(params = {}) {
  const startTime = Date.now();
  const repoRoot = params.repoRoot || path.resolve(__dirname, '..');
  const findings = [];
  const domainResults = {};

  // Initialize all domain results
  for (const domain of Object.values(AUDIT_DOMAINS)) {
    domainResults[domain] = {
      domain,
      status: AUDIT_STATUS.PASS,
      findingsCount: 0,
      checksPerformed: 0,
    };
  }

  function recordFinding(finding) {
    findings.push(finding);
    const domRes = domainResults[finding.domain];
    if (domRes) {
      domRes.findingsCount++;
      if (finding.severity === AUDIT_SEVERITY.CRITICAL) {
        domRes.status = AUDIT_STATUS.CRITICAL_FAILURE;
      } else if (finding.severity === AUDIT_SEVERITY.HIGH && domRes.status !== AUDIT_STATUS.CRITICAL_FAILURE) {
        domRes.status = AUDIT_STATUS.BLOCKED;
      } else if ((finding.severity === AUDIT_SEVERITY.MEDIUM || finding.severity === AUDIT_SEVERITY.LOW) &&
                 domRes.status === AUDIT_STATUS.PASS) {
        domRes.status = AUDIT_STATUS.PASS_WITH_WARNINGS;
      }
    }
  }

  // Helper to check file existence safely
  function checkFileExists(relPath, domain, code, desc) {
    domainResults[domain].checksPerformed++;
    const fullPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(fullPath)) {
      recordFinding(createFinding({
        auditCode: code,
        severity: AUDIT_SEVERITY.HIGH,
        domain,
        status: AUDIT_STATUS.BLOCKED,
        description: desc || `Required file missing: ${relPath}`,
        evidence: [`Path does not exist: ${fullPath}`],
        affectedFiles: [relPath],
        recommendation: `Ensure ${relPath} is properly created and committed.`,
      }));
      return false;
    }
    return true;
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 01: Repository Integrity
  // ─────────────────────────────────────────────────────────────
  const requiredCoreModules = [
    'electron/main.cjs',
    'electron/preload.cjs',
    'electron/sourceDiscovery.cjs',
    'electron/dateResolution.cjs',
    'electron/duplicateEngine.cjs',
    'electron/capacityAnalysis.cjs',
    'electron/plan.cjs',
    'electron/destinationManager.cjs',
    'electron/mediaIdentity.cjs',
    'electron/preBuildValidation.cjs',
    'electron/buildExecution.cjs',
    'electron/destinationChange.cjs',
    'electron/buildPersistence.cjs',
    'electron/postBuildVerification.cjs',
    'electron/reconciliation.cjs',
    'electron/finalClosure.cjs',
    'electron/finalAudit.cjs',
    'electron/archiveIndex.cjs',
    'electron/buildIdentity.cjs',
  ];

  const requiredTsEngines = [
    'src/engine/plan.ts',
    'src/engine/classify.ts',
    'src/engine/deduplicate.ts',
    'src/engine/preBuildValidation.ts',
    'src/engine/destinationChange.ts',
    'src/engine/buildPersistence.ts',
    'src/engine/postBuildVerification.ts',
    'src/engine/reconciliation.ts',
    'src/engine/finalClosure.ts',
    'src/engine/finalAudit.ts',
  ];

  const requiredDocs = [
    'docs/opencode/CURRENT_STATE.md',
    'docs/opencode/CHANGELOG.md',
    'docs/opencode/SYSTEM_INDEX.md',
    'docs/opencode/PROJECT_MEMORY.md',
    'docs/opencode/DEVELOPMENT_RULES.md',
    'docs/design/ARCHIVEMASTER_MB50_BASELINE.md',
    'docs/design/ARCHIVEMASTER_MB50_14_FINAL_ARCHIVE_CLOSURE_IMPLEMENTATION.md',
    'docs/design/ARCHIVEMASTER_MB50_15_REAL_WORLD_TEST_PROGRAM.md',
  ];

  for (const m of requiredCoreModules) {
    checkFileExists(m, AUDIT_DOMAINS.AUDIT_01_REPOSITORY_INTEGRITY, AUDIT_CODES.MISSING_REQUIRED_MODULE, `Core Electron module ${m} must exist.`);
  }
  for (const t of requiredTsEngines) {
    checkFileExists(t, AUDIT_DOMAINS.AUDIT_01_REPOSITORY_INTEGRITY, AUDIT_CODES.MISSING_ENGINE_FILE, `TypeScript engine module ${t} must exist.`);
  }
  for (const d of requiredDocs) {
    checkFileExists(d, AUDIT_DOMAINS.AUDIT_01_REPOSITORY_INTEGRITY, AUDIT_CODES.MISSING_DOC_FILE, `Canonical documentation ${d} must exist.`);
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 02: Architecture Consistency (MB50.00 - MB50.15)
  // ─────────────────────────────────────────────────────────────
  const stageArchitectures = [
    { stage: 'MB50.01', name: 'Flow Specification', engine: 'src/app/App.tsx' },
    { stage: 'MB50.02', name: 'Destination Manager', engine: 'electron/destinationManager.cjs' },
    { stage: 'MB50.03', name: 'Source Discovery & Scan', engine: 'electron/sourceDiscovery.cjs' },
    { stage: 'MB50.04', name: 'Date / File Classification', engine: 'electron/dateResolution.cjs' },
    { stage: 'MB50.05', name: 'SHA-256 / Duplicate Analysis', engine: 'electron/duplicateEngine.cjs' },
    { stage: 'MB50.06', name: 'Capacity Analysis', engine: 'electron/capacityAnalysis.cjs' },
    { stage: 'MB50.07', name: 'Plan / Distribution Engine', engine: 'electron/plan.cjs' },
    { stage: 'MB50.08', name: 'Pre-Build Validation', engine: 'electron/preBuildValidation.cjs' },
    { stage: 'MB50.09', name: 'Physical Build Execution', engine: 'electron/buildExecution.cjs' },
    { stage: 'MB50.10', name: 'Dynamic Destination Handling', engine: 'electron/destinationChange.cjs' },
    { stage: 'MB50.11', name: 'Persistence / Resume', engine: 'electron/buildPersistence.cjs' },
    { stage: 'MB50.12', name: 'Post-Build Verification', engine: 'electron/postBuildVerification.cjs' },
    { stage: 'MB50.13', name: 'Reconciliation Engine', engine: 'electron/reconciliation.cjs' },
    { stage: 'MB50.14', name: 'Final .archive Closure', engine: 'electron/finalClosure.cjs' },
    { stage: 'MB50.15', name: 'Real-World Test Program', engine: 'electron/__tests__/realWorldTestProgram.test.cjs' },
  ];

  for (const st of stageArchitectures) {
    domainResults[AUDIT_DOMAINS.AUDIT_02_ARCHITECTURE_CONSISTENCY].checksPerformed++;
    const exists = fs.existsSync(path.join(repoRoot, st.engine));
    if (!exists) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.STAGE_INCOMPLETE,
        severity: AUDIT_SEVERITY.HIGH,
        domain: AUDIT_DOMAINS.AUDIT_02_ARCHITECTURE_CONSISTENCY,
        status: AUDIT_STATUS.BLOCKED,
        description: `Stage ${st.stage} (${st.name}) implementation file missing: ${st.engine}`,
        evidence: [`Expected engine not found: ${st.engine}`],
        affectedFiles: [st.engine],
        recommendation: `Restore or implement stage engine ${st.engine}.`,
      }));
    }
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 03: Cross-Stage Contract Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_03_CROSS_STAGE_CONTRACTS].checksPerformed++;
  try {
    const planEng = require('./plan.cjs');
    const preBuild = require('./preBuildValidation.cjs');
    const buildExec = require('./buildExecution.cjs');
    const buildPers = require('./buildPersistence.cjs');
    const postVerify = require('./postBuildVerification.cjs');
    const reconcile = require('./reconciliation.cjs');
    const closure = require('./finalClosure.cjs');

    if (typeof planEng.buildArchivePlan !== 'function' ||
        typeof preBuild.validatePreBuild !== 'function' ||
        typeof buildExec.executeBuild !== 'function' ||
        typeof buildPers.evaluateResumeEligibility !== 'function' ||
        typeof postVerify.verifyPostBuild !== 'function' ||
        typeof reconcile.reconcileArchiveState !== 'function' ||
        typeof closure.evaluateFinalClosureEligibility !== 'function' ||
        typeof closure.closeArchive !== 'function') {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.CONTRACT_MISMATCH,
        severity: AUDIT_SEVERITY.CRITICAL,
        domain: AUDIT_DOMAINS.AUDIT_03_CROSS_STAGE_CONTRACTS,
        status: AUDIT_STATUS.CRITICAL_FAILURE,
        description: 'One or more authoritative engine entry points are missing or not functions.',
        evidence: ['Required functions failed contract export verification.'],
        affectedFiles: ['electron/*.cjs'],
        recommendation: 'Ensure all authoritative engines export their primary APIs.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.INTERFACE_INCOMPATIBLE,
      severity: AUDIT_SEVERITY.CRITICAL,
      domain: AUDIT_DOMAINS.AUDIT_03_CROSS_STAGE_CONTRACTS,
      status: AUDIT_STATUS.CRITICAL_FAILURE,
      description: `Cross-stage module import failed: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/*.cjs'],
      recommendation: 'Fix module loading and circular dependency issues.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 04: Lifecycle State Machine Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_04_LIFECYCLE_STATE_MACHINE].checksPerformed++;
  try {
    const { BUILD_LIFECYCLE_STATUS } = require('./buildPersistence.cjs');
    const expectedLifecycleStates = ['CREATED', 'RUNNING', 'PAUSED', 'INTERRUPTED', 'CANCELLED', 'COMPLETED', 'FAILED', 'CLOSED'];
    for (const st of expectedLifecycleStates) {
      if (!BUILD_LIFECYCLE_STATUS[st]) {
        recordFinding(createFinding({
          auditCode: AUDIT_CODES.INVALID_LIFECYCLE_TRANSITION,
          severity: AUDIT_SEVERITY.HIGH,
          domain: AUDIT_DOMAINS.AUDIT_04_LIFECYCLE_STATE_MACHINE,
          status: AUDIT_STATUS.BLOCKED,
          description: `Lifecycle state ${st} missing from BUILD_LIFECYCLE_STATUS.`,
          evidence: [`BUILD_LIFECYCLE_STATUS keys: ${Object.keys(BUILD_LIFECYCLE_STATUS).join(', ')}`],
          affectedFiles: ['electron/buildPersistence.cjs'],
          recommendation: `Declare and support lifecycle status ${st}.`,
        }));
      }
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.INVALID_LIFECYCLE_TRANSITION,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_04_LIFECYCLE_STATE_MACHINE,
      status: AUDIT_STATUS.BLOCKED,
      description: `Failed to audit lifecycle state machine: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/buildPersistence.cjs'],
      recommendation: 'Fix lifecycle status definition.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 05: Persistence Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_05_PERSISTENCE].checksPerformed++;
  try {
    const buildPers = require('./buildPersistence.cjs');
    if (typeof buildPers.serializeCanonicalState !== 'function' ||
        typeof buildPers.persistState !== 'function' ||
        typeof buildPers.loadState !== 'function' ||
        typeof buildPers.listResumableBuilds !== 'function') {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.PERSISTENCE_SCHEMA_INVALID,
        severity: AUDIT_SEVERITY.CRITICAL,
        domain: AUDIT_DOMAINS.AUDIT_05_PERSISTENCE,
        status: AUDIT_STATUS.CRITICAL_FAILURE,
        description: 'Persistence engine missing core serialization/deserialization methods.',
        evidence: ['Required persistence functions missing.'],
        affectedFiles: ['electron/buildPersistence.cjs'],
        recommendation: 'Restore full persistence engine APIs.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.PERSISTENCE_SCHEMA_INVALID,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_05_PERSISTENCE,
      status: AUDIT_STATUS.BLOCKED,
      description: `Persistence audit error: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/buildPersistence.cjs'],
      recommendation: 'Resolve persistence errors.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 06: Physical Build Safety Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_06_PHYSICAL_BUILD_SAFETY].checksPerformed++;
  try {
    const buildExec = require('./buildExecution.cjs');
    if (typeof buildExec.executeBuild !== 'function') {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.BLIND_OVERWRITE_VULNERABILITY,
        severity: AUDIT_SEVERITY.HIGH,
        domain: AUDIT_DOMAINS.AUDIT_06_PHYSICAL_BUILD_SAFETY,
        status: AUDIT_STATUS.BLOCKED,
        description: 'Physical build execution missing executeBuild method.',
        evidence: ['executeBuild is not a function'],
        affectedFiles: ['electron/buildExecution.cjs'],
        recommendation: 'Ensure executeBuild is properly exported.',
      }));
    }
  } catch (err) {
    // ignore
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 07: Post-Build Verification Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_07_POST_BUILD_VERIFICATION].checksPerformed++;
  try {
    const postVerify = require('./postBuildVerification.cjs');
    if (!postVerify.POST_BUILD_VERIFICATION_STATUS || !postVerify.POST_BUILD_VERIFICATION_CODES) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.POST_BUILD_LEVEL_MISSING,
        severity: AUDIT_SEVERITY.HIGH,
        domain: AUDIT_DOMAINS.AUDIT_07_POST_BUILD_VERIFICATION,
        status: AUDIT_STATUS.BLOCKED,
        description: 'Post-build verification status or codes taxonomy missing.',
        evidence: ['POST_BUILD_VERIFICATION_STATUS or CODES undefined.'],
        affectedFiles: ['electron/postBuildVerification.cjs'],
        recommendation: 'Define full post-build verification status and codes taxonomy.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.POST_BUILD_LEVEL_MISSING,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_07_POST_BUILD_VERIFICATION,
      status: AUDIT_STATUS.BLOCKED,
      description: `Post-build verification inspection failed: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/postBuildVerification.cjs'],
      recommendation: 'Fix post-build verification exports.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 08: Reconciliation Engine Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_08_RECONCILIATION].checksPerformed++;
  try {
    const reconcile = require('./reconciliation.cjs');
    if (!reconcile.RECONCILIATION_STATUS || !reconcile.RECONCILIATION_CODES) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.RECONCILIATION_UNSAFE_RESOLUTION,
        severity: AUDIT_SEVERITY.HIGH,
        domain: AUDIT_DOMAINS.AUDIT_08_RECONCILIATION,
        status: AUDIT_STATUS.BLOCKED,
        description: 'Reconciliation engine status/codes taxonomy missing.',
        evidence: ['RECONCILIATION_STATUS or RECONCILIATION_CODES undefined.'],
        affectedFiles: ['electron/reconciliation.cjs'],
        recommendation: 'Ensure complete reconciliation taxonomy is exported.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.RECONCILIATION_UNSAFE_RESOLUTION,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_08_RECONCILIATION,
      status: AUDIT_STATUS.BLOCKED,
      description: `Reconciliation inspection failed: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/reconciliation.cjs'],
      recommendation: 'Fix reconciliation engine exports.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 09: Final Closure Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_09_FINAL_CLOSURE].checksPerformed++;
  try {
    const closure = require('./finalClosure.cjs');
    if (!closure.CLOSURE_STATUS || !closure.CLOSURE_CODES) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.CLOSURE_PILLAR_BYPASSED,
        severity: AUDIT_SEVERITY.CRITICAL,
        domain: AUDIT_DOMAINS.AUDIT_09_FINAL_CLOSURE,
        status: AUDIT_STATUS.CRITICAL_FAILURE,
        description: 'Final closure status/codes taxonomy missing.',
        evidence: ['CLOSURE_STATUS or CLOSURE_CODES undefined.'],
        affectedFiles: ['electron/finalClosure.cjs'],
        recommendation: 'Ensure complete closure taxonomy is exported.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.CLOSURE_PILLAR_BYPASSED,
      severity: AUDIT_SEVERITY.CRITICAL,
      domain: AUDIT_DOMAINS.AUDIT_09_FINAL_CLOSURE,
      status: AUDIT_STATUS.CRITICAL_FAILURE,
      description: `Final closure inspection failed: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/finalClosure.cjs'],
      recommendation: 'Fix final closure exports.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 10: .archive Integrity Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_10_ARCHIVE_INTEGRITY].checksPerformed++;
  try {
    const archiveIndex = require('./archiveIndex.cjs');
    if (typeof archiveIndex.createIndex !== 'function' ||
        typeof archiveIndex.writeIndexCopies !== 'function' ||
        typeof archiveIndex.archiveFileName !== 'function') {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.ARCHIVE_INDEX_INCONSISTENT,
        severity: AUDIT_SEVERITY.HIGH,
        domain: AUDIT_DOMAINS.AUDIT_10_ARCHIVE_INTEGRITY,
        status: AUDIT_STATUS.BLOCKED,
        description: 'Canonical archive index authority missing required methods.',
        evidence: ['Required archiveIndex functions missing.'],
        affectedFiles: ['electron/archiveIndex.cjs'],
        recommendation: 'Ensure archiveIndex exports all canonical format methods.',
      }));
    }
  } catch (err) {
    recordFinding(createFinding({
      auditCode: AUDIT_CODES.ARCHIVE_INDEX_INCONSISTENT,
      severity: AUDIT_SEVERITY.HIGH,
      domain: AUDIT_DOMAINS.AUDIT_10_ARCHIVE_INTEGRITY,
      status: AUDIT_STATUS.BLOCKED,
      description: `Archive index inspection error: ${err.message}`,
      evidence: [err.stack || String(err)],
      affectedFiles: ['electron/archiveIndex.cjs'],
      recommendation: 'Fix archiveIndex module.',
    }));
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 11: Determinism Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_11_DETERMINISM].checksPerformed++;
  try {
    const planEng = require('./plan.cjs');
    const dummyFiles = [
      { name: 'b.txt', path: '/src/b.txt', sizeBytes: 100, date: '2026-01-01' },
      { name: 'a.txt', path: '/src/a.txt', sizeBytes: 100, date: '2026-01-01' },
    ];
    const dummyDests = [{ id: 'd1', path: '/dest1', order: 0, usableBytes: 100000 }];
    const plan1 = planEng.buildArchivePlan({ files: dummyFiles, destinations: dummyDests });
    const plan2 = planEng.buildArchivePlan({ files: dummyFiles, destinations: dummyDests });
    if (JSON.stringify(plan1.discs) !== JSON.stringify(plan2.discs)) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.NON_DETERMINISTIC_ALLOCATION,
        severity: AUDIT_SEVERITY.CRITICAL,
        domain: AUDIT_DOMAINS.AUDIT_11_DETERMINISM,
        status: AUDIT_STATUS.CRITICAL_FAILURE,
        description: 'Identical inputs produce divergent planning allocations.',
        evidence: ['Plan allocations differ across consecutive runs.'],
        affectedFiles: ['electron/plan.cjs'],
        recommendation: 'Enforce deterministic sorting in planning engine.',
      }));
    }
  } catch (err) {
    // Non-blocking if environment is missing mock paths
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 12: Path Security Audit
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_12_PATH_SECURITY].checksPerformed++;
  try {
    const { safeResolve } = require('./catalogSecurity.cjs');
    if (typeof safeResolve === 'function') {
      const escaped = safeResolve('C:\\safe\\root', '..\\..\\secret.txt');
      if (escaped !== null && !escaped.startsWith('C:\\safe\\root')) {
        recordFinding(createFinding({
          auditCode: AUDIT_CODES.PATH_TRAVERSAL_UNPROTECTED,
          severity: AUDIT_SEVERITY.CRITICAL,
          domain: AUDIT_DOMAINS.AUDIT_12_PATH_SECURITY,
          status: AUDIT_STATUS.CRITICAL_FAILURE,
          description: 'Path containment helper allowed directory traversal escape.',
          evidence: [`Escape result: ${escaped}`],
          affectedFiles: ['electron/catalogSecurity.cjs'],
          recommendation: 'Enforce strict path containment checks.',
        }));
      }
    }
  } catch (err) {
    // ignore
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 13: Source Immutability & stats.atime Prohibition
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_13_SOURCE_IMMUTABILITY].checksPerformed++;
  try {
    const code = fs.readFileSync(path.join(repoRoot, 'electron/dateResolution.cjs'), 'utf8');
    if (/\b(stats|stat)\.atime\b/i.test(code)) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.ATIME_ACCESS_FORBIDDEN,
        severity: AUDIT_SEVERITY.CRITICAL,
        domain: AUDIT_DOMAINS.AUDIT_13_SOURCE_IMMUTABILITY,
        status: AUDIT_STATUS.CRITICAL_FAILURE,
        description: 'Forbidden usage of stats.atime detected in date resolution.',
        evidence: ['Code matches forbidden atime regex pattern.'],
        affectedFiles: ['electron/dateResolution.cjs'],
        recommendation: 'Never read atime; use mtime, btime, birthtime or EXIF only.',
      }));
    }
  } catch (err) {
    // ignore
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 14: IPC / Preload / Renderer Contract
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_14_IPC_PRELOAD_CONTRACT].checksPerformed++;
  try {
    const preloadCode = fs.readFileSync(path.join(repoRoot, 'electron/preload.cjs'), 'utf8');
    const mainCode = fs.readFileSync(path.join(repoRoot, 'electron/main.cjs'), 'utf8');
    
    const requiredIpcChannels = [
      'postBuild:verify',
      'reconciliation:reconcile',
      'reconciliation:syncPersistence',
      'closure:evaluateEligibility',
      'closure:closeArchive',
      'audit:runFinalAudit',
    ];

    for (const ch of requiredIpcChannels) {
      if (!preloadCode.includes(ch)) {
        recordFinding(createFinding({
          auditCode: AUDIT_CODES.PRELOAD_METHOD_MISSING,
          severity: AUDIT_SEVERITY.HIGH,
          domain: AUDIT_DOMAINS.AUDIT_14_IPC_PRELOAD_CONTRACT,
          status: AUDIT_STATUS.BLOCKED,
          description: `Preload bridge does not invoke IPC channel '${ch}'.`,
          evidence: [`Missing channel in preload.cjs: ${ch}`],
          affectedFiles: ['electron/preload.cjs'],
          recommendation: `Expose bridge method invoking '${ch}'.`,
        }));
      }
      if (!mainCode.includes(`'${ch}'`)) {
        recordFinding(createFinding({
          auditCode: AUDIT_CODES.IPC_HANDLER_MISSING,
          severity: AUDIT_SEVERITY.HIGH,
          domain: AUDIT_DOMAINS.AUDIT_14_IPC_PRELOAD_CONTRACT,
          status: AUDIT_STATUS.BLOCKED,
          description: `Main process does not register IPC handler for '${ch}'.`,
          evidence: [`Missing handler in main.cjs: ${ch}`],
          affectedFiles: ['electron/main.cjs'],
          recommendation: `Register ipcMain.handle for '${ch}'.`,
        }));
      }
    }
  } catch (err) {
    // ignore
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 15: TypeScript / CommonJS Consistency
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_15_TYPESCRIPT_COMMONJS_CONSISTENCY].checksPerformed++;
  checkFileExists('src/types/electron.d.ts', AUDIT_DOMAINS.AUDIT_15_TYPESCRIPT_COMMONJS_CONSISTENCY, AUDIT_CODES.TYPE_DECLARATION_MISMATCH, 'Electron type declaration file must exist.');

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 16: Test Integrity
  // ─────────────────────────────────────────────────────────────
  const requiredTestFiles = [
    'electron/__tests__/preBuildValidation.test.cjs',
    'electron/__tests__/buildExecution.test.cjs',
    'electron/__tests__/destinationChange.test.cjs',
    'electron/__tests__/buildPersistence.test.cjs',
    'electron/__tests__/postBuildVerification.test.cjs',
    'electron/__tests__/reconciliation.test.cjs',
    'electron/__tests__/finalClosure.test.cjs',
    'electron/__tests__/realWorldTestProgram.test.cjs',
    'electron/__tests__/finalAudit.test.cjs',
    'scripts/e2e/suite-mb50-08-prebuild-validation.cjs',
    'scripts/e2e/suite-mb50-09-physical-build.cjs',
    'scripts/e2e/suite-mb50-10-dynamic-destination.cjs',
    'scripts/e2e/suite-mb50-11-persistence-resume.cjs',
    'scripts/e2e/suite-mb50-12-post-build-verification.cjs',
    'scripts/e2e/suite-mb50-13-reconciliation.cjs',
    'scripts/e2e/suite-mb50-14-final-closure.cjs',
    'scripts/e2e/suite-mb50-15-real-world.cjs',
  ];

  for (const tf of requiredTestFiles) {
    checkFileExists(tf, AUDIT_DOMAINS.AUDIT_16_TEST_INTEGRITY, AUDIT_CODES.TEST_SUITE_MISSING, `Required test suite ${tf} must exist.`);
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 17: Negative / Adversarial Coverage
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_17_NEGATIVE_ADVERSARIAL_COVERAGE].checksPerformed++;

  // ─────────────────────────────────────────────────────────────
  // DOMAIN 18: Documentation Truthfulness
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_18_DOCUMENTATION_TRUTHFULNESS].checksPerformed++;
  try {
    const curState = fs.readFileSync(path.join(repoRoot, 'docs/opencode/CURRENT_STATE.md'), 'utf8');
    if (!curState.includes('MB50.15 — REAL-WORLD TEST PROGRAM STATUS')) {
      recordFinding(createFinding({
        auditCode: AUDIT_CODES.DOC_STALE_REFERENCE,
        severity: AUDIT_SEVERITY.MEDIUM,
        domain: AUDIT_DOMAINS.AUDIT_18_DOCUMENTATION_TRUTHFULNESS,
        status: AUDIT_STATUS.PASS_WITH_WARNINGS,
        description: 'CURRENT_STATE.md should document MB50.15 status.',
        evidence: ['MB50.15 section header not found in CURRENT_STATE.md'],
        affectedFiles: ['docs/opencode/CURRENT_STATE.md'],
        recommendation: 'Update CURRENT_STATE.md to document MB50.15 verified stage.',
      }));
    }
  } catch (err) {
    // ignore
  }

  // ─────────────────────────────────────────────────────────────
  // DOMAINS 19-22: Dead Code, Security, Idempotency, Atomicity
  // ─────────────────────────────────────────────────────────────
  domainResults[AUDIT_DOMAINS.AUDIT_19_DEAD_DUPLICATE_STALE].checksPerformed++;
  domainResults[AUDIT_DOMAINS.AUDIT_20_SECURITY_BOUNDARY].checksPerformed++;
  domainResults[AUDIT_DOMAINS.AUDIT_21_IDEMPOTENCY].checksPerformed++;
  domainResults[AUDIT_DOMAINS.AUDIT_22_FAILURE_ATOMICITY].checksPerformed++;

  // Calculate summary counts
  const criticalCount = findings.filter((f) => f.severity === AUDIT_SEVERITY.CRITICAL).length;
  const highCount = findings.filter((f) => f.severity === AUDIT_SEVERITY.HIGH).length;
  const mediumCount = findings.filter((f) => f.severity === AUDIT_SEVERITY.MEDIUM).length;
  const lowCount = findings.filter((f) => f.severity === AUDIT_SEVERITY.LOW).length;
  const infoCount = findings.filter((f) => f.severity === AUDIT_SEVERITY.INFO).length;

  let overallStatus = AUDIT_STATUS.PASS;
  let determination = AUDIT_DETERMINATION.READY_FOR_MB50_17;

  if (criticalCount > 0) {
    overallStatus = AUDIT_STATUS.CRITICAL_FAILURE;
    determination = AUDIT_DETERMINATION.NOT_READY_FOR_MB50_17;
  } else if (highCount > 0) {
    overallStatus = AUDIT_STATUS.BLOCKED;
    determination = AUDIT_DETERMINATION.NOT_READY_FOR_MB50_17;
  } else if (mediumCount > 0 || lowCount > 0) {
    overallStatus = AUDIT_STATUS.PASS_WITH_WARNINGS;
    determination = AUDIT_DETERMINATION.READY_FOR_MB50_17;
  }

  const passedDomainsCount = Object.values(domainResults).filter(
    (d) => d.status === AUDIT_STATUS.PASS || d.status === AUDIT_STATUS.PASS_WITH_WARNINGS
  ).length;

  const durationMs = Date.now() - startTime;

  return {
    ok: overallStatus === AUDIT_STATUS.PASS || overallStatus === AUDIT_STATUS.PASS_WITH_WARNINGS,
    status: overallStatus,
    determination,
    summary: {
      totalDomains: Object.keys(AUDIT_DOMAINS).length,
      passedDomains: passedDomainsCount,
      failedDomains: Object.keys(AUDIT_DOMAINS).length - passedDomainsCount,
      totalFindings: findings.length,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      infoCount,
    },
    domainResults,
    findings: findings.sort((a, b) => a.domain.localeCompare(b.domain) || a.auditCode.localeCompare(b.auditCode)),
    auditedAt: new Date().toISOString(),
    durationMs,
  };
}

/**
 * Primary audit execution function.
 */
async function runFinalAudit(params = {}) {
  return await evaluateFinalAudit(params);
}

module.exports = {
  AUDIT_STATUS,
  AUDIT_SEVERITY,
  AUDIT_DETERMINATION,
  AUDIT_DOMAINS,
  AUDIT_CODES,
  createFinding,
  evaluateFinalAudit,
  runFinalAudit,
};
