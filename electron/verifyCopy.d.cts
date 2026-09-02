export interface CopyOutcome {
  verified: boolean;
  error: string | null;
}

export interface DecideCopyOutcomeArgs {
  copySucceeded: boolean;
  verifyEnabled: boolean;
  expectedHash?: string | null;
  actualHash?: string | null;
  verifyError?: unknown;
}

export declare function decideCopyOutcome(args: DecideCopyOutcomeArgs): CopyOutcome;
