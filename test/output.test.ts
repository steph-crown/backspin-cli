import { describe, expect, it } from "vitest";
import { colorEnabled, eventTypeFromBody, formatDeliveryLine, painter, prettyBody, renderTable } from "../src/output.js";

describe("formatDeliveryLine", () => {
  const base = { time: new Date(2026, 10, 2, 14, 32, 1), provider: "STRIPE", eventType: "charge.succeeded", method: "POST", targetPath: "/webhooks/stripe", durationMs: 34 };

  it("prints the documented one-line shape", () => {
    expect(formatDeliveryLine({ ...base, status: 200 })).toBe("14:32:01  stripe  charge.succeeded  →  POST /webhooks/stripe  200  34ms");
  });

  it("shows the failure kind when there was no HTTP status", () => {
    expect(formatDeliveryLine({ ...base, status: null, errorType: "connection_refused" })).toContain("connection_refused");
  });

  it("only colours when asked to", () => {
    expect(formatDeliveryLine({ ...base, status: 200 }, painter(true))).toContain("\u001b[32m200");
    expect(formatDeliveryLine({ ...base, status: 200 }, painter(false))).not.toContain("\u001b");
    expect(colorEnabled(true, { NO_COLOR: "1" })).toBe(false);
    expect(colorEnabled(false, {})).toBe(false);
    expect(colorEnabled(true, {})).toBe(true);
  });
});

describe("helpers", () => {
  it("finds the event type in common JSON shapes", () => {
    expect(eventTypeFromBody('{"type":"charge.succeeded"}')).toBe("charge.succeeded");
    expect(eventTypeFromBody('{"event":"push"}')).toBe("push");
    expect(eventTypeFromBody("not json")).toBe("-");
    expect(eventTypeFromBody('{"other":1}')).toBe("-");
  });

  it("aligns table columns and pretty-prints JSON bodies", () => {
    expect(renderTable(["A", "LONGER"], [["xx", "1"], ["y", "22"]])).toBe("A   LONGER\nxx  1\ny   22");
    expect(prettyBody('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyBody("plain")).toBe("plain");
    expect(prettyBody(null)).toBe("");
  });
});
