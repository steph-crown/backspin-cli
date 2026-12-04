export interface Me {
  workspaceId: string;
  userId: string;
  keyId: string;
  scopes: string[];
  /** Sent by newer servers; absent from older ones, so the ids are the fallback. */
  userName?: string;
  userEmail?: string;
  workspaceName?: string;
}

export interface EndpointInfo {
  id: string;
  publicId: string;
  name: string;
  provider: string;
  url: string;
}

export interface EnsuredRoute {
  endpointId: string;
  destinationId: string;
  routeId: string;
}

export interface EventSummary {
  id: string;
  endpointId: string;
  receivedAt: string;
  method: string;
  path: string;
  eventType: string | null;
  signatureStatus: string;
  isDuplicate: boolean;
  deliveryCount: number;
  overallState: string | null;
}

export interface EventDetail {
  id: string;
  endpointId: string;
  receivedAt: string;
  method: string;
  path: string;
  query: string | null;
  headers: Record<string, unknown>;
  body: string | null;
  contentType: string | null;
  sourceIp: string | null;
  eventType: string | null;
  signatureStatus: string;
  isDuplicate: boolean;
  sizeBytes: number;
}

export interface EventsQuery {
  endpointId?: string;
  eventType?: string;
  from?: string;
  limit?: number;
}

export interface BookmarkSendResult {
  eventId: string;
  deliveriesQueued: number;
  deliveries: { id: string; destinationId: string; state: string; attemptCount: number }[];
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export type DeviceTokenError = "authorization_pending" | "slow_down" | "expired_token" | "access_denied" | "invalid_grant";

export type DevicePoll =
  | { kind: "token"; apiKey: string; workspaceId: string }
  | { kind: "error"; error: DeviceTokenError; interval?: number };
