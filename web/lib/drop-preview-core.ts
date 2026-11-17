// Pure core for the "what happens if I drop this player" preview. Imports only
// ./schedule and ./schedule-locked -- no prisma, react, server-only, clock or
// RNG -- so every decision here is unit-tested without infrastructure doubles.
//
// Two exports:
//   - planDivisionRepair: an EXACT re-pair planner. Unlike planDivisionResync
//     (which only ADDS edges), it may also delete UNPLAYED PENDING 0-0 matches
//     between two remaining players and re-pair their slots elsewhere, so a
//     player who is stuck short (e.g. their only possible partner is someone
//     they already played) can still reach their target.
//   - previewDrop: for one leaver, what each drop option would do (replace,
//     no new matches, add-only refill, re-pair).
//
// Model used by the planner. For active members V and cap = min(target, |V|-1):
//   - A "fixed" pair is any kept match that has a result or a non-PENDING
//     status (also a played match against someone who left). It is never
//     removed, never re-created, and fills one slot of each active endpoint.
//   - A "movable" pair is an active-active pair whose kept matches are ALL
//     unplayed PENDING 0-0. The plan may keep it or delete it (moveIds).
//   - Any other active-active pair that is not forbidden is "creatable".
//   - The final graph picks a subset E of movable + creatable pairs. A member
//     who is handed a NEW opponent (a created pair) must end at or below cap.
//     A member with no created pair may keep existing unplayed pairs up to
//     their current degree, which can exceed cap (a played match against the
//     leaver can leave a survivor over cap); we never add to that.
//   - Objective, lexicographic: (1) minimise total missing = sum of
//     max(0, cap - finalDegree); (2) minimise the number of deleted matches
//     (moveIds.length); (3) tie-break: the first optimum found by a
//     depth-first search over candidate pairs sorted by (a, b), trying
//     "include the pair" before "exclude it". That is input-order independent.
// The add-only plan is the incumbent: the search only accepts a strictly
// better (missing, moves) result, and when none exists the add-only plan itself
// is returned, so the re-pair never contradicts what the refill option shows.

import { isUnplayedPending } from "./schedule-locked";
import { needsCleanRegenerate, planDivisionResync, type ExistingMatch } from "./schedule";

export interface RepairPlan {
  pruneIds: string[]; // unplayed rows involving a non-member (same as planDivisionResync)
  moveIds: string[]; // unplayed PENDING 0-0 rows between two members deleted to be re-paired
  createPairs: [string, string][]; // canonical (a<b) new pairs, sorted
  short: { playerId: string; missing: number }[]; // members still below cap, sorted by id
  // false when the node budget was hit; the plan is then the add-only fallback.
  exact: boolean;
}

export interface OptionOutcome {
  voidedIds: string[]; // the leaver's unplayed matches that get removed
  movedIds: string[]; // unplayed matches between remaining players that get deleted ([] for noNew / refill)
  createPairs: [string, string][];
  short: { playerId: string; missing: number }[];
  everyoneWhole: boolean;
}

export interface DropPreviewInput {
  leaverId: string;
  activeMemberIds: string[]; // INCLUDING the leaver
  matches: ExistingMatch[]; // all LEAGUE_BO2 matches of the division
  target: number; // already-resolved opponents-per-player degree
  // Avoided pairs the real resync never draws; the preview must skip them too.
  forbidden?: ReadonlyArray<readonly [string, string]>;
}

export interface DropPreview {
  replace: { allowed: boolean; blockingMatchIds: string[] };
  leaverPlayed: number;
  leaverUnplayed: number;
  cleanRegenerate: boolean;
  noNew: OptionOutcome;
  refill: OptionOutcome;
  repair: OptionOutcome & { exact: boolean };
  repairHelps: boolean;
}

// Hard cap on search nodes so a pathological division can never hang a request.
// Measured on 300 random divisions per row (40% of matches played, one player
// dropped): up to 8 survivors at target 4 or 6 always finish exactly in about
// 1 ms. At 10 survivors and target 6 the budget is hit in roughly 0-45% of
// cases (more when little is played), worst run about 0.3 s. When it is hit the
// best plan found so far is returned with exact: false (never worse than
// add-only; possibly not the minimum), so a UI should treat exact: false as
// "best found", not "proven optimal".
export const REPAIR_NODE_BUDGET = 5_000_000;

type Pair = [string, string];
type Short = { playerId: string; missing: number };

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function comparePairs(x: Pair, y: Pair): number {
  if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
  if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  return 0;
}

function sortedPairs(pairs: Pair[]): Pair[] {
  return pairs.map((p): Pair => (p[0] < p[1] ? [p[0], p[1]] : [p[1], p[0]])).sort(comparePairs);
}

function uniqueSorted(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort();
}

function shortFromDegrees(members: string[], cap: number, deg: Map<string, number>): Short[] {
  const out: Short[] = [];
  for (const id of members) {
    const missing = cap - (deg.get(id) ?? 0);
    if (missing > 0) out.push({ playerId: id, missing });
  }
  return out;
}

function totalMissing(short: Short[]): number {
  return short.reduce((sum, s) => sum + s.missing, 0);
}

interface KeptGraph {
  fixedKeys: Set<string>;
  movable: Map<string, string[]>; // pairKey -> ids of its unplayed matches
  fixedDeg: Map<string, number>;
  curDeg: Map<string, number>; // fixed + movable (everything currently kept)
}

// Shared by the planner and the short-list helper. Mirrors planDivisionResync:
// unplayed rows touching a non-member are pruned; a kept pair counts once.
function keptGraph(members: string[], matches: ExistingMatch[]): KeptGraph {
  const active = new Set(members);
  const playedKeys = new Set<string>();
  const unplayed = new Map<string, string[]>();
  for (const m of matches) {
    const unplayedRow = isUnplayedPending(m);
    if (unplayedRow && (!active.has(m.playerAId) || !active.has(m.playerBId))) continue; // pruned
    const k = pairKey(m.playerAId, m.playerBId);
    if (unplayedRow) {
      const ids = unplayed.get(k);
      if (ids) ids.push(m.id);
      else unplayed.set(k, [m.id]);
    } else {
      playedKeys.add(k);
    }
  }
  const fixedKeys = new Set(playedKeys);
  const movable = new Map<string, string[]>();
  for (const [k, ids] of unplayed) {
    if (!playedKeys.has(k)) movable.set(k, ids.sort());
  }
  const fixedDeg = new Map<string, number>();
  const curDeg = new Map<string, number>();
  for (const id of members) {
    fixedDeg.set(id, 0);
    curDeg.set(id, 0);
  }
  const bump = (map: Map<string, number>, k: string): void => {
    const [a, b] = k.split("|") as [string, string];
    if (map.has(a)) map.set(a, (map.get(a) ?? 0) + 1);
    if (map.has(b)) map.set(b, (map.get(b) ?? 0) + 1);
  };
  for (const k of fixedKeys) {
    bump(fixedDeg, k);
    bump(curDeg, k);
  }
  for (const k of movable.keys()) bump(curDeg, k);
  return { fixedKeys, movable, fixedDeg, curDeg };
}

// Members still below cap after keeping every non-pruned match and adding
// `created`. Used for the noNew / refill outcomes.
function shortAfter(members: string[], matches: ExistingMatch[], target: number, created: Pair[]): Short[] {
  const sorted = uniqueSorted(members);
  const cap = Math.max(0, Math.min(target, sorted.length - 1));
  const { curDeg } = keptGraph(sorted, matches);
  const deg = new Map(curDeg);
  for (const [a, b] of created) {
    deg.set(a, (deg.get(a) ?? 0) + 1);
    deg.set(b, (deg.get(b) ?? 0) + 1);
  }
  return shortFromDegrees(sorted, cap, deg);
}

interface CandidateEdge {
  a: number; // index into members
  b: number;
  movable: boolean;
  cost: number; // matches deleted if a movable edge is excluded
}

export function planDivisionRepair(
  activeMemberIds: string[],
  matches: ExistingMatch[],
  target: number,
  forbidden?: ReadonlyArray<readonly [string, string]>,
): RepairPlan {
  const members = uniqueSorted(activeMemberIds);
  const n = members.length;
  const cap = Math.max(0, Math.min(target, n - 1));
  const baseline = planDivisionResync(members, matches, target, forbidden);
  const pruneIds = [...baseline.pruneIds].sort();
  const baselineCreates = sortedPairs(baseline.createPairs);
  const graph = keptGraph(members, matches);

  const baselineDeg = new Map(graph.curDeg);
  for (const [a, b] of baselineCreates) {
    baselineDeg.set(a, (baselineDeg.get(a) ?? 0) + 1);
    baselineDeg.set(b, (baselineDeg.get(b) ?? 0) + 1);
  }
  const baselineShort = shortFromDegrees(members, cap, baselineDeg);
  const fallback = (exact: boolean): RepairPlan => ({
    pruneIds,
    moveIds: [],
    createPairs: baselineCreates,
    short: baselineShort,
    exact,
  });
  if (baselineShort.length === 0) return fallback(true);

  const forbiddenKeys = new Set<string>();
  for (const [a, b] of forbidden ?? []) {
    if (a !== b) forbiddenKeys.add(pairKey(a, b));
  }

  // Candidate pairs, sorted by (a, b) because members are sorted.
  const edges: CandidateEdge[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = members[i] as string;
      const b = members[j] as string;
      const k = pairKey(a, b);
      if (graph.fixedKeys.has(k)) continue;
      const mv = graph.movable.get(k);
      if (mv) edges.push({ a: i, b: j, movable: true, cost: mv.length });
      else if (!forbiddenKeys.has(k)) edges.push({ a: i, b: j, movable: false, cost: 0 });
    }
  }

  const deg: number[] = members.map((id) => graph.fixedDeg.get(id) ?? 0);
  const lim: number[] = members.map((id) => Math.max(cap, graph.curDeg.get(id) ?? 0));
  const total = edges.length;
  // remInc[i][v] = candidate edges with index >= i incident to member v.
  const remInc: number[][] = [];
  for (let i = 0; i <= total; i++) remInc.push(new Array<number>(n).fill(0));
  for (let i = total - 1; i >= 0; i--) {
    const row = remInc[i] as number[];
    const next = remInc[i + 1] as number[];
    for (let v = 0; v < n; v++) row[v] = next[v] as number;
    const e = edges[i] as CandidateEdge;
    row[e.a] = (row[e.a] as number) + 1;
    row[e.b] = (row[e.b] as number) + 1;
  }

  const baselineF = n * cap - totalMissing(baselineShort);
  let bestF = baselineF;
  let bestMoves = 0;
  const found: { chosen: boolean[] | null } = { chosen: null };
  const chosen: boolean[] = new Array<boolean>(total).fill(false);
  const createdAt: number[] = new Array<number>(n).fill(0); // created pairs per member in the current branch
  let nodes = 0;
  let aborted = false;

  const startF = deg.reduce((sum, d) => sum + Math.min(cap, d), 0);

  const rec = (i: number, f: number, moves: number): void => {
    if (aborted) return;
    nodes++;
    if (nodes > REPAIR_NODE_BUDGET) {
      aborted = true;
      return;
    }
    const inc = remInc[i] as number[];
    let ub = f;
    for (let v = 0; v < n; v++) ub += Math.min(Math.max(0, cap - (deg[v] as number)), inc[v] as number);
    if (ub < bestF || (ub === bestF && moves >= bestMoves)) return;
    if (i === total) {
      // Pruning above guarantees this strictly beats the incumbent.
      bestF = f;
      bestMoves = moves;
      found.chosen = [...chosen];
      return;
    }
    const e = edges[i] as CandidateEdge;
    const da = deg[e.a] as number;
    const db = deg[e.b] as number;
    // A member who is handed a NEW opponent must end at or below cap (like
    // planDivisionResync: "nobody plays an extra game"), so once a member has a
    // created pair every further pair at them needs deg < cap. A member with no
    // created pair may keep existing unplayed pairs up to their current degree
    // (lim), which can be above cap after a played match against the leaver.
    const limA = e.movable && (createdAt[e.a] as number) === 0 ? (lim[e.a] as number) : cap;
    const limB = e.movable && (createdAt[e.b] as number) === 0 ? (lim[e.b] as number) : cap;
    if (da < limA && db < limB) {
      const gain = (da < cap ? 1 : 0) + (db < cap ? 1 : 0);
      deg[e.a] = da + 1;
      deg[e.b] = db + 1;
      if (!e.movable) {
        createdAt[e.a] = (createdAt[e.a] as number) + 1;
        createdAt[e.b] = (createdAt[e.b] as number) + 1;
      }
      chosen[i] = true;
      rec(i + 1, f + gain, moves);
      chosen[i] = false;
      if (!e.movable) {
        createdAt[e.a] = (createdAt[e.a] as number) - 1;
        createdAt[e.b] = (createdAt[e.b] as number) - 1;
      }
      deg[e.a] = da;
      deg[e.b] = db;
    }
    rec(i + 1, f, moves + e.cost);
  };
  rec(0, startF, 0);

  // Budget hit: keep the best plan found so far (always strictly better than
  // add-only, because only improvements are recorded) and flag it not exhaustive;
  // with nothing found the add-only plan is returned.
  const best = found.chosen;
  if (best === null) return fallback(!aborted); // exact: add-only is already optimal

  const finalDeg = new Map(graph.fixedDeg);
  const moveIds: string[] = [];
  const created: Pair[] = [];
  for (let i = 0; i < total; i++) {
    const e = edges[i] as CandidateEdge;
    const a = members[e.a] as string;
    const b = members[e.b] as string;
    if (best[i]) {
      finalDeg.set(a, (finalDeg.get(a) ?? 0) + 1);
      finalDeg.set(b, (finalDeg.get(b) ?? 0) + 1);
      if (!e.movable) created.push([a, b]);
    } else if (e.movable) {
      moveIds.push(...(graph.movable.get(pairKey(a, b)) ?? []));
    }
  }
  return {
    pruneIds,
    moveIds: moveIds.sort(),
    createPairs: sortedPairs(created),
    short: shortFromDegrees(members, cap, finalDeg),
    exact: !aborted,
  };
}

export function previewDrop(input: DropPreviewInput): DropPreview {
  const { leaverId, matches, target, forbidden } = input;
  const remaining = uniqueSorted(input.activeMemberIds.filter((id) => id !== leaverId));

  const leaverMatches = matches.filter((m) => m.playerAId === leaverId || m.playerBId === leaverId);
  const blockingMatchIds = leaverMatches
    .filter((m) => !isUnplayedPending(m))
    .map((m) => m.id)
    .sort();
  const voidedIds = leaverMatches
    .filter((m) => isUnplayedPending(m))
    .map((m) => m.id)
    .sort();

  const noNew: OptionOutcome = (() => {
    const short = shortAfter(remaining, matches, target, []);
    return { voidedIds, movedIds: [], createPairs: [], short, everyoneWhole: short.length === 0 };
  })();

  const leaverUnplayed = new Set(voidedIds);
  const cleanRegenerate = needsCleanRegenerate(
    remaining,
    matches.filter((m) => !leaverUnplayed.has(m.id)),
    target,
  );

  let refill: OptionOutcome;
  let repair: OptionOutcome & { exact: boolean };
  let refillMissing: number;
  let repairMissing: number;

  if (cleanRegenerate) {
    // Nothing has been played: the real refill redraws the WHOLE division from
    // scratch, so there is no per-pair list to show (createPairs stays [] and
    // the UI reads cleanRegenerate = "whole division is redrawn"). A regular
    // graph of degree cap on m players exists iff m * cap is even; otherwise
    // exactly one player ends one short, but which one is not decided here, so
    // `short` stays [] and everyoneWhole is false. Re-pairing is moot (the
    // redraw is already the optimum), so repair mirrors refill.
    const m = remaining.length;
    const cap = Math.max(0, Math.min(target, m - 1));
    const parity = (m * cap) % 2;
    refill = { voidedIds, movedIds: [], createPairs: [], short: [], everyoneWhole: parity === 0 };
    repair = { ...refill, exact: true };
    refillMissing = parity;
    repairMissing = parity;
  } else {
    const plan = planDivisionResync(remaining, matches, target, forbidden);
    const createPairs = sortedPairs(plan.createPairs);
    const short = shortAfter(remaining, matches, target, createPairs);
    refill = { voidedIds, movedIds: [], createPairs, short, everyoneWhole: short.length === 0 };
    refillMissing = totalMissing(short);

    const rp = planDivisionRepair(remaining, matches, target, forbidden);
    repair = {
      voidedIds,
      movedIds: rp.moveIds,
      createPairs: rp.createPairs,
      short: rp.short,
      everyoneWhole: rp.short.length === 0,
      exact: rp.exact,
    };
    repairMissing = totalMissing(rp.short);
  }

  return {
    replace: { allowed: blockingMatchIds.length === 0, blockingMatchIds },
    leaverPlayed: blockingMatchIds.length,
    leaverUnplayed: voidedIds.length,
    cleanRegenerate,
    noNew,
    refill,
    repair,
    repairHelps: repairMissing < refillMissing,
  };
}
