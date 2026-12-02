import { describe, expect, it } from "vitest";
import { isQuotaError, lengthM, simplifyLine, usedBytes } from "../src/storage";
import type { LngLat } from "../src/geo";

describe("Browser-Speicher", () => {
  it("zählt die Belegung (2 Byte je Zeichen)", () => {
    const m = new Map([["a", "xyz"], ["bb", "1"]]);
    const st = { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null };
    expect(usedBytes(st)).toBe((1 + 3 + 2 + 1) * 2);
    expect(usedBytes(null)).toBe(0);
  });

  it("erkennt Speicher-voll-Fehler", () => {
    expect(isQuotaError({ name: "QuotaExceededError" })).toBe(true);
    expect(isQuotaError({ code: 22 })).toBe(true);
    expect(isQuotaError(new Error("x"))).toBe(false);
  });

  it("dünnt gerade Stücke aus, behält Kurven und Länge", () => {
    const line: LngLat[] = [];
    for (let i = 0; i <= 100; i++) line.push([10 + i * 0.0001, 47]); // gerade, ~760 m
    for (let i = 1; i <= 100; i++) line.push([10.01 + Math.sin(i / 10) * 0.001, 47 + i * 0.0001]); // Schlangenlinie
    const s = simplifyLine(line, 3);
    expect(s.length).toBeLessThan(line.length / 2);
    expect(s[0]).toEqual(line[0]);
    expect(s[s.length - 1]).toEqual(line[line.length - 1]);
    expect(Math.abs(lengthM(s) - lengthM(line)) / lengthM(line)).toBeLessThan(0.01);
  });
});
