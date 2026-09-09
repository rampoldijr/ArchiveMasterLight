// Type declarations for MB50.16 Final Audit Engine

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

export const AUDIT_STATUS: Record<string, AuditStatus>;
export const AUDIT_SEVERITY: Record<string, AuditSeverity>;
export const AUDIT_DETERMINATION: Record<string, AuditDetermination>;
export const AUDIT_DOMAINS: Record<string, string>;
export const AUDIT_CODES: Record<string, string>;

export function createFinding(params: Partial<AuditFinding>): AuditFinding;
export function evaluateFinalAudit(params?: FinalAuditParams): Promise<FinalAuditReport>;
export function runFinalAudit(params?: FinalAuditParams): Promise<FinalAuditReport>;
