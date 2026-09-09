// Client Engine Parity for Dynamic Destination Change (MB50.10)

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

export interface DestinationStateRecord {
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
}

export interface DestinationStateChangeResult {
  hasChanges: boolean;
  requiresReplan: boolean;
  destinationStates: DestinationStateRecord[];
  added: any[];
  removed: any[];
  invalidDestinations: DestinationStateRecord[];
}
