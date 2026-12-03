import { CliError } from "../errors.js";
import type {
  BookmarkSendResult,
  DevicePoll,
  DeviceStart,
  DeviceTokenError,
  EndpointInfo,
  EnsuredRoute,
  EventDetail,
  EventsQuery,
  EventSummary,
  Me,
} from "./types.js";

export type FetchLike = typeof fetch;

export class ApiError extends CliError {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

async function send(fetchImpl: FetchLike, baseUrl: string, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    const reason = cause?.code ?? cause?.message ?? (error as Error).message;
    throw new CliError(`Could not reach ${baseUrl} (${reason}). Check your network connection and the API URL.`);
  }
}

async function failure(response: Response): Promise<ApiError> {
  let detail = "";
  try {
    const text = await response.text();
    try {
      const json = JSON.parse(text) as { detail?: string; error?: string };
      detail = json.detail ?? json.error ?? text;
    } catch {
      detail = text;
    }
  } catch {
    // ignore unreadable bodies
  }
  if (response.status === 401) {
    return new ApiError(401, "Your API key is invalid or was revoked. Run `hookrelay login` again.");
  }
  return new ApiError(response.status, detail ? `${detail} (HTTP ${response.status})` : `Request failed with HTTP ${response.status}`);
}

export class ApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string, private readonly apiKey: string, private readonly fetchImpl: FetchLike = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  me(): Promise<Me> {
    return this.request("GET", "/cli/v1/me");
  }

  endpoints(): Promise<EndpointInfo[]> {
    return this.request("GET", "/cli/v1/endpoints");
  }

  ensureRoute(input: { endpointId: string; destinationName: string; path?: string }): Promise<EnsuredRoute> {
    return this.request("POST", "/cli/v1/routes:ensure", { body: input });
  }

  events(query: EventsQuery = {}): Promise<EventSummary[]> {
    return this.request("GET", "/cli/v1/events", { query: { ...query } });
  }

  event(id: string): Promise<EventDetail> {
    return this.request("GET", `/cli/v1/events/${encodeURIComponent(id)}`);
  }

  replay(id: string, destinationId?: string): Promise<{ deliveriesQueued: number }> {
    return this.request("POST", `/cli/v1/events/${encodeURIComponent(id)}/replay`, { body: { destinationId: destinationId ?? null } });
  }

  sendBookmark(id: string, options: { destinationId?: string; wait?: boolean } = {}): Promise<BookmarkSendResult> {
    return this.request("POST", `/cli/v1/bookmarks/${encodeURIComponent(id)}/send`, {
      query: { destinationId: options.destinationId, wait: options.wait ? "true" : undefined },
    });
  }

  private async request<T>(
    method: string,
    path: string,
    options: { query?: Record<string, string | number | undefined>; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" };
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const response = await send(this.fetchImpl, this.baseUrl, url.toString(), init);
    if (!response.ok) throw await failure(response);
    return (await response.json()) as T;
  }
}

export async function startDeviceAuth(
  baseUrl: string,
  input: { deviceName: string; clientVersion: string },
  fetchImpl: FetchLike = fetch,
): Promise<DeviceStart> {
  const root = baseUrl.replace(/\/+$/, "");
  const response = await send(fetchImpl, root, `${root}/api/v1/auth/device`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as DeviceStart;
}

export async function pollDeviceToken(baseUrl: string, deviceCode: string, fetchImpl: FetchLike = fetch): Promise<DevicePoll> {
  const root = baseUrl.replace(/\/+$/, "");
  const response = await send(fetchImpl, root, `${root}/api/v1/auth/device/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceCode }),
  });
  if (response.ok) {
    const token = (await response.json()) as { apiKey: string; workspaceId: string };
    return { kind: "token", apiKey: token.apiKey, workspaceId: token.workspaceId };
  }
  if (response.status === 400) {
    const body = (await response.json().catch(() => ({}))) as { error?: DeviceTokenError; interval?: number };
    if (body.error) return { kind: "error", error: body.error, interval: body.interval };
  }
  throw await failure(response);
}
