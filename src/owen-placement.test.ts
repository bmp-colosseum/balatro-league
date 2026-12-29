import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { buildOwenPlacement, type ReturnerInput, type RookieInput } from "./owen-placement.js";

// Deep ladder so moves can be exercised at the top, middle and bottom.
const DIVS = [
  { tierName: "Legendary", tierPosition: 1, name: "Legendary" }, // 0
  { tierName: "Rare", tierPosition: 2, name: "Rare 1" }, // 1
  { tierName: "Rare", tierPosition: 2, name: "Rare 2" }, // 2
  { tierName: "Rare", tierPosition: 2, name: "Rare 3" }, // 3
  { tierName: "Rare", tierPosition: 2, name: "Rare 4" }, // 4
  { tierName: "Uncommon", tierPosition: 3, name: "Uncommon 1" }, // 5
  { tierName: "Uncommon", tierPosition: 3, name: "Uncommon 2" }, // 6
];

// divSize = the size of the player's REAL division last season. Movement is keyed
// to finish POSITION within that size, so tests must pass the actual division
// size (not a fixed 10) for relegation/promotion to mean "finished bottom/top".
// up / down = that division's own stored promoteCount / relegateCount.
function returner(id: string, divIndex: number, standingRank: number, divSize: number, mmr = 1000, up = 1, down = 1): ReturnerInput {
  return { discordId: id, displayName: id, mmr, divIndex, standingRank, divSize, promoteCount: up, relegateCount: down, standing: { rank: standingRank, record: "0-0-0", points: 0 } };
}
const division = (prefix: string, divIndex: number, size: number, up: number, down: number) =>
  Array.from({ length: size }, (_, i) => returner(`${prefix}-${i + 1}`, divIndex, i + 1, size, 1000, up, down));
const idsIn = (out: ReturnType<typeof buildOwenPlacement>, i: number) => out[i]!.members.map((m) => m.discordId);
const divisionOf = (out: ReturnType<typeof buildOwenPlacement>, id: string) =>
  out.findIndex((d) => d.members.some((m) => m.discordId === id));

describe("promotion/relegation is keyed to actual finish position", () => {
  it("Legendary ↔ Rare 1 swaps exactly 1 up / 1 down (bottom finisher relegates)", () => {
    const leg = [1, 2, 3, 4, 5, 6].map((r) => returner(`leg${r}`, 0, r, 6, 2000));
    const rare1 = [1, 2, 3, 4, 5, 6].map((r) => returner(`r1-${r}`, 1, r, 6, 1800));
    const out = buildOwenPlacement(DIVS, [...leg, ...rare1], [], 100);
    expect(idsIn(out, 0)).toContain("r1-1"); // Rare 1's #1 promotes into Legendary
    expect(idsIn(out, 0)).not.toContain("leg6"); // Legendary's last relegates out
    expect(idsIn(out, 0)).toContain("leg1");
    expect(idsIn(out, 1)).toContain("leg6");
  });

  it("a NON-bottom finisher never relegates, even if everyone below them left", () => {
    // Legendary finished with 6. Only the players who finished 1st, 3rd and 5th
    // signed up again — 5th is now the lowest-ranked RETURNER, but they finished
    // 5th of 6, NOT last. They must HOLD, not drop to Rare 1. (This is the Toying
    // bug: lowest returner ≠ relegated.)
    const leg = [1, 3, 5].map((r) => returner(`leg${r}`, 0, r, 6, 2000));
    const out = buildOwenPlacement(DIVS, leg, [], 100);
    expect(idsIn(out, 0)).toEqual(expect.arrayContaining(["leg1", "leg3", "leg5"]));
    expect(idsIn(out, 1)).toHaveLength(0); // nobody dropped to Rare 1
  });

  it("the genuine bottom finisher DOES relegate even if the division below is empty", () => {
    // leg6 finished dead last (6 of 6) → relegated → drops to Rare 1, even with
    // nobody in Rare 1. Finishing last is earning relegation; gaps are manual.
    const leg = [1, 2, 3, 4, 5, 6].map((r) => returner(`leg${r}`, 0, r, 6, 2000));
    const out = buildOwenPlacement(DIVS, leg, [], 100, { topTarget: 6 });
    expect(out[0]!.members).toHaveLength(5);
    expect(idsIn(out, 1)).toEqual(["leg6"]);
  });

  it("Rare 1 ↔ Rare 2 swaps 1/1 when both are set to 1", () => {
    const rare1 = [1, 2, 3, 4, 5, 6].map((r) => returner(`r1-${r}`, 1, r, 6, 1800));
    const rare2 = [1, 2, 3, 4, 5, 6].map((r) => returner(`r2-${r}`, 2, r, 6, 1600));
    const out = buildOwenPlacement(DIVS, [...rare1, ...rare2], [], 100);
    expect(idsIn(out, 2)).toContain("r1-6"); // Rare 1's bottom relegates
    expect(idsIn(out, 2)).not.toContain("r1-5"); // 2nd-from-bottom holds
    expect(idsIn(out, 1)).toContain("r2-1"); // Rare 2's top promotes
  });
});

describe("each division's own counts decide how many move", () => {
  it("two big divisions set to 1/1 still move only 1 (size never decides here)", () => {
    const out = buildOwenPlacement(DIVS, [...division("r4", 4, 9, 1, 1), ...division("u1", 5, 9, 1, 1)], [], 100);
    expect(idsIn(out, 4).filter((id) => id.startsWith("u1"))).toEqual(["u1-1"]);
    expect(idsIn(out, 5).filter((id) => id.startsWith("r4"))).toEqual(["r4-9"]);
  });

  it("neighbours can differ: Rare 4 at 2/2 above Uncommon 1 at 1/1", () => {
    const out = buildOwenPlacement(DIVS, [...division("r4", 4, 9, 2, 2), ...division("u1", 5, 6, 1, 1)], [], 100);
    expect(idsIn(out, 3)).toEqual(["r4-1", "r4-2"]);
    expect(idsIn(out, 5).filter((id) => id.startsWith("r4"))).toEqual(["r4-8", "r4-9"]);
    expect(idsIn(out, 4).filter((id) => id.startsWith("u1"))).toEqual(["u1-1"]);
    expect(idsIn(out, 6)).toEqual(["u1-6"]);
  });

  it("the top never promotes and the bottom never relegates, whatever is stored", () => {
    const out = buildOwenPlacement(DIVS, [...division("leg", 0, 5, 2, 0), ...division("u2", 6, 5, 0, 2)], [], 100);
    expect(idsIn(out, 0)).toHaveLength(5);
    expect(idsIn(out, 6)).toHaveLength(5);
  });

  it("for any sizes and counts, exactly the stored number moves and nobody is lost", () => {
    const div = fc.record({ size: fc.integer({ min: 4, max: 14 }), up: fc.integer({ min: 0, max: 2 }), down: fc.integer({ min: 0, max: 2 }) });
    fc.assert(
      fc.property(fc.array(div, { minLength: DIVS.length, maxLength: DIVS.length }), (rows) => {
        const all = rows.flatMap((r, i) => division("d" + i, i, r.size, r.up, r.down));
        const out = buildOwenPlacement(DIVS, all, [], 100);
        expect(out.flatMap((d) => d.members)).toHaveLength(all.length);
        rows.forEach((r, i) => {
          const movedTo = (j: number) => all.filter((p) => p.divIndex === i && divisionOf(out, p.discordId) === j).length;
          expect(movedTo(i - 1)).toBe(i > 0 ? r.up : 0);
          expect(movedTo(i + 1)).toBe(i < DIVS.length - 1 ? r.down : 0);
        });
      }),
    );
  });
});

describe("buildOwenPlacement — rookies", () => {
  it("places a stronger rookie in a higher division than a weaker one", () => {
    const returners = [
      ...Array.from({ length: 5 }, (_, i) => returner(`hi${i}`, 3, i + 1, 5, 1000)),
      ...Array.from({ length: 5 }, (_, i) => returner(`lo${i}`, 6, i + 1, 5, 400)),
    ];
    const rookies: RookieInput[] = [
      { discordId: "strong", displayName: "strong", mmr: 1200 },
      { discordId: "weak", displayName: "weak", mmr: 300 },
    ];
    const out = buildOwenPlacement(DIVS, returners, rookies, 100);
    expect(divisionOf(out, "strong")).toBeLessThan(divisionOf(out, "weak"));
  });
});

describe("buildOwenPlacement — top division is never auto-trimmed to a cap", () => {
  it("leaves Legendary OVER the cap rather than dropping anyone beyond relegation", () => {
    // 7 Legendary finishers, empty Rare 1, topTarget 6. The bottom finisher (7th)
    // relegates → 6 remain. Even though that hits the cap incidentally, NOBODY is
    // dropped to ENFORCE the cap; only the genuine bottom finisher moved.
    const leg = Array.from({ length: 7 }, (_, i) => returner(`leg${i + 1}`, 0, i + 1, 7, 2000 - i * 10));
    const out = buildOwenPlacement(DIVS, leg, [], 100, { topTarget: 6 });
    expect(out[0]!.members).toHaveLength(6); // 7 − 1 relegated
    expect(idsIn(out, 1)).toEqual(["leg7"]); // only the bottom finisher
    // Confirm it's relegation, not a cap-trim: a non-bottom finisher never moves.
    expect(idsIn(out, 0)).toContain("leg6");
  });
});
