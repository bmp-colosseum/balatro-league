import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  buildGuard,
  canRelay,
  inputsMatchPreview,
  carryOverMembers,
  divisionIdForLateSignup,
  divisionSizes,
  parseShapeParams,
  shapeFromInputs,
  shapeQuery,
  shapeSummary,
  sizeExtremes,
  slotForDivision,
  slotsFromDivisions,
  slotsFromPlacement,
  slotsFromShape,
  standardShapeInputs,
  tierCounts,
  type LadderSlot,
} from "./season-shape-core";
import { owenLadder, type TierConfig } from "./season-plan";
import { formatDivisionName } from "./format-season";

// The construction loadContinuityPlacement used before slots existed.
function oldOwenDivs(signups: number) {
  const ladder = owenLadder(signups);
  const owenDivs: { tierName: string; tierPosition: number; name: string }[] = [];
  const indexByTierPos = new Map<string, number>();
  const tierCount = new Map<string, number>();
  ladder.forEach((t, tierIndex) => {
    tierCount.set(t.name, t.divisionCount);
    for (let g = 1; g <= t.divisionCount; g++) {
      indexByTierPos.set(`${t.name}:${g}`, owenDivs.length);
      owenDivs.push({ tierName: t.name, tierPosition: tierIndex + 1, name: formatDivisionName(t.name, g, t.divisionCount) });
    }
  });
  const oldIndex = (tierName: string, groupNumber: number): number => {
    const cnt = tierCount.get(tierName);
    if (cnt == null) return owenDivs.length - 1;
    return indexByTierPos.get(`${tierName}:${Math.min(groupNumber, cnt)}`) ?? owenDivs.length - 1;
  };
  return { owenDivs, oldIndex };
}

function draftOf(counts: Record<string, number>): { tierName: string; tierPosition: number; groupNumber: number; name: string; id: string }[] {
  const out: { tierName: string; tierPosition: number; groupNumber: number; name: string; id: string }[] = [];
  Object.entries(counts).forEach(([tierName, count], ti) => {
    for (let g = 1; g <= count; g++) {
      const name = formatDivisionName(tierName, g, count);
      out.push({ tierName, tierPosition: ti + 1, groupNumber: g, name, id: `id-${name}` });
    }
  });
  return out;
}

describe("slotsFromShape on the default ladder", () => {
  it.each([60, 77, 78, 95, 96, 120])("matches the old construction for %i signups", (n) => {
    const { owenDivs } = oldOwenDivs(n);
    const slots = slotsFromShape(owenLadder(n));
    expect(slots.map(({ tierName, tierPosition, name }) => ({ tierName, tierPosition, name }))).toEqual(owenDivs);
  });

  it.each([60, 77, 78, 95, 96, 120])("slotForDivision matches the old clamp for %i signups", (n) => {
    const { oldIndex } = oldOwenDivs(n);
    const slots = slotsFromShape(owenLadder(n));
    for (const tier of ["Legendary", "Rare", "Uncommon", "Common", "Elite"]) {
      for (let g = 1; g <= 9; g++) expect(slotForDivision(slots, tier, g)).toBe(oldIndex(tier, g));
    }
  });
});

describe("slotForDivision", () => {
  it("handles group gaps: Common 1, 2, 4", () => {
    const slots = slotsFromDivisions(draftOf({ Legendary: 1, Common: 0 }).concat(
      [1, 2, 4].map((g) => ({ tierName: "Common", tierPosition: 2, groupNumber: g, name: `Common ${g}`, id: `c${g}` })),
    ));
    const idx = (g: number) => slots[slotForDivision(slots, "Common", g)]!.name;
    expect(idx(4)).toBe("Common 4");
    expect(idx(3)).toBe("Common 2");
    expect(idx(9)).toBe("Common 4");
    expect(idx(1)).toBe("Common 1");
  });

  it("a group below the tier's first goes to the first slot; an unknown tier to the last", () => {
    const slots = slotsFromDivisions(
      [3, 4].map((g) => ({ tierName: "Rare", tierPosition: 2, groupNumber: g, name: `Rare ${g}`, id: `r${g}` })),
    );
    expect(slotForDivision(slots, "Rare", 1)).toBe(0);
    expect(slotForDivision(slots, "Mythic", 1)).toBe(1);
  });

  it("always returns a valid index inside the same tier when the tier exists", () => {
    const tierArb = fc.constantFrom("Legendary", "Rare", "Uncommon", "Common");
    const slotsArb = fc
      .record({ rare: fc.integer({ min: 1, max: 8 }), uncommon: fc.integer({ min: 1, max: 8 }), common: fc.integer({ min: 1, max: 8 }) })
      .map((i) => slotsFromShape(shapeFromInputs(i)));
    fc.assert(
      fc.property(slotsArb, tierArb, fc.integer({ min: 0, max: 40 }), (slots, tier, group) => {
        const i = slotForDivision(slots, tier, group);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(slots.length);
        expect(slots[i]!.tierName).toBe(tier);
      }),
    );
  });
});

describe("parseShapeParams", () => {
  it.each<{ name: string; raw: Parameters<typeof parseShapeParams>[0]; counts: [number, number, number] | null }>([
    { name: "plain numbers", raw: { rare: "3", uncommon: "4", common: "4" }, counts: [3, 4, 4] },
    { name: "clamps low", raw: { rare: "0", uncommon: "1", common: "1" }, counts: [1, 1, 1] },
    { name: "clamps high", raw: { rare: "99", uncommon: "8", common: "9" }, counts: [8, 8, 8] },
    { name: "missing value", raw: { rare: "3", uncommon: "4" }, counts: null },
    { name: "no values", raw: {}, counts: null },
    { name: "junk text", raw: { rare: "abc", uncommon: "4", common: "4" }, counts: null },
    { name: "decimal", raw: { rare: "2.5", uncommon: "4", common: "4" }, counts: null },
    { name: "negative", raw: { rare: "-2", uncommon: "4", common: "4" }, counts: null },
    { name: "empty string", raw: { rare: "", uncommon: "4", common: "4" }, counts: null },
    { name: "repeated param", raw: { rare: ["3", "4"], uncommon: "4", common: "4" }, counts: null },
  ])("$name", ({ raw, counts }) => {
    const shape = parseShapeParams(raw);
    if (counts == null) expect(shape).toBeNull();
    else expect(shape?.map((t) => t.divisionCount)).toEqual([1, ...counts]);
  });

  it("round-trips through shapeQuery", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }), (rare, uncommon, common) => {
        const q = new URLSearchParams(shapeQuery({ rare, uncommon, common }));
        const shape = parseShapeParams({ rare: q.get("rare"), uncommon: q.get("uncommon"), common: q.get("common") });
        expect(standardShapeInputs(shape ?? [])).toEqual({ rare, uncommon, common });
      }),
    );
  });
});

describe("shape sizes", () => {
  it("3/4/4 is 12 divisions and the sizes add up to every player", () => {
    const shape = shapeFromInputs({ rare: 3, uncommon: 4, common: 4 });
    const slots = slotsFromShape(shape);
    expect(slots).toHaveLength(12);
    expect(slots.map((s) => s.name)).toEqual([
      "Legendary", "Rare 1", "Rare 2", "Rare 3", "Uncommon 1", "Uncommon 2", "Uncommon 3", "Uncommon 4",
      "Common 1", "Common 2", "Common 3", "Common 4",
    ]);
    const sum = shapeSummary(shape, 71, 6);
    expect(sum.divisions).toBe(12);
    expect(sum.restDivisions).toBe(11);
    expect(sum.average).toBe(5.9);
    expect([sum.smallest, sum.largest]).toEqual([5, 6]);
    const placed = [6, ...Array.from({ length: 11 }, (_, i) => (i < 65 % 11 ? 6 : 5))];
    expect(placed.reduce((a, b) => a + b, 0)).toBe(71);
    expect(divisionSizes(placed, []).reduce((a, b) => a + b, 0)).toBe(71);
  });

  it.each<{ name: string; inputs: [number, number, number]; divisions: number; smallest: number; largest: number }>([
    { name: "same as last season (4/4/4)", inputs: [4, 4, 4], divisions: 13, smallest: 5, largest: 6 },
    { name: "one more Common than last season", inputs: [4, 4, 5], divisions: 14, smallest: 5, largest: 5 },
    { name: "one fewer Common than last season", inputs: [4, 4, 3], divisions: 12, smallest: 5, largest: 6 },
  ])("71 players, $name", ({ inputs, divisions, smallest, largest }) => {
    const s = shapeSummary(shapeFromInputs({ rare: inputs[0], uncommon: inputs[1], common: inputs[2] }), 71, 6);
    expect(s.divisions).toBe(divisions);
    expect([s.smallest, s.largest]).toEqual([smallest, largest]);
  });

  it("carried players count toward the real sizes and the extremes skip Legendary", () => {
    const sizes = divisionSizes([6, 5, 5, 4], [3, 3, 1, 99, -1]);
    expect(sizes).toEqual([6, 6, 5, 6]);
    const rows = sizes.map((size, i) => ({ name: `d${i}`, size }));
    expect(sizeExtremes(rows)).toEqual({ smallest: { name: "d2", size: 5 }, largest: { name: "d1", size: 6 } });
    expect(sizeExtremes([{ name: "only", size: 6 }])).toBeNull();
  });
});

describe("standardShapeInputs / tierCounts", () => {
  it("reads the standard ladder from divisions", () => {
    const d = draftOf({ Legendary: 1, Rare: 3, Uncommon: 4, Common: 3 });
    expect(standardShapeInputs(tierCounts(d))).toEqual({ rare: 3, uncommon: 4, common: 3 });
  });
  it.each<{ name: string; tiers: TierConfig[] }>([
    { name: "two Legendary divisions", tiers: [{ name: "Legendary", divisionCount: 2 }, { name: "Rare", divisionCount: 3 }, { name: "Uncommon", divisionCount: 3 }, { name: "Common", divisionCount: 3 }] },
    { name: "a missing tier", tiers: [{ name: "Legendary", divisionCount: 1 }, { name: "Rare", divisionCount: 3 }, { name: "Common", divisionCount: 3 }] },
    { name: "an extra tier", tiers: [{ name: "Legendary", divisionCount: 1 }, { name: "Rare", divisionCount: 3 }, { name: "Uncommon", divisionCount: 3 }, { name: "Common", divisionCount: 3 }, { name: "Bronze", divisionCount: 1 }] },
    { name: "wrong order", tiers: [{ name: "Legendary", divisionCount: 1 }, { name: "Common", divisionCount: 3 }, { name: "Uncommon", divisionCount: 3 }, { name: "Rare", divisionCount: 3 }] },
    { name: "nothing", tiers: [] },
  ])("is null for $name", ({ tiers }) => {
    expect(standardShapeInputs(tiers)).toBeNull();
  });
});

describe("canRelay", () => {
  const draft = { isActive: false, endedAt: null, scheduleLocked: false, matchCount: 0 };
  it.each<{ name: string; season: Parameters<typeof canRelay>[0]; ok: boolean }>([
    { name: "a plain draft", season: draft, ok: true },
    { name: "a live season", season: { ...draft, isActive: true }, ok: false },
    { name: "an ended season", season: { ...draft, endedAt: new Date("2026-11-01") }, ok: false },
    { name: "a locked schedule", season: { ...draft, scheduleLocked: true }, ok: false },
    { name: "a reopened season with matches (endedAt cleared)", season: { ...draft, matchCount: 40 }, ok: false },
    { name: "a single match", season: { ...draft, matchCount: 1 }, ok: false },
  ])("$name", ({ season, ok }) => {
    expect(canRelay(season)).toBe(ok);
  });
});

describe("buildGuard", () => {
  it.each<{ name: string; canRelay: boolean; memberCount: number; replace: boolean; out: string }>([
    { name: "empty draft, plain build", canRelay: true, memberCount: 0, replace: false, out: "ok" },
    { name: "populated draft, plain build (stale tab)", canRelay: true, memberCount: 40, replace: false, out: "HAS_MEMBERS" },
    { name: "populated draft, explicit re-lay", canRelay: true, memberCount: 40, replace: true, out: "ok" },
    { name: "played season, even with replace", canRelay: false, memberCount: 40, replace: true, out: "ALREADY_BUILT" },
    { name: "live season, empty", canRelay: false, memberCount: 0, replace: false, out: "ALREADY_BUILT" },
  ])("$name", ({ out, ...input }) => {
    expect(buildGuard(input)).toBe(out);
  });
});

describe("inputsMatchPreview", () => {
  const previewed = { rare: 3, uncommon: 4, common: 4 };
  it.each<{ name: string; typed: { rare: string; uncommon: string; common: string }; same: boolean }>([
    { name: "unchanged", typed: { rare: "3", uncommon: "4", common: "4" }, same: true },
    { name: "Common 5 typed", typed: { rare: "3", uncommon: "4", common: "5" }, same: false },
    { name: "blank", typed: { rare: "", uncommon: "4", common: "4" }, same: false },
    { name: "junk", typed: { rare: "x", uncommon: "4", common: "4" }, same: false },
    { name: "padded spaces still equal", typed: { rare: " 3 ", uncommon: "4", common: "4" }, same: true },
  ])("$name", ({ typed, same }) => {
    expect(inputsMatchPreview(typed, previewed)).toBe(same);
  });
});

describe("late signups in a hand-built draft", () => {
  // Draft: Legendary, Rare 1-3, Uncommon 1-4 (hand-added), Common 1-3.
  const draft = draftOf({ Legendary: 1, Rare: 3, Uncommon: 4, Common: 3 });
  const draftSlots = slotsFromDivisions(draft);

  it("a signup projected to Common 1 is placed in Common 1", () => {
    const projected = draftSlots.findIndex((s) => s.name === "Common 1");
    expect(divisionIdForLateSignup(draft, projected)).toBe("id-Common 1");
  });

  it("the default ladder would have put the same index in Uncommon 4", () => {
    const defaultIndexOfCommon1 = slotsFromShape(owenLadder(60)).findIndex((s) => s.name === "Common 1");
    expect(defaultIndexOfCommon1).toBe(7);
    expect(draft[defaultIndexOfCommon1]!.name).toBe("Uncommon 4");
  });

  it("no projection, or one out of range, lands in the bottom division", () => {
    expect(divisionIdForLateSignup(draft, undefined)).toBe("id-Common 3");
    expect(divisionIdForLateSignup(draft, 99)).toBe("id-Common 3");
    expect(divisionIdForLateSignup(draft, -4)).toBe("id-Legendary");
    expect(divisionIdForLateSignup([], 0)).toBeUndefined();
  });
});

describe("carryOverMembers", () => {
  const slots: LadderSlot[] = slotsFromShape(shapeFromInputs({ rare: 3, uncommon: 3, common: 3 }));
  const member = (discordId: string, tierName: string, groupNumber: number, banned = false) => ({
    discordId,
    displayName: discordId,
    banned,
    tierName,
    groupNumber,
  });

  it("keeps a hand-added player whose division no longer exists in the new shape", () => {
    const out = carryOverMembers({
      oldMembers: [member("a", "Uncommon", 4), member("b", "Common", 6), member("c", "Mythic", 1)],
      signupDiscordIds: [],
      slots,
    });
    expect(out.map((m) => [m.discordId, m.divisionName])).toEqual([
      ["a", "Uncommon 3"],
      ["b", "Common 3"],
      ["c", "Common 3"],
    ]);
  });

  it("leaves out signed-up players (withdrawn too) and banned players", () => {
    const out = carryOverMembers({
      oldMembers: [member("signed", "Rare", 1), member("withdrawn", "Rare", 2), member("banned", "Rare", 1, true), member("hand", "Rare", 3)],
      signupDiscordIds: ["signed", "withdrawn"],
      slots,
    });
    expect(out.map((m) => m.discordId)).toEqual(["hand"]);
    expect(out[0]).toMatchObject({ divisionName: "Rare 3", slotIndex: 3 });
  });

  it("carries nobody into an empty layout and never twice", () => {
    expect(carryOverMembers({ oldMembers: [member("a", "Rare", 1)], signupDiscordIds: [], slots: [] })).toEqual([]);
    expect(carryOverMembers({ oldMembers: [member("a", "Rare", 1), member("a", "Rare", 2)], signupDiscordIds: [], slots })).toHaveLength(1);
  });

  it("every carried slot index is a valid index (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ tier: fc.constantFrom("Legendary", "Rare", "Uncommon", "Common", "Other"), group: fc.integer({ min: 1, max: 12 }) }), { maxLength: 30 }),
        (rows) => {
          const old = rows.map((r, i) => member(`p${i}`, r.tier, r.group));
          const out = carryOverMembers({ oldMembers: old, signupDiscordIds: [], slots });
          expect(out).toHaveLength(old.length);
          for (const c of out) expect(slots[c.slotIndex]?.name).toBe(c.divisionName);
        },
      ),
    );
  });
});

describe("slotsFromPlacement", () => {
  it("counts group numbers per tier in list order", () => {
    const slots = slotsFromPlacement([
      { tierName: "Legendary", tierPosition: 1, name: "Legendary" },
      { tierName: "Rare", tierPosition: 2, name: "Rare 1" },
      { tierName: "Rare", tierPosition: 2, name: "Rare 2" },
    ]);
    expect(slots.map((s) => [s.tierName, s.groupNumber])).toEqual([["Legendary", 1], ["Rare", 1], ["Rare", 2]]);
  });
});
