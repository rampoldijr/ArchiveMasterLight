export interface CanonicalBuildState {
  buildId: string;
  outputPath: string;
  plan: unknown;
  copied: string[];
  errors: unknown[];
  paused: boolean;
  sourceFingerprint: string | null;
  planFingerprint: string | null;
  discStartIndex?: number;
  indexRootPath?: string | null;
  indexDisc1Path?: string | null;
  updatedAt: number;
}

export interface SerializeBuildStateArgs {
  buildId: string;
  outputPath: string;
  plan: unknown;
  copied: Iterable<string>;
  errors: unknown[];
  paused: boolean;
  sourceFingerprint?: string;
  planFingerprint?: string;
  discStartIndex?: number;
  indexRootPath?: string | null;
  indexDisc1Path?: string | null;
  updatedAt?: number;
}

export interface PersistBuildStateArgs {
  statePath: string;
  content: string;
}

export declare function serializeBuildState(args: SerializeBuildStateArgs): CanonicalBuildState;

export declare function persistBuildState(args: PersistBuildStateArgs): Promise<void>;
