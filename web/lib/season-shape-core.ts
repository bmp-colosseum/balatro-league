// Pure core for "how many divisions does each tier get". No prisma, no server-only
// imports, so the preview card (client) and the build service (server) share it.
//
// A "slot" is one division position on the ladder, top to bottom. The placement
// projection is built against a list of slots, so index i of the projection IS
// slot i. Whoever indexes a real draft must pass that draft's OWN slots
// (slotsFromDivisions), never the default ladder: two ladders of different
// lengths matched by list position is the bug class this file removes.

import type { TierConfig } from "./season-plan";
import { formatDivisionName } from "./format-season";

export interface LadderSlot {
  tierName: string;
  tierPosition: number;
  groupNumber: number;
  name: string;
}

export interface ShapeInputs {
  rare: number;
  uncommon: number;
  common: number;
}

export const MIN_DIVISIONS_PER_TIER = 1;
export const MAX_DIVISIONS_PER_TIER = 8;

const clampCount = (n: number): number =>
  Math.max(MIN_DIVISIONS_PER_TIER, Math.min(MAX_DIVISIONS_PER_TIER, Math.floor(n)));

// Legendary is always one division; the other three tiers come from the inputs.
export function shapeFromInputs(inputs: ShapeInputs): TierConfig[] {
  return [
    { name: "Legendary", divisionCount: 1 },
    { name: "Rare", divisionCount: clampCount(inputs.rare) },
    { name: "Uncommon", divisionCount: clampCount(inputs.uncommon) },
    { name: "Common", divisionCount: clampCount(inputs.common) },
  ];
}

export function slotsFromShape(tiers: TierConfig[]): LadderSlot[] {
  const slots: LadderSlot[] = [];
  tiers.forEach((t, tierIndex) => {
    for (let g = 1; g <= t.divisionCount; g++) {
      slots.push({
        tierName: t.name,
        tierPosition: tierIndex + 1,
        groupNumber: g,
        name: formatDivisionName(t.name, g, t.divisionCount),
      });
    }
  });
  return slots;
}

// Slots of a draft that already exists, in the order given (the caller loads
// divisions by tier position then group number). Keeps the real names, so a
// hand-added "Uncommon 4" is a slot of its own.
export function slotsFromDivisions(
  divisions: ReadonlyArray<{ tierName: string; tierPosition: number; groupNumber: number; name: string }>,
): LadderSlot[] {
  return divisions.map((d) => ({
    tierName: d.tierName,
    tierPosition: d.tierPosition,
    groupNumber: d.groupNumber,
    name: d.name,
  }));
}

// Slots for a placement result that only knows tier and name: group numbers are
// counted per tier in list order, exactly as the build creates the divisions.
export function slotsFromPlacement(
  divisions: ReadonlyArray<{ tierName: string; tierPosition: number; name: string }>,
): LadderSlot[] {
  const counter = new Map<string, number>();
  return divisions.map((d) => {
    const g = (counter.get(d.tierName) ?? 0) + 1;
    counter.set(d.tierName, g);
    return { tierName: d.tierName, tierPosition: d.tierPosition, groupNumber: g, name: d.name };
  });
}

type RawParam = string | string[] | null | undefined;

// Reads the three URL / form values. Anything missing or not a whole number
// returns null, which means "use the default ladder".
export function parseShapeParams(raw: {
  rare?: RawParam;
  uncommon?: RawParam;
  common?: RawParam;
}): TierConfig[] | null {
  const one = (v: RawParam): number | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    if (!/^\d+$/.test(t)) return null;
    const n = Number.parseInt(t, 10);
    return Number.isSafeInteger(n) ? clampCount(n) : null;
  };
  const rare = one(raw.rare);
  const uncommon = one(raw.uncommon);
  const common = one(raw.common);
  if (rare == null || uncommon == null || common == null) return null;
  return shapeFromInputs({ rare, uncommon, common });
}

// Ordered tier counts of a list of divisions (by tier position, then first seen).
export function tierCounts(divisions: ReadonlyArray<{ tierName: string; tierPosition: number }>): TierConfig[] {
  const byName = new Map<string, { position: number; count: number }>();
  for (const d of divisions) {
    const e = byName.get(d.tierName);
    if (e) e.count++;
    else byName.set(d.tierName, { position: d.tierPosition, count: 1 });
  }
  return [...byName.entries()]
    .sort((a, b) => a[1].position - b[1].position)
    .map(([name, e]) => ({ name, divisionCount: e.count }));
}

// The three editable numbers of a "standard" ladder: exactly Legendary (one
// division), Rare, Uncommon, Common, in that order. Anything else is null, so
// the shape card is never offered on a custom ladder it could destroy.
export function standardShapeInputs(tiers: ReadonlyArray<TierConfig>): ShapeInputs | null {
  const [legendary, rare, uncommon, common] = tiers;
  if (tiers.length !== 4 || !legendary || !rare || !uncommon || !common) return null;
  if (legendary.name !== "Legendary" || legendary.divisionCount !== 1) return null;
  if (rare.name !== "Rare" || uncommon.name !== "Uncommon" || common.name !== "Common") return null;
  return { rare: rare.divisionCount, uncommon: uncommon.divisionCount, common: common.divisionCount };
}

// Query string for a shape link ("Same as last season", shareable preview).
export function shapeQuery(inputs: ShapeInputs): string {
  const s = shapeFromInputs(inputs);
  return `rare=${s[1]!.divisionCount}&uncommon=${s[2]!.divisionCount}&common=${s[3]!.divisionCount}`;
}

// Index of the slot a division of last season maps onto: the same tier and group;
// else the highest group of that tier not above it (a gap, or a shorter tier);
// else the tier's first slot; a tier that is not on the ladder goes to the last
// slot. Callers guarantee a non-empty list.
export function slotForDivision(slots: ReadonlyArray<LadderSlot>, tierName: string, groupNumber: number): number {
  let best = -1; // highest group not above groupNumber
  let first = -1; // first slot of the tier
  slots.forEach((s, i) => {
    if (s.tierName !== tierName) return;
    if (first === -1) first = i;
    const bestGroup = best === -1 ? -1 : (slots[best]?.groupNumber ?? -1);
    if (s.groupNumber <= groupNumber && s.groupNumber > bestGroup) best = i;
  });
  if (best !== -1) return best;
  if (first !== -1) return first;
  return slots.length - 1;
}

export interface ShapeSummary {
  divisions: number;
  restDivisions: number;
  average: number; // players per division outside Legendary, one decimal
  smallest: number;
  largest: number;
}

// Expected sizes, mirroring the placement: Legendary holds topFixedSize players
// (0 = no cap) and everyone else is split across the other divisions.
export function shapeSummary(shape: ReadonlyArray<TierConfig>, playerCount: number, topFixedSize: number): ShapeSummary {
  const divisions = shape.reduce((s, t) => s + t.divisionCount, 0);
  const restDivisions = Math.max(1, divisions - 1);
  const reserved = topFixedSize > 0 ? Math.min(topFixedSize, playerCount) : 0;
  const rest = Math.max(0, playerCount - reserved);
  const exact = rest / restDivisions;
  return {
    divisions,
    restDivisions,
    average: Math.round(exact * 10) / 10,
    smallest: Math.floor(exact),
    largest: Math.ceil(exact),
  };
}

export interface DivisionSize {
  name: string;
  size: number;
}

// Real sizes: placed players plus the people kept from a hand-built draft.
export function divisionSizes(placedCounts: ReadonlyArray<number>, carriedSlotIndexes: ReadonlyArray<number>): number[] {
  const sizes = [...placedCounts];
  for (const i of carriedSlotIndexes) if (i >= 0 && i < sizes.length) sizes[i] = (sizes[i] ?? 0) + 1;
  return sizes;
}

// Smallest and largest division, Legendary (the first row) left out.
export function sizeExtremes(rows: ReadonlyArray<DivisionSize>): { smallest: DivisionSize; largest: DivisionSize } | null {
  const rest = rows.slice(1);
  const first = rest[0];
  if (!first) return null;
  let smallest = first;
  let largest = first;
  for (const r of rest) {
    if (r.size < smallest.size) smallest = r;
    if (r.size > largest.size) largest = r;
  }
  return { smallest, largest };
}

// A season may be laid out again only while it is a real draft: not live, not
// ended, schedule not locked, and not one single match of any status. A season
// that was reopened after ending has endedAt cleared but still has its matches.
export function canRelay(season: {
  isActive: boolean;
  endedAt: Date | null;
  scheduleLocked: boolean;
  matchCount: number;
}): boolean {
  return !season.isActive && season.endedAt == null && !season.scheduleLocked && season.matchCount === 0;
}

// True when what is typed in the three inputs is exactly the previewed shape.
// Anything unparseable counts as different.
export function inputsMatchPreview(
  typed: { rare: string; uncommon: string; common: string },
  previewed: ShapeInputs,
): boolean {
  const shape = parseShapeParams(typed);
  const parsed = shape ? standardShapeInputs(shape) : null;
  return parsed != null && parsed.rare === clampCount(previewed.rare) && parsed.uncommon === clampCount(previewed.uncommon) && parsed.common === clampCount(previewed.common);
}

export type BuildGuard = "ok" | "ALREADY_BUILT" | "HAS_MEMBERS";

// Decides whether a build may wipe the target season. A plain build ("create")
// never replaces a draft that already has people; only an explicit re-lay does.
export function buildGuard(input: { canRelay: boolean; memberCount: number; replace: boolean }): BuildGuard {
  if (!input.canRelay) return "ALREADY_BUILT";
  if (input.memberCount > 0 && !input.replace) return "HAS_MEMBERS";
  return "ok";
}

// Where a late signup lands in a draft. projectedIndex is the index in the
// projection, which was built from the draft's own slots (slotsFromDivisions),
// so it is already an index into this list. Out of range clamps; none = bottom.
export function divisionIdForLateSignup(
  draftDivisions: ReadonlyArray<{ id: string }>,
  projectedIndex: number | undefined,
): string | undefined {
  if (draftDivisions.length === 0) return undefined;
  const last = draftDivisions.length - 1;
  const idx = Math.max(0, Math.min(projectedIndex ?? last, last));
  return draftDivisions[idx]?.id;
}

export interface DraftMemberRef {
  discordId: string;
  displayName: string;
  banned: boolean;
  tierName: string;
  groupNumber: number;
}

export interface CarriedMember {
  discordId: string;
  displayName: string;
  slotIndex: number;
  divisionName: string;
}

// People in the old draft who have no signup row in this round (added by hand)
// keep a seat in the new layout, in the slot their current tier and group map
// to. Banned players and anyone with a signup row (withdrawn included) are not
// carried: signed-up players are placed from last season's results instead.
export function carryOverMembers(input: {
  oldMembers: ReadonlyArray<DraftMemberRef>;
  signupDiscordIds: Iterable<string>;
  slots: ReadonlyArray<LadderSlot>;
}): CarriedMember[] {
  const { oldMembers, slots } = input;
  if (slots.length === 0) return [];
  const signed = new Set(input.signupDiscordIds);
  const out: CarriedMember[] = [];
  const seen = new Set<string>();
  for (const m of oldMembers) {
    if (m.banned || signed.has(m.discordId) || seen.has(m.discordId)) continue;
    seen.add(m.discordId);
    const slotIndex = slotForDivision(slots, m.tierName, m.groupNumber);
    out.push({ discordId: m.discordId, displayName: m.displayName, slotIndex, divisionName: slots[slotIndex]?.name ?? "" });
  }
  return out;
}
