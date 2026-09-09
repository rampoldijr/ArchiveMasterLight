// MB50.16 — Final Audit Engine (TypeScript facade)
// Re-exports canonical audit types and bridge helper

export type AuditStatus = 'PASS' | 'PASS_WITH_WARNINGS' | 'BLOCKED' | 'CRITICAL_FAILURE';
export type AuditSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type AuditDetermination = 'READY_FOR_MB50.17' | 'NOT_READY_FOR_MB50.17';

export interface AuditFinding {
  auditCode: string;
  severity: AuditSeverity;
  domain: string;
  status: AuditStatus;
  description: string;
  evidence: string[];
  affectedFiles: string[];
  recommendation: string;
}

export interface DomainAuditResult {
  domain: string;
  status: AuditStatus;
  findingsCount: number;
  checksPerformed: number;
}

export interface FinalAuditSummary {
  totalDomains: number;
  passedDomains: number;
  failedDomains: number;
  totalFindings: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
}

export interface FinalAuditReport {
  ok: boolean;
  status: AuditStatus;
  determination: AuditDetermination;
  summary: FinalAuditSummary;
  domainResults: Record<string, DomainAuditResult>;
  findings: AuditFinding[];
  auditedAt: string;
  durationMs: number;
}

export interface FinalAuditParams {
  repoRoot?: string;
  projectContext?: any;
  options?: {
    signal?: { cancelled: boolean };
    onProgress?: (event: { phase: string; progress: number }) => void;
  };
}

export const AUDIT_STATUS = {
  PASS: 'PASS' as AuditStatus,
  PASS_WITH_WARNINGS: 'PASS_WITH_WARNINGS' as AuditStatus,
  BLOCKED: 'BLOCKED' as AuditStatus,
  CRITICAL_FAILURE: 'CRITICAL_FAILURE' as AuditStatus,
};

export const AUDIT_SEVERITY = {
  INFO: 'INFO' as AuditSeverity,
  LOW: 'LOW' as AuditSeverity,
  MEDIUM: 'MEDIUM' as AuditSeverity,
  HIGH: 'HIGH' as AuditSeverity,
  CRITICAL: 'CRITICAL' as AuditSeverity,
};

export const AUDIT_DETERMINATION = {
  READY_FOR_MB50_17: 'READY_FOR_MB50.17' as AuditDetermination,
  NOT_READY_FOR_MB50_17: 'NOT_READY_FOR_MB50.17' as AuditDetermination,
};
