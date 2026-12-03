import { describe, expect, it } from "vitest";
import { fullJitterDelay } from "../src/ws/backoff.js";

describe("fullJitterDelay", () => {
  it("grows exponentially from 1 second up to a 30 second ceiling", () => {
    const top = { random: () => 0.999999 };
    expect(fullJitterDelay(0, top)).toBe(999);
    expect(fullJitterDelay(1, top)).toBe(1999);
    expect(fullJitterDelay(3, top)).toBe(7999);
    expect(fullJitterDelay(5, top)).toBe(29_999);
    expect(fullJitterDelay(50, top)).toBe(29_999);
  });

  it("uses the whole range down to zero (full jitter)", () => {
    expect(fullJitterDelay(4, { random: () => 0 })).toBe(0);
    expect(fullJitterDelay(4, { random: () => 0.5 })).toBe(8000);
  });

  it("honours custom bounds", () => {
    expect(fullJitterDelay(10, { baseMs: 10, maxMs: 100, random: () => 0.5 })).toBe(50);
  });
});
