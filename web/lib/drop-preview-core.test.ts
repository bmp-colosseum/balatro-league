import { describe, expect, test } from "vitest";
import fc from "fast-check";
import type { ExistingMatch } from "./schedule";
import { planDivisionResync } from "./schedule";
import { isUnplayedPending } from "./schedule-locked";
import { planDivisionRepair, previewDrop, type OptionOutcome } from "./drop-preview-core";

type Pair = [string, string];

function unplayed(id: string, a: string, b: string): ExistingMatch {
  return { id, playerAId: a, playerBId: b, status: "PENDING", gamesWonA: 0, gamesWonB: 0 };
}
function played(id: string, a: string, b: string): ExistingMatch {
  return { id, playerAId: a, playerBId: b, status: "CONFIRMED", gamesWonA: 1, gamesWonB: 1 };
}

const key = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

// ---------------------------------------------------------------------------
// Named scenarios with hand-computed expectations
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  leaver: string;
  actives: string[];
  matches: ExistingMatch[];
  target: number;
  replaceAllowed: boolean;
  blocking: string[];
  leaverPlayed: number;
  leaverUnplayed: number;
  cleanRegenerate: boolean;
  noNewShort: { playerId: string; missing: number }[];
  refill: { create: Pair[]; short: { playerId: string; missing: number }[]; whole: boolean };
  repair: { moved: string[]; create: Pair[]; short: { playerId: string; missing: number }[]; whole: boolean };
  repairHelps: boolean;
}

// Players b,c need one game each but already played each other; d,e,f form an
// unplayed triangle and are all at their target of 2. z is the leaver, matched
// to b and c.
const stuckBase = (triangle: (id: string, a: string, b: string) => ExistingMatch): ExistingMatch[] => [
  played("m-bc", "b", "c"),
  unplayed("m-bz", "b", "z"),
  unplayed("m-cz", "c", "z"),
  triangle("m-de", "d", "e"),
  triangle("m-df", "d", "f"),
  triangle("m-ef", "e", "f"),
];

// K3,3 on {a,c,e} x {b,d,z}: everyone has degree 3.
const k33 = (abMatch: ExistingMatch): ExistingMatch[] => [
  abMatch,
  unplayed("m-ad", "a", "d"),
  unplayed("m-az", "a", "z"),
  unplayed("m-bc", "b", "c"),
  unplayed("m-cd", "c", "d"),
  unplayed("m-cz", "c", "z"),
  unplayed("m-be", "b", "e"),
  unplayed("m-de", "d", "e"),
  unplayed("m-ez", "e", "z"),
];

const scenarios: Scenario[] = [
  {
    name: "(a) nothing played: replace allowed, division is redrawn",
    leaver: "z",
    actives: ["a", "b", "c", "z"],
    matches: [unplayed("m-ab", "a", "b"), unplayed("m-bc", "b", "c"), unplayed("m-cz", "c", "z"), unplayed("m-za", "z", "a")],
    target: 2,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 2,
    cleanRegenerate: true,
    noNewShort: [
      { playerId: "a", missing: 1 },
      { playerId: "c", missing: 1 },
    ],
    refill: { create: [], short: [], whole: true },
    repair: { moved: [], create: [], short: [], whole: true },
    repairHelps: false,
  },
  {
    name: "(b) leaver has one confirmed result: replace blocked by that id",
    leaver: "z",
    actives: ["a", "b", "c", "z"],
    matches: [unplayed("m-ab", "a", "b"), unplayed("m-bc", "b", "c"), played("m-cz", "c", "z"), unplayed("m-za", "z", "a")],
    target: 2,
    replaceAllowed: false,
    blocking: ["m-cz"],
    leaverPlayed: 1,
    leaverUnplayed: 1,
    cleanRegenerate: false,
    noNewShort: [{ playerId: "a", missing: 1 }],
    refill: { create: [], short: [{ playerId: "a", missing: 1 }], whole: false },
    repair: { moved: [], create: [], short: [{ playerId: "a", missing: 1 }], whole: false },
    repairHelps: false,
  },
  {
    name: "(c) add-only refill makes everyone whole: re-pair not needed",
    leaver: "z",
    actives: ["a", "b", "c", "z"],
    matches: [played("m-ab", "a", "b"), unplayed("m-bc", "b", "c"), unplayed("m-cz", "c", "z"), unplayed("m-za", "z", "a")],
    target: 2,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 2,
    cleanRegenerate: false,
    noNewShort: [
      { playerId: "a", missing: 1 },
      { playerId: "c", missing: 1 },
    ],
    refill: { create: [["a", "c"]], short: [], whole: true },
    repair: { moved: [], create: [["a", "c"]], short: [], whole: true },
    repairHelps: false,
  },
  {
    name: "(d) stuck pair already played: re-pair moves one unplayed match and makes everyone whole",
    leaver: "z",
    actives: ["b", "c", "d", "e", "f", "z"],
    matches: stuckBase(unplayed),
    target: 2,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 2,
    cleanRegenerate: false,
    noNewShort: [
      { playerId: "b", missing: 1 },
      { playerId: "c", missing: 1 },
    ],
    refill: {
      create: [],
      short: [
        { playerId: "b", missing: 1 },
        { playerId: "c", missing: 1 },
      ],
      whole: false,
    },
    // First optimum in DFS order over pairs sorted by (a,b), include-first:
    // b-d, c-e created; d-e deleted; d-f and e-f kept.
    repair: { moved: ["m-de"], create: [["b", "d"], ["c", "e"]], short: [], whole: true },
    repairHelps: true,
  },
  {
    name: "(e) odd total deficit: one player short by 1 in refill and repair, nobody above cap",
    leaver: "z",
    actives: ["a", "b", "c", "d", "e", "z"],
    matches: k33(played("m-ab", "a", "b")),
    target: 3,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 3,
    cleanRegenerate: false,
    noNewShort: [
      { playerId: "a", missing: 1 },
      { playerId: "c", missing: 1 },
      { playerId: "e", missing: 1 },
    ],
    refill: { create: [["a", "c"]], short: [{ playerId: "e", missing: 1 }], whole: false },
    repair: { moved: [], create: [["a", "c"]], short: [{ playerId: "e", missing: 1 }], whole: false },
    repairHelps: false,
  },
  {
    name: "(f) every other match is played: nothing can be re-paired, repair equals refill",
    leaver: "z",
    actives: ["b", "c", "d", "e", "f", "z"],
    matches: stuckBase(played),
    target: 2,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 2,
    cleanRegenerate: false,
    noNewShort: [
      { playerId: "b", missing: 1 },
      { playerId: "c", missing: 1 },
    ],
    refill: {
      create: [],
      short: [
        { playerId: "b", missing: 1 },
        { playerId: "c", missing: 1 },
      ],
      whole: false,
    },
    repair: {
      moved: [],
      create: [],
      short: [
        { playerId: "b", missing: 1 },
        { playerId: "c", missing: 1 },
      ],
      whole: false,
    },
    repairHelps: false,
  },
  {
    name: "(g1) cleanRegenerate, even: whole division redrawn, nothing listed",
    leaver: "z",
    actives: ["b", "c", "d", "e", "f", "z"],
    matches: stuckBase(unplayed).map((m) => (m.id === "m-bc" ? unplayed("m-bc", "b", "c") : m)),
    target: 2,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 2,
    cleanRegenerate: true,
    noNewShort: [
      { playerId: "b", missing: 1 },
      { playerId: "c", missing: 1 },
    ],
    refill: { create: [], short: [], whole: true },
    repair: { moved: [], create: [], short: [], whole: true },
    repairHelps: false,
  },
  {
    name: "(g2) cleanRegenerate, odd 5x3: redraw cannot make everyone whole",
    leaver: "z",
    actives: ["a", "b", "c", "d", "e", "z"],
    matches: k33(unplayed("m-ab", "a", "b")),
    target: 3,
    replaceAllowed: true,
    blocking: [],
    leaverPlayed: 0,
    leaverUnplayed: 3,
    cleanRegenerate: true,
    noNewShort: [
      { playerId: "a", missing: 1 },
      { playerId: "c", missing: 1 },
      { playerId: "e", missing: 1 },
    ],
    refill: { create: [], short: [], whole: false },
    repair: { moved: [], create: [], short: [], whole: false },
    repairHelps: false,
  },
  {
    name: "(h) a played match against the departed still fills the survivor's slot",
    leaver: "z",
    actives: ["a", "b", "c", "z"],
    matches: [played("m-az", "a", "z"), unplayed("m-bz", "b", "z"), unplayed("m-ab", "a", "b"), unplayed("m-bc", "b", "c")],
    target: 2,
    replaceAllowed: false,
    blocking: ["m-az"],
    leaverPlayed: 1,
    leaverUnplayed: 1,
    cleanRegenerate: false,
    noNewShort: [{ playerId: "c", missing: 1 }],
    refill: { create: [], short: [{ playerId: "c", missing: 1 }], whole: false },
    repair: { moved: [], create: [], short: [{ playerId: "c", missing: 1 }], whole: false },
    repairHelps: false,
  },
];

describe("previewDrop scenarios", () => {
  test.each(scenarios)("$name", (s) => {
    const preview = previewDrop({ leaverId: s.leaver, activeMemberIds: s.actives, matches: s.matches, target: s.target });
    const voided = s.matches
      .filter((m) => (m.playerAId === s.leaver || m.playerBId === s.leaver) && isUnplayedPending(m))
      .map((m) => m.id)
      .sort();

    expect(preview.replace).toEqual({ allowed: s.replaceAllowed, blockingMatchIds: s.blocking });
    expect(preview.leaverPlayed).toBe(s.leaverPlayed);
    expect(preview.leaverUnplayed).toBe(s.leaverUnplayed);
    expect(preview.cleanRegenerate).toBe(s.cleanRegenerate);
    expect(preview.noNew).toEqual({
      voidedIds: voided,
      movedIds: [],
      createPairs: [],
      short: s.noNewShort,
      everyoneWhole: s.noNewShort.length === 0,
    });
    expect(preview.refill).toEqual({
      voidedIds: voided,
      movedIds: [],
      createPairs: s.refill.create,
      short: s.refill.short,
      everyoneWhole: s.refill.whole,
    });
    expect(preview.repair).toEqual({
      voidedIds: voided,
      movedIds: s.repair.moved,
      createPairs: s.repair.create,
      short: s.repair.short,
      everyoneWhole: s.repair.whole,
      exact: true,
    });
    expect(preview.repairHelps).toBe(s.repairHelps);
  });
});

describe("planDivisionRepair details", () => {
  test("stuck case: plan lists the prune, the move and the creates", () => {
    const plan = planDivisionRepair(["b", "c", "d", "e", "f"], stuckBase(unplayed), 2);
    expect(plan).toEqual({
      pruneIds: ["m-bz", "m-cz"],
      moveIds: ["m-de"],
      createPairs: [
        ["b", "d"],
        ["c", "e"],
      ],
      short: [],
      exact: true,
    });
  });

  test("a forbidden pair is never created", () => {
    const plan = planDivisionRepair(["b", "c", "d", "e", "f"], stuckBase(unplayed), 2, [["d", "b"]]);
    const created = plan.createPairs.map(([a, b]) => key(a, b));
    expect(created).not.toContain(key("b", "d"));
    expect(plan.short).toEqual([]);
    expect(plan.moveIds).toHaveLength(1);
  });

  test("a played pair is never re-created even when it would fill both slots", () => {
    const plan = planDivisionRepair(["b", "c", "d", "e", "f"], stuckBase(played), 2);
    expect(plan.createPairs).toEqual([]);
    expect(plan.moveIds).toEqual([]);
  });

  // Regression (review finding 1): d starts above cap (4 > 3). The planner once
  // deleted b-d and then drew a brand-new d-a, leaving d at 4 with a new opponent.
  // Anyone handed a new opponent must now end at or below cap.
  test("a member already above cap is never handed a new opponent", () => {
    const matches = [
      unplayed("m-ac", "a", "c"),
      unplayed("m-bc", "b", "c"),
      unplayed("m-bd", "b", "d"),
      unplayed("m-bf", "b", "f"),
      unplayed("m-ce", "c", "e"),
      unplayed("m-de", "d", "e"),
      unplayed("m-df", "d", "f"),
      unplayed("m-ef", "e", "f"),
      played("m-cd", "c", "d"),
      played("m-cf", "c", "f"),
    ];
    const ids = ["a", "b", "c", "d", "e", "f"];
    const plan = planDivisionRepair(ids, matches, 3);
    const removed = new Set([...plan.pruneIds, ...plan.moveIds]);
    const { deg } = degreesAfter(ids, matches, removed, plan.createPairs);
    for (const [a, b] of plan.createPairs) {
      expect(deg.get(a) ?? 0).toBeLessThanOrEqual(3);
      expect(deg.get(b) ?? 0).toBeLessThanOrEqual(3);
    }
    const ref = bruteForce({ ids, leaver: "none", matches, target: 3, forbidden: [] });
    expect(plan.short.reduce((s, x) => s + x.missing, 0)).toBe(ref.missing);
    expect(plan.moveIds.length).toBe(ref.moves);
  });

  // 11 players at target 6, one dropped, ~40% of the matches played. Many of
  // these leave people short after add-only, so the search really runs. The
  // search is exact for most seeds; where it hits the node budget it still
  // returns the best plan found, which is never worse than add-only.
  test("10 survivors at target 6: never worse than add-only, usually exact, and fast", () => {
    let improved = 0;
    let exactCount = 0;
    let slowest = 0;
    const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
    for (const seed of seeds) {
      const { ids, matches } = seededDivision(seed, 11, 6);
      const remaining = ids.slice(1);
      const t0 = performance.now();
      const plan = planDivisionRepair(remaining, matches, 6);
      slowest = Math.max(slowest, performance.now() - t0);
      const addOnly = addOnlyMissing(remaining, matches, 6);
      const planMissing = plan.short.reduce((s, x) => s + x.missing, 0);
      expect(planMissing).toBeLessThanOrEqual(addOnly);
      if (planMissing < addOnly) improved++;
      if (plan.exact) exactCount++;
    }
    expect(improved).toBeGreaterThan(0);
    expect(exactCount).toBeGreaterThan(seeds.length / 2);
    expect(slowest).toBeLessThan(3000);
  });

  test("a division too big to search exhaustively is never worse than add-only", () => {
    const { ids, matches } = seededDivision(7, 23, 11);
    const remaining = ids.slice(1);
    const plan = planDivisionRepair(remaining, matches, 11);
    const planMissing = plan.short.reduce((s, x) => s + x.missing, 0);
    expect(planMissing).toBeLessThanOrEqual(addOnlyMissing(remaining, matches, 11));
  });
});

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function seededDivision(seed: number, size: number, target: number): { ids: string[]; matches: ExistingMatch[] } {
  const rnd = lcg(seed);
  const ids = Array.from({ length: size }, (_, i) => `p${String(i).padStart(2, "0")}`);
  const pairs: Pair[] = [];
  for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) pairs.push([ids[i] as string, ids[j] as string]);
  const shuffled = pairs.map((p) => ({ p, r: rnd() })).sort((x, y) => x.r - y.r);
  const deg = new Map<string, number>(ids.map((id) => [id, 0]));
  const matches: ExistingMatch[] = [];
  for (const { p } of shuffled) {
    if ((deg.get(p[0]) ?? 0) >= target || (deg.get(p[1]) ?? 0) >= target) continue;
    deg.set(p[0], (deg.get(p[0]) ?? 0) + 1);
    deg.set(p[1], (deg.get(p[1]) ?? 0) + 1);
    const id = `m${matches.length}`;
    matches.push(rnd() < 0.4 ? played(id, p[0], p[1]) : unplayed(id, p[0], p[1]));
  }
  return { ids, matches };
}

function addOnlyMissing(remaining: string[], matches: ExistingMatch[], target: number): number {
  const resync = planDivisionResync(remaining, matches, target);
  const cap = Math.min(target, remaining.length - 1);
  const { deg } = degreesAfter(remaining, matches, new Set(resync.pruneIds), resync.createPairs);
  let missing = 0;
  for (const id of remaining) missing += Math.max(0, cap - (deg.get(id) ?? 0));
  return missing;
}

// ---------------------------------------------------------------------------
// Property tests
// ---------------------------------------------------------------------------

interface Division {
  ids: string[];
  leaver: string;
  matches: ExistingMatch[];
  target: number;
  forbidden: Pair[]; // avoided pairs, in arbitrary order, possibly self-pairs
}

// Random valid simple graph: edges added in a random order while both endpoints
// stay at or below `target`, so no player starts above the target. About a
// third of the edges become played results.
const divisionArb = (minPlayers: number, maxPlayers: number): fc.Arbitrary<Division> =>
  fc
    .record({
      n: fc.integer({ min: minPlayers, max: maxPlayers }),
      target: fc.integer({ min: 2, max: 5 }),
      leaverPick: fc.nat(),
      forbidPicks: fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 4 }),
      edges: fc.array(
        fc.record({ order: fc.integer({ min: 0, max: 10_000 }), take: fc.boolean(), kind: fc.integer({ min: 0, max: 6 }) }),
        { minLength: 45, maxLength: 45 },
      ),
    })
    .map(({ n, target, leaverPick, forbidPicks, edges }) => {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const pairs: Pair[] = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([ids[i] as string, ids[j] as string]);
      const order = pairs
        .map((p, idx) => ({ p, idx, e: edges[idx] as (typeof edges)[number] }))
        .sort((x, y) => x.e.order - y.e.order || x.idx - y.idx);
      const deg = new Map<string, number>(ids.map((id) => [id, 0]));
      const matches: ExistingMatch[] = [];
      for (const { p, idx, e } of order) {
        if (!e.take) continue;
        if ((deg.get(p[0]) ?? 0) >= target || (deg.get(p[1]) ?? 0) >= target) continue;
        deg.set(p[0], (deg.get(p[0]) ?? 0) + 1);
        deg.set(p[1], (deg.get(p[1]) ?? 0) + 1);
        const id = `m${idx}`;
        if (e.kind === 0) matches.push({ id, playerAId: p[0], playerBId: p[1], status: "CONFIRMED", gamesWonA: 2, gamesWonB: 0 });
        else if (e.kind === 1) matches.push({ id, playerAId: p[0], playerBId: p[1], status: "CONFIRMED", gamesWonA: 1, gamesWonB: 1 });
        else if (e.kind === 2) matches.push({ id, playerAId: p[0], playerBId: p[1], status: "FORFEIT", gamesWonA: 0, gamesWonB: 0 });
        else if (e.kind === 3) matches.push({ id, playerAId: p[0], playerBId: p[1], status: "PENDING", gamesWonA: 1, gamesWonB: 0 });
        else matches.push(unplayed(id, p[0], p[1]));
      }
      const forbidden = forbidPicks.map(([x, y]): Pair => [ids[x % n] as string, ids[y % n] as string]);
      return { ids, leaver: ids[leaverPick % n] as string, matches, target, forbidden };
    });

const PROP = { numRuns: 300 };

function missingOf(o: OptionOutcome, parityFix: number): number {
  return o.short.reduce((s, x) => s + x.missing, 0) + parityFix;
}

function degreesAfter(
  remaining: string[],
  matches: ExistingMatch[],
  removed: ReadonlySet<string>,
  created: Pair[],
): { deg: Map<string, number>; dup: boolean } {
  const active = new Set(remaining);
  const deg = new Map<string, number>(remaining.map((id) => [id, 0]));
  const seen = new Set<string>();
  let dup = false;
  const add = (a: string, b: string): void => {
    const k = key(a, b);
    if (seen.has(k)) dup = true;
    seen.add(k);
    if (active.has(a)) deg.set(a, (deg.get(a) ?? 0) + 1);
    if (active.has(b)) deg.set(b, (deg.get(b) ?? 0) + 1);
  };
  for (const m of matches) {
    if (removed.has(m.id)) continue;
    add(m.playerAId, m.playerBId);
  }
  for (const [a, b] of created) add(a, b);
  return { deg, dup };
}

describe("previewDrop properties", () => {
  test("every option respects caps, never duplicates or re-plays a pair, and only removes unplayed matches", () => {
    fc.assert(
      fc.property(divisionArb(4, 9), (d) => {
        const preview = previewDrop({ leaverId: d.leaver, activeMemberIds: d.ids, matches: d.matches, target: d.target, forbidden: d.forbidden });
        const remaining = d.ids.filter((id) => id !== d.leaver);
        const cap = Math.min(d.target, remaining.length - 1);
        const byId = new Map(d.matches.map((m) => [m.id, m]));
        const playedKeys = new Set(d.matches.filter((m) => !isUnplayedPending(m)).map((m) => key(m.playerAId, m.playerBId)));
        const forbiddenKeys = new Set(d.forbidden.filter(([a, b]) => a !== b).map(([a, b]) => key(a, b)));
        const base = degreesAfter(remaining, d.matches, new Set(preview.noNew.voidedIds), []).deg;

        for (const option of [preview.noNew, preview.refill, preview.repair]) {
          for (const id of [...option.voidedIds, ...option.movedIds]) {
            const m = byId.get(id);
            expect(m !== undefined && isUnplayedPending(m)).toBe(true);
          }
          const removed = new Set([...option.voidedIds, ...option.movedIds]);
          const { deg, dup } = degreesAfter(remaining, d.matches, removed, option.createPairs);
          expect(dup).toBe(false);
          for (const [a, b] of option.createPairs) {
            expect(a < b).toBe(true);
            expect(playedKeys.has(key(a, b))).toBe(false);
            expect(forbiddenKeys.has(key(a, b))).toBe(false); // either ordering
            // nobody is handed a new opponent unless they end at or below cap
            expect(deg.get(a) ?? 0).toBeLessThanOrEqual(cap);
            expect(deg.get(b) ?? 0).toBeLessThanOrEqual(cap);
          }
          if (!preview.cleanRegenerate) {
            for (const id of remaining) {
              expect(deg.get(id) ?? 0).toBeLessThanOrEqual(Math.max(cap, base.get(id) ?? 0));
            }
            const shortIds = option.short.map((s) => s.playerId);
            expect(shortIds).toEqual([...shortIds].sort());
            for (const s of option.short) expect(cap - (deg.get(s.playerId) ?? 0)).toBe(s.missing);
            expect(option.everyoneWhole).toBe(option.short.length === 0);
          }
        }
        // every unplayed match of the leaver is voided, nothing else is
        expect(preview.noNew.voidedIds).toEqual(
          d.matches
            .filter((m) => (m.playerAId === d.leaver || m.playerBId === d.leaver) && isUnplayedPending(m))
            .map((m) => m.id)
            .sort(),
        );
        // moved matches are between two remaining players
        for (const id of preview.repair.movedIds) {
          const m = byId.get(id) as ExistingMatch;
          expect(m.playerAId === d.leaver || m.playerBId === d.leaver).toBe(false);
        }
        // no created pair is also moved
        const moved = new Set(preview.repair.movedIds.map((id) => key((byId.get(id) as ExistingMatch).playerAId, (byId.get(id) as ExistingMatch).playerBId)));
        for (const [a, b] of preview.repair.createPairs) expect(moved.has(key(a, b))).toBe(false);
      }),
      PROP,
    );
  });

  test("repair <= refill <= noNew on total missing; repair moves nothing when refill is whole", () => {
    fc.assert(
      fc.property(divisionArb(4, 9), (d) => {
        const preview = previewDrop({ leaverId: d.leaver, activeMemberIds: d.ids, matches: d.matches, target: d.target, forbidden: d.forbidden });
        const m = d.ids.length - 1;
        const cap = Math.min(d.target, m - 1);
        const parity = preview.cleanRegenerate ? (m * cap) % 2 : 0;
        const noNew = missingOf(preview.noNew, 0);
        const refill = missingOf(preview.refill, parity);
        const repair = missingOf(preview.repair, parity);
        expect(repair).toBeLessThanOrEqual(refill);
        expect(refill).toBeLessThanOrEqual(noNew);
        expect(preview.repairHelps).toBe(repair < refill);
        if (preview.refill.everyoneWhole) expect(preview.repair.movedIds).toEqual([]);
        if (preview.cleanRegenerate) {
          expect(preview.refill.createPairs).toEqual([]);
          expect(preview.repairHelps).toBe(false);
        }
      }),
      PROP,
    );
  });

  test("deterministic and independent of input ordering", () => {
    fc.assert(
      fc.property(divisionArb(4, 9), (d) => {
        const input = { leaverId: d.leaver, activeMemberIds: d.ids, matches: d.matches, target: d.target, forbidden: d.forbidden };
        const first = previewDrop(input);
        expect(previewDrop(input)).toEqual(first);
        const shuffled = previewDrop({
          leaverId: d.leaver,
          activeMemberIds: [...d.ids].reverse(),
          matches: [...d.matches].reverse().map((m) => ({ ...m, playerAId: m.playerBId, playerBId: m.playerAId })),
          target: d.target,
          forbidden: [...d.forbidden].reverse().map(([a, b]): Pair => [b, a]),
        });
        expect(shuffled).toEqual(first);
      }),
      PROP,
    );
  });
});

// Brute force reference: enumerate every subset of the pairs the plan may touch.
function bruteForce(d: Division): { missing: number; moves: number } {
  const remaining = d.ids.filter((id) => id !== d.leaver);
  const cap = Math.min(d.target, remaining.length - 1);
  const active = new Set(remaining);
  const playedKeys = new Set<string>();
  const movableKeys = new Set<string>();
  for (const m of d.matches) {
    const k = key(m.playerAId, m.playerBId);
    if (!isUnplayedPending(m)) playedKeys.add(k);
  }
  for (const m of d.matches) {
    const k = key(m.playerAId, m.playerBId);
    if (isUnplayedPending(m) && active.has(m.playerAId) && active.has(m.playerBId) && !playedKeys.has(k)) movableKeys.add(k);
  }
  const forbiddenKeys = new Set(d.forbidden.filter(([a, b]) => a !== b).map(([a, b]) => key(a, b)));
  const fixedDeg = new Map<string, number>(remaining.map((id) => [id, 0]));
  for (const k of playedKeys) {
    const [a, b] = k.split("|") as [string, string];
    if (active.has(a)) fixedDeg.set(a, (fixedDeg.get(a) ?? 0) + 1);
    if (active.has(b)) fixedDeg.set(b, (fixedDeg.get(b) ?? 0) + 1);
  }
  const candidates: Pair[] = [];
  for (let i = 0; i < remaining.length; i++) {
    for (let j = i + 1; j < remaining.length; j++) {
      const a = remaining[i] as string;
      const b = remaining[j] as string;
      const k = key(a, b);
      // An existing unplayed pair may be kept even if avoided; a NEW pair may not be drawn.
      if (!playedKeys.has(k) && (movableKeys.has(k) || !forbiddenKeys.has(k))) candidates.push([a, b]);
    }
  }
  const limit = new Map<string, number>();
  for (const id of remaining) {
    let cur = fixedDeg.get(id) ?? 0;
    for (const k of movableKeys) if (k.split("|").includes(id)) cur++;
    limit.set(id, Math.max(cap, cur));
  }
  let best = { missing: Number.POSITIVE_INFINITY, moves: Number.POSITIVE_INFINITY };
  for (let mask = 0; mask < 1 << candidates.length; mask++) {
    const deg = new Map(fixedDeg);
    const hasCreated = new Set<string>();
    let moves = 0;
    for (let i = 0; i < candidates.length; i++) {
      const [a, b] = candidates[i] as Pair;
      if (mask & (1 << i)) {
        deg.set(a, (deg.get(a) ?? 0) + 1);
        deg.set(b, (deg.get(b) ?? 0) + 1);
        if (!movableKeys.has(key(a, b))) {
          hasCreated.add(a);
          hasCreated.add(b);
        }
      } else if (movableKeys.has(key(a, b))) {
        moves++;
      }
    }
    let ok = true;
    let missing = 0;
    for (const id of remaining) {
      const v = deg.get(id) ?? 0;
      // Keeping existing pairs may sit at the current degree; whoever is handed
      // a NEW opponent must end at or below cap.
      const ceiling = hasCreated.has(id) ? cap : (limit.get(id) ?? 0);
      if (v > ceiling) ok = false;
      missing += Math.max(0, cap - v);
    }
    if (!ok) continue;
    if (missing < best.missing || (missing === best.missing && moves < best.moves)) best = { missing, moves };
  }
  return best;
}

describe("planDivisionRepair properties", () => {
  test("matches a brute-force optimum (missing, then moves) on small divisions", () => {
    fc.assert(
      fc.property(divisionArb(4, 6), (d) => {
        const remaining = d.ids.filter((id) => id !== d.leaver);
        const plan = planDivisionRepair(remaining, d.matches, d.target, d.forbidden);
        const ref = bruteForce(d);
        expect(plan.exact).toBe(true);
        expect(plan.short.reduce((s, x) => s + x.missing, 0)).toBe(ref.missing);
        expect(plan.moveIds.length).toBe(ref.moves);
      }),
      { numRuns: 400 },
    );
  });

  test("never worse than add-only; identical to it when add-only leaves nobody short", () => {
    fc.assert(
      fc.property(divisionArb(4, 9), (d) => {
        const remaining = d.ids.filter((id) => id !== d.leaver);
        const plan = planDivisionRepair(remaining, d.matches, d.target, d.forbidden);
        const resync = planDivisionResync(remaining, d.matches, d.target, d.forbidden);
        const cap = Math.min(d.target, remaining.length - 1);
        const resyncDeg = degreesAfter(
          remaining,
          d.matches,
          new Set(resync.pruneIds),
          resync.createPairs,
        ).deg;
        let resyncMissing = 0;
        for (const id of remaining) resyncMissing += Math.max(0, cap - (resyncDeg.get(id) ?? 0));
        const planMissing = plan.short.reduce((s, x) => s + x.missing, 0);
        expect(planMissing).toBeLessThanOrEqual(resyncMissing);
        expect(plan.pruneIds).toEqual([...resync.pruneIds].sort());
        if (resyncMissing === 0) {
          expect(plan.moveIds).toEqual([]);
          expect(plan.createPairs).toEqual(
            [...resync.createPairs].sort((x, y) => (x[0] === y[0] ? (x[1] < y[1] ? -1 : 1) : x[0] < y[0] ? -1 : 1)),
          );
        }
      }),
      PROP,
    );
  });
});

describe("previewDrop honours avoided pairs", () => {
  // After z leaves, a and b each need one game and a-b is the only free pair.
  const matches = [
    played("m-ac", "a", "c"),
    played("m-bc", "b", "c"),
    unplayed("m-az", "a", "z"),
    unplayed("m-bz", "b", "z"),
  ];
  const base = { leaverId: "z", activeMemberIds: ["a", "b", "c", "z"], matches, target: 2 };

  test("without the list, refill pairs a with b", () => {
    const p = previewDrop(base);
    expect(p.refill.createPairs).toEqual([["a", "b"]]);
    expect(p.refill.everyoneWhole).toBe(true);
  });

  test("an avoided a-b pair is never drawn by refill or repair", () => {
    const p = previewDrop({ ...base, forbidden: [["b", "a"]] });
    expect(p.refill.createPairs).toEqual([]);
    expect(p.repair.createPairs).toEqual([]);
    expect(p.repair.movedIds).toEqual([]);
    expect(p.refill.short).toEqual([
      { playerId: "a", missing: 1 },
      { playerId: "b", missing: 1 },
    ]);
    expect(p.repairHelps).toBe(false);
  });
});
