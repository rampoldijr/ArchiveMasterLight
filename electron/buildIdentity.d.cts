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
}

export interface ResumeVerdict {
  allowed: boolean;
  reason: string | null;
}

export declare function computeSourceFingerprint(plan: unknown): string;

export declare function computePlanFingerprint(plan: unknown): string;

export declare function evaluateResume(args: EvaluateResumeArgs): ResumeVerdict;
