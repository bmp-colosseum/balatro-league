import { describe, expect, test } from "vitest";
import fc from "fast-check";
import type { DropPreview, OptionOutcome } from "./drop-preview-core";
import { buildDropPreviewView, countBestAfterDrop, type DropOptionKey, type DropPreviewContext } from "./drop-preview-view-core";

const names = new Map<string, string>([
  ["a", "Ann"],
  ["b", "Bob"],
  ["c", "Cy"],
  ["d", "Di"],
  ["e", "Ed"],
  ["L", "Lee"],
]);

const matches = [
  { id: "m1", playerAId: "d", playerBId: "a" },
  { id: "m2", playerAId: "e", playerBId: "b" },
  { id: "m3", playerAId: "zz", playerBId: "c" },
];

function outcome(p: Partial<OptionOutcome> = {}): OptionOutcome {
  const short = p.short ?? [];
  return {
    voidedIds: ["v1", "v2"],
    movedIds: [],
    createPairs: [],
    short,
    everyoneWhole: short.length === 0,
    ...p,
  };
}

function preview(p: Partial<DropPreview> = {}): DropPreview {
  return {
    replace: { allowed: false, blockingMatchIds: ["r1"] },
    leaverPlayed: 1,
    leaverUnplayed: 2,
    cleanRegenerate: false,
    noNew: outcome(),
    refill: outcome(),
    repair: { ...outcome(), exact: true },
    repairHelps: false,
    ...p,
  };
}

const okCtx: DropPreviewContext = { seasonActive: true, scheduleLocked: true, inSessionCount: 0 };

function build(
  p: DropPreview,
  n: ReadonlyMap<string, string>,
  m: ReadonlyArray<{ id: string; playerAId: string; playerBId: string }>,
  leaver: string,
  countBest: number | null,
  ctx: DropPreviewContext = okCtx,
): ReturnType<typeof buildDropPreviewView> {
  return buildDropPreviewView(p, n, m, leaver, countBest, ctx);
}

function recommendedKeys(v: ReturnType<typeof buildDropPreviewView>): DropOptionKey[] {
  return [v.replace, v.refill, v.repair, v.noNew].filter((o) => o.recommended).map((o) => o.key);
}

describe("countBestAfterDrop", () => {
  const base = { opponentsPerPlayer: null, defaultOpponentsPerPlayer: 4, activeCount: 8, droppedCount: 0 };
  test.each([
    ["all scoring -> null", { ...base, scoringMode: "all" }, null],
    ["empty mode -> null", { ...base, scoringMode: "" }, null],
    ["best-n, default 4, 8 active, 0 dropped -> 3", { ...base, scoringMode: "best-n" }, 3],
    ["best-n-void variant counts as best-n", { ...base, scoringMode: "best-n-void" }, 3],
    ["second drop -> 2", { ...base, scoringMode: "best-n", activeCount: 7, droppedCount: 1 }, 2],
    ["division override 6 wins over default", { ...base, scoringMode: "best-n", opponentsPerPlayer: 6 }, 5],
    ["target clamped to size-1 (4 players, default 4 -> 3, minus 1)", { ...base, scoringMode: "best-n", activeCount: 4 }, 2],
    ["clamps at 0", { ...base, scoringMode: "best-n", activeCount: 3, droppedCount: 5 }, 0],
  ])("%s", (_name, args, expected) => {
    expect(countBestAfterDrop(args)).toBe(expected);
  });
});

describe("buildDropPreviewView", () => {
  test("nothing played: replace is allowed and recommended", () => {
    const v = build(
      preview({ replace: { allowed: true, blockingMatchIds: [] }, leaverPlayed: 0 }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.replace.available).toBe(true);
    expect(v.replace.lines).toEqual(["Allowed: no results are recorded for Lee, so a new player can take their schedule as it is."]);
    expect(recommendedKeys(v)).toEqual(["replace"]);
  });

  test.each([
    [["r1"], "Blocked: 1 result already recorded for Lee."],
    [["r1", "r2"], "Blocked: 2 results already recorded for Lee."],
  ])("replace blocked by %j", (blocking, line) => {
    const v = build(
      preview({ replace: { allowed: false, blockingMatchIds: blocking }, leaverPlayed: blocking.length }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.replace.available).toBe(false);
    expect(v.replace.lines).toEqual([line]);
    expect(v.replace.recommended).toBe(false);
  });

  test("plain refill keeps everyone whole; repair hidden as unavailable", () => {
    const v = build(
      preview({ refill: outcome({ createPairs: [["c", "b"]] }) }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.summary).toBe("Everyone keeps a full schedule with a plain refill.");
    expect(recommendedKeys(v)).toEqual(["refill"]);
    expect(v.repair.available).toBe(false);
    expect(v.refill.available).toBe(true);
    expect(v.refill.lines).toEqual([
      "2 unplayed matches of Lee are removed.",
      "Bob vs Cy is added",
      "Everyone keeps a full schedule.",
    ]);
  });

  test("re-pair needed: moved matches listed, summary counts them", () => {
    const v = build(
      preview({
        refill: outcome({ short: [{ playerId: "c", missing: 1 }, { playerId: "b", missing: 1 }] }),
        repair: { ...outcome({ movedIds: ["m2", "m1"], createPairs: [["c", "d"], ["a", "b"]] }), exact: true },
        repairHelps: true,
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.summary).toBe("Everyone keeps a full schedule only if 2 unplayed matches are moved.");
    expect(recommendedKeys(v)).toEqual(["repair"]);
    expect(v.repair.available).toBe(true);
    expect(v.repair.lines).toEqual([
      "2 unplayed matches of Lee are removed.",
      "Ann vs Di is removed",
      "Bob vs Ed is removed",
      "Ann vs Bob is added",
      "Cy vs Di is added",
      "Everyone keeps a full schedule.",
    ]);
    expect(v.refill.shortNames).toEqual([
      { name: "Bob", missing: 1 },
      { name: "Cy", missing: 1 },
    ]);
    expect(v.refill.lines).toEqual([
      "2 unplayed matches of Lee are removed.",
      "No new matches are needed.",
      "Bob ends 1 match short.",
      "Cy ends 1 match short.",
    ]);
  });

  test("single moved match is singular", () => {
    const v = build(
      preview({
        refill: outcome({ short: [{ playerId: "c", missing: 1 }, { playerId: "b", missing: 1 }] }),
        repair: { ...outcome({ movedIds: ["m1"] }), exact: true },
        repairHelps: true,
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.summary).toBe("Everyone keeps a full schedule only if 1 unplayed match is moved.");
  });

  test("no option keeps everyone whole: fewest missing is recommended", () => {
    const v = build(
      preview({
        refill: outcome({ short: [{ playerId: "c", missing: 1 }] }),
        noNew: outcome({ short: [{ playerId: "c", missing: 1 }, { playerId: "b", missing: 1 }] }),
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.summary).toBe("No option keeps everyone whole: 1 player ends one match short.");
    expect(recommendedKeys(v)).toEqual(["refill"]);
  });

  test("repair that is available but not whole wins on fewer missing games", () => {
    const v = build(
      preview({
        refill: outcome({ short: [{ playerId: "c", missing: 1 }, { playerId: "b", missing: 1 }] }),
        repair: { ...outcome({ movedIds: ["m1"], short: [{ playerId: "c", missing: 1 }] }), exact: true },
        noNew: outcome({ short: [{ playerId: "c", missing: 1 }, { playerId: "b", missing: 1 }] }),
        repairHelps: true,
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(recommendedKeys(v)).toEqual(["repair"]);
    expect(v.summary).toBe("No option keeps everyone whole: 1 player ends one match short.");
  });

  test("tie between refill and noNew goes to refill", () => {
    const short = [{ playerId: "c", missing: 2 }];
    const v = build(preview({ refill: outcome({ short }), noNew: outcome({ short }) }), names, matches, "Lee", null);
    expect(recommendedKeys(v)).toEqual(["refill"]);
    expect(v.summary).toBe("No option keeps everyone whole: 1 player ends short by 2 matches in total.");
  });

  test("clean regenerate says the whole division is redrawn", () => {
    const v = build(
      preview({ cleanRegenerate: true, refill: outcome(), repair: { ...outcome(), exact: true } }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.refill.lines).toEqual([
      "2 unplayed matches of Lee are removed.",
      "Nothing has been played yet, so the whole division is redrawn from scratch.",
      "Everyone keeps a full schedule.",
    ]);
  });

  test("clean regenerate with odd parity leaves one player short without a name", () => {
    const odd = outcome({ short: [], everyoneWhole: false });
    const v = build(
      preview({ cleanRegenerate: true, refill: odd, repair: { ...odd, exact: true }, noNew: odd }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.refill.lines[2]).toBe("One player ends one match short (the redraw cannot make every slate even).");
    expect(v.summary).toBe("No option keeps everyone whole: 1 player ends one match short.");
    expect(recommendedKeys(v)).toEqual(["refill"]);
  });

  test("unknown ids render as a player", () => {
    const v = build(
      preview({
        refill: outcome({ createPairs: [["zz", "c"]], short: [{ playerId: "qq", missing: 1 }] }),
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.refill.lines).toContain("Cy vs a player is added");
    expect(v.refill.shortNames).toEqual([{ name: "a player", missing: 1 }]);
    const moved = build(
      preview({
        refill: outcome({ short: [{ playerId: "b", missing: 1 }] }),
        repair: { ...outcome({ movedIds: ["m3", "gone"] }), exact: true },
        repairHelps: true,
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(moved.repair.lines).toContain("Cy vs a player is removed");
    expect(moved.repair.lines).toContain("a match is removed");
  });

  test("leaver with no unplayed matches", () => {
    const v = build(preview({ noNew: outcome({ voidedIds: [] }) }), names, matches, "Lee", null);
    expect(v.noNew.lines).toEqual(["Lee has no unplayed matches to remove.", "No new matches are drawn.", "Everyone keeps a full schedule."]);
    expect(v.noNew.title).toBe("Drop with no new matches");
  });

  test.each([
    [null, null],
    [0, "Best-N scoring: after this drop each player's best 0 results count."],
    [1, "Best-N scoring: after this drop each player's best 1 result count."],
    [3, "Best-N scoring: after this drop each player's best 3 results count."],
  ])("countBestLine for %s", (countBest, line) => {
    expect(build(preview(), names, matches, "Lee", countBest).countBestLine).toBe(line);
  });

  test("option order and titles", () => {
    const v = build(preview(), names, matches, "Lee", null);
    expect(Object.keys(v)).toEqual(["replace", "refill", "repair", "noNew", "summary", "countBestLine"]);
    expect([v.replace.title, v.refill.title, v.repair.title, v.noNew.title]).toEqual([
      "Replace",
      "Drop and refill",
      "Drop and re-pair",
      "Drop with no new matches",
    ]);
  });

  test("replace recommended while refill is not whole: summary follows the recommendation", () => {
    const odd = outcome({ short: [], everyoneWhole: false });
    const v = build(
      preview({
        replace: { allowed: true, blockingMatchIds: [] },
        leaverPlayed: 0,
        cleanRegenerate: true,
        refill: odd,
        repair: { ...odd, exact: true },
        noNew: odd,
      }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(recommendedKeys(v)).toEqual(["replace"]);
    expect(v.summary).toBe("Everyone keeps a full schedule if a new player replaces Lee.");
  });

  test("replace recommended while refill is whole: summary names the replacement, not a refill", () => {
    const v = build(
      preview({ replace: { allowed: true, blockingMatchIds: [] }, leaverPlayed: 0 }),
      names,
      matches,
      "Lee",
      null,
    );
    expect(v.summary).toBe("Everyone keeps a full schedule if a new player replaces Lee.");
  });

  test("replace is blocked outside the active season and never recommended", () => {
    const v = build(
      preview({ replace: { allowed: true, blockingMatchIds: [] }, leaverPlayed: 0 }),
      names,
      matches,
      "Lee",
      null,
      { ...okCtx, seasonActive: false },
    );
    expect(v.replace.available).toBe(false);
    expect(v.replace.lines).toEqual(["Blocked: replace only works in the active season."]);
    expect(recommendedKeys(v)).toEqual(["refill"]);
    expect(v.summary).toBe("Everyone keeps a full schedule with a plain refill.");
  });

  test("unlocked division: only a plain drop is offered and recommended", () => {
    const v = build(
      preview({ replace: { allowed: true, blockingMatchIds: [] }, leaverPlayed: 0, repairHelps: true }),
      names,
      matches,
      "Lee",
      null,
      { ...okCtx, scheduleLocked: false },
    );
    const reason = "No schedule is locked for this division yet, so there are no matches to refill.";
    expect(v.refill.available).toBe(false);
    expect(v.refill.lines).toEqual([reason]);
    expect(v.repair.available).toBe(false);
    expect(v.repair.lines).toEqual([reason]);
    expect(v.noNew.available).toBe(true);
    expect(recommendedKeys(v)).toEqual(["noNew"]);
    expect(v.summary).toBe("No schedule is locked for this division yet, so dropping Lee only takes them out of the division.");
  });

  test.each([
    [0, false],
    [1, true],
    [3, true],
  ])("matches in play (%i) line on refill and repair only", (count, shown) => {
    const v = build(
      preview({
        refill: outcome({ short: [{ playerId: "c", missing: 1 }] }),
        repair: { ...outcome({ movedIds: ["m1"] }), exact: true },
        repairHelps: true,
      }),
      names,
      matches,
      "Lee",
      null,
      { ...okCtx, inSessionCount: count },
    );
    const line = count === 1 ? "1 match in play right now is left alone." : `${count} matches in play right now are left alone.`;
    expect(v.refill.lines.includes(line)).toBe(shown);
    expect(v.repair.lines.includes(line)).toBe(shown);
    expect(v.noNew.lines.some((l) => l.includes("in play right now"))).toBe(false);
  });

  test("property: exactly one option is recommended and it is available", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const shortArb = fc.array(
      fc.record({ playerId: fc.constantFrom(...ids), missing: fc.integer({ min: 1, max: 3 }) }),
      { maxLength: 4 },
    );
    const outcomeArb = fc.record({
      short: shortArb,
      parityOdd: fc.boolean(),
      movedIds: fc.subarray(["m1", "m2", "m3"]),
    });
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.nat({ max: 3 }),
        fc.boolean(),
        fc.boolean(),
        fc.record({ seasonActive: fc.boolean(), scheduleLocked: fc.boolean(), inSessionCount: fc.nat({ max: 3 }) }),
        outcomeArb,
        outcomeArb,
        outcomeArb,
        (allowed, played, helps, clean, ctx, r, p, n) => {
          const mk = (o: { short: { playerId: string; missing: number }[]; parityOdd: boolean; movedIds: string[] }): OptionOutcome =>
            outcome({ short: o.short, movedIds: o.movedIds, everyoneWhole: o.short.length === 0 && !o.parityOdd });
          const v = build(
            preview({
              replace: { allowed, blockingMatchIds: allowed ? [] : ["x"] },
              leaverPlayed: played,
              cleanRegenerate: clean,
              refill: mk(r),
              repair: { ...mk(p), exact: true },
              noNew: mk(n),
              repairHelps: helps,
            }),
            names,
            matches,
            "Lee",
            null,
            ctx,
          );
          const rec = [v.replace, v.refill, v.repair, v.noNew].filter((o) => o.recommended);
          expect(rec).toHaveLength(1);
          expect(rec[0]?.available).toBe(true);
          // The summary never contradicts the marked card.
          if (v.summary.startsWith("No option keeps everyone whole")) expect(rec[0]?.everyoneWhole).toBe(false);
          if (!ctx.seasonActive) expect(v.replace.recommended).toBe(false);
          if (!ctx.scheduleLocked) expect(v.noNew.recommended).toBe(true);
        },
      ),
    );
  });
});
