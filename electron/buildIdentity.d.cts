export interface ResumeStateLike {
  buildId?: string;
  outputPath?: string;
  plan?: unknown;
  copied?: string[];
  sourceFingerprint?: string;
  planFingerprint?: string;
  [key: string]: unknown;
}

export interface EvaluateResumeArgs {
  state: ResumeStateLike | null | undefined;
  outputPath: string;
  requestedPlan: unknown | null | undefined;
  expectedProjectId?: string;
  // MB50 — multi-media continuation: the destination may legitimately change
  // when a disc capacity limit was reached on the prior destination (only
  // honored when the persisted state has discStartIndex > 0).
  allowOutputPathChange?: boolean;
}

export interface ResumeVerdict {
  allowed: boolean;
  reason: string | null;
}

export declare function computeSourceFingerprint(plan: unknown): string;

export declare function computePlanFingerprint(plan: unknown): string;

export declare function evaluateResume(args: EvaluateResumeArgs): ResumeVerdict;
