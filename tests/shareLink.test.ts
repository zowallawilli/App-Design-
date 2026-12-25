import { describe, expect, it } from "vitest";
import { decodeShare, encodeShare, shareCodeFrom } from "../src/shareLink";
import { cleanNotes, notesText } from "../src/notes";

describe("Tour-Link", () => {
  it("kodiert und dekodiert verlustfrei (auch Umlaute), Link-sicher und kompakt", async () => {
    const line = Array.from({ length: 800 }, (_, i) => [13.5 + i * 0.0001, 46.3 + Math.sin(i / 30) * 0.001]);
    const data = { v: 1, items: [{ kind: "fluss", name: "Soča · Žaga – Kobarid", line, notes: { permit: "Befahrung nur 10–18 Uhr" } }] };
    const code = await encodeShare(data);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThan(JSON.stringify(data).length / 1.5);
    expect(await decodeShare(code)).toEqual(data);
    expect(shareCodeFrom(`https://x.y/App/#t=${code}`)).toBe(code);
    expect(shareCodeFrom("#abc")).toBeNull();
  });

  it("beschädigter Link wirft", async () => {
    await expect(decodeShare("kaputt!!")).rejects.toThrow();
  });
});

describe("Checkliste", () => {
  it("nur ausgefüllte Felder, als Text", () => {
    expect(cleanNotes({ permit: "  ", note: " Holz nach Hochwasser " })).toEqual({ note: "Holz nach Hochwasser" });
    expect(cleanNotes({})).toBeUndefined();
    expect(notesText({ shuttle: "Taxi\nBovec", exits: "km 3 Brücke" })).toBe("Shuttle / travel: Taxi Bovec; Emergency exits: km 3 Brücke");
  });
});
