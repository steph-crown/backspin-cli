const ANSI = { reset: "\u001b[0m", dim: "\u001b[2m", green: "\u001b[32m", red: "\u001b[31m", yellow: "\u001b[33m", cyan: "\u001b[36m" };

export interface Painter {
  dim(text: string): string;
  green(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  cyan(text: string): string;
}

export function painter(enabled: boolean): Painter {
  const wrap = (code: string) => (text: string) => (enabled ? `${code}${text}${ANSI.reset}` : text);
  return { dim: wrap(ANSI.dim), green: wrap(ANSI.green), red: wrap(ANSI.red), yellow: wrap(ANSI.yellow), cyan: wrap(ANSI.cyan) };
}

export function colorEnabled(isTTY: boolean, env: Record<string, string | undefined>): boolean {
  return isTTY && !env.NO_COLOR && env.TERM !== "dumb";
}

export function formatTime(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/** Best-effort event type from a JSON body (`type`, `event` or `eventType`). */
export function eventTypeFromBody(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    for (const key of ["type", "event", "eventType"]) {
      const value = parsed[key];
      if (typeof value === "string" && value) return value;
    }
  } catch {
    // not JSON
  }
  return "-";
}

export interface DeliveryLine {
  time: Date;
  provider: string;
  eventType: string;
  method: string;
  targetPath: string;
  status: number | null;
  durationMs: number;
  errorType?: string;
}

/** `14:32:01  stripe  charge.succeeded  →  POST /webhooks/stripe  200  34ms` */
export function formatDeliveryLine(line: DeliveryLine, paint: Painter = painter(false)): string {
  const outcome =
    line.status === null
      ? paint.red(line.errorType ?? "failed")
      : line.status >= 200 && line.status < 300
        ? paint.green(String(line.status))
        : paint.red(String(line.status));
  return [
    paint.dim(formatTime(line.time)),
    paint.cyan(line.provider.toLowerCase()),
    line.eventType,
    "→",
    `${line.method} ${line.targetPath}`,
    outcome,
    paint.dim(`${line.durationMs}ms`),
  ].join("  ");
}

export function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) => Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length)));
  const format = (cells: string[]) => cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd();
  return [format(headers), ...rows.map(format)].join("\n");
}

export function prettyBody(body: string | null): string {
  if (!body) return "";
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
