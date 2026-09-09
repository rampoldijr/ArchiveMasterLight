export enum DESTINATION_CHANGE_STATUS {
  VALID = 'VALID',
  UNAVAILABLE = 'UNAVAILABLE',
  NOT_WRITABLE = 'NOT_WRITABLE',
  IDENTITY_CHANGED = 'IDENTITY_CHANGED',
  FOREIGN_OWNERSHIP = 'FOREIGN_OWNERSHIP',
  INSUFFICIENT_CAPACITY = 'INSUFFICIENT_CAPACITY',
  REMOVED = 'REMOVED',
  ADDED = 'ADDED',
}

export enum DESTINATION_CHANGE_CODES {
  DESTINATION_VALID = 'DESTINATION_VALID',
  DESTINATION_UNAVAILABLE = 'DESTINATION_UNAVAILABLE',
  DESTINATION_NOT_WRITABLE = 'DESTINATION_NOT_WRITABLE',
  DESTINATION_IDENTITY_CHANGED = 'DESTINATION_IDENTITY_CHANGED',
  DESTINATION_FOREIGN_OWNERSHIP = 'DESTINATION_FOREIGN_OWNERSHIP',
  DESTINATION_INSUFFICIENT_CAPACITY = 'DESTINATION_INSUFFICIENT_CAPACITY',
  DESTINATION_REMOVED = 'DESTINATION_REMOVED',
  DESTINATION_ADDED = 'DESTINATION_ADDED',
}

export interface DestinationAvailabilityResult {
  ok: boolean;
  status: string;
  code: string;
  usableBytes: number;
  freeBytes: number;
  totalBytes: number;
  mediaId: string | null;
  device?: number;
  error?: string;
  recommendation?: string;
}

export interface DestinationStateChangeResult {
  hasChanges: boolean;
  requiresReplan: boolean;
  destinationStates: Array<{
    id: string;
    path: string;
    order: number;
    status: string;
    code: string;
    usableBytes: number;
    previousStatus: string | null;
    changed: boolean;
    error: string | null;
    recommendation: string | null;
    mediaId: string | null;
  }>;
  added: Array<any>;
  removed: Array<any>;
  invalidDestinations: Array<any>;
}

export interface ReplanUnwrittenParams {
  plan: any;
  completedFiles?: Array<string | any> | Set<string>;
  destinations?: Array<any>;
  options?: any;
}

export interface ReplaceDestinationParams {
  plan: any;
  oldDestinationId: string;
  newDestination: string | { path: string; [key: string]: any };
  completedFiles?: Array<string | any>;
  allDestinations?: Array<any>;
  options?: any;
  projectId?: string | null;
}

export function evaluateDestinationAvailability(
  destination: any,
  options?: any
): Promise<DestinationAvailabilityResult>;

export function detectDestinationStateChanges(
  destinations?: Array<any>,
  previousDestinations?: Array<any>,
  options?: any
): Promise<DestinationStateChangeResult>;

export function replanUnwrittenWork(params: ReplanUnwrittenParams): any;

export function replaceDestination(
  params: ReplaceDestinationParams
): Promise<{ ok: boolean; status?: string; code?: string; error?: string; recommendation?: string; plan?: any; destinations?: Array<any> }>;
