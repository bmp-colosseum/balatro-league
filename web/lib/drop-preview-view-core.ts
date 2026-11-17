// Pure view core for the drop-preview admin page (web/app/admin/divisions/
// [id]/drop/[playerId]). Turns the id-based DropPreview from
// ./drop-preview-core into display rows: names instead of ids, one plain
// summary sentence built from the recommended option, and exactly one
// recommended option. Imports only ./schedule (pure) and types from
// ./drop-preview-core -- no prisma, react, server-only, clock or RNG.

import type { DropPreview, OptionOutcome } from "./drop-preview-core";
import { scheduleDegree } from "./schedule";

export type DropOptionKey = "replace" | "refill" | "repair" | "noNew";

export interface DropOptionView {
  key: DropOptionKey;
  title: string;
  available: boolean;
  recommended: boolean;
  lines: string[];
  shortNames: { name: string; missing: number }[];
  everyoneWhole: boolean;
}

// Key order is the display order.
export interface DropPreviewView {
  replace: DropOptionView;
  refill: DropOptionView;
  repair: DropOptionView;
  noNew: DropOptionView;
  summary: string;
  countBestLine: string | null;
}

// Facts the id-based preview does not carry; the loader gathers them.
export interface DropPreviewContext {
  // replaceDivisionPlayer only works in the active season.
  seasonActive: boolean;
  // resyncSeasonSchedules is a no-op unless the season has a locked schedule
  // (flag, or a 0-0 PENDING match left after the leaver's own are voided).
  scheduleLocked: boolean;
  // Remaining pairs whose unplayed match is being played right now; the
  // repair keeps them fixed.
  inSessionCount: number;
}

const UNKNOWN = "a player";
const NOT_ACTIVE_SEASON = "Blocked: replace only works in the active season.";
const NOT_LOCKED = "No schedule is locked for this division yet, so there are no matches to refill.";

// Same arithmetic as dropPlayerFromDivision (web/lib/drop-player.ts), evaluated
// for the roster AFTER this drop: one fewer active, one more dropped. The
// division size (active + dropped) is unchanged by a drop.
export function countBestAfterDrop(args: {
  scoringMode: string;
  opponentsPerPlayer: number | null;
  defaultOpponentsPerPlayer: number;
  activeCount: number;
  droppedCount: number;
}): number | null {
  if (!args.scoringMode.startsWith("best-n")) return null;
  const size = args.activeCount - 1 + (args.droppedCount + 1);
  const scheduled = scheduleDegree(args.opponentsPerPlayer, args.defaultOpponentsPerPlayer, size);
  return Math.max(0, scheduled - (args.droppedCount + 1));
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function nameOf(names: ReadonlyMap<string, string>, id: string): string {
  return names.get(id) ?? UNKNOWN;
}

function vs(a: string, b: string): string {
  return a <= b ? `${a} vs ${b}` : `${b} vs ${a}`;
}

function sortedLines(lines: string[]): string[] {
  return [...lines].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
}

function missingOf(o: OptionOutcome): number {
  const sum = o.short.reduce((s, x) => s + x.missing, 0);
  // A redrawn division with odd degree parity reports no names but is not whole.
  return sum === 0 && !o.everyoneWhole ? 1 : sum;
}

function shortNamesOf(o: OptionOutcome, names: ReadonlyMap<string, string>): { name: string; missing: number }[] {
  return o.short
    .map((s) => ({ name: nameOf(names, s.playerId), missing: s.missing }))
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : x.missing - y.missing));
}

function shortLine(o: OptionOutcome, shortNames: { name: string; missing: number }[]): string[] {
  if (o.everyoneWhole) return ["Everyone keeps a full schedule."];
  if (shortNames.length === 0) return ["One player ends one match short (the redraw cannot make every slate even)."];
  return shortNames.map((s) => `${s.name} ends ${s.missing} ${plural(s.missing, "match", "matches")} short.`);
}

function dropOptionView(
  key: "refill" | "repair" | "noNew",
  title: string,
  available: boolean,
  o: OptionOutcome,
  names: ReadonlyMap<string, string>,
  matchById: ReadonlyMap<string, { playerAId: string; playerBId: string }>,
  leaverName: string,
  cleanRegenerate: boolean,
  inSessionCount: number,
): DropOptionView {
  const shortNames = shortNamesOf(o, names);
  const lines: string[] = [];
  const voided = o.voidedIds.length;
  lines.push(
    voided === 0
      ? `${leaverName} has no unplayed matches to remove.`
      : `${voided} unplayed ${plural(voided, "match", "matches")} of ${leaverName} ${plural(voided, "is", "are")} removed.`,
  );
  if (key === "noNew") {
    lines.push("No new matches are drawn.");
  } else if (cleanRegenerate) {
    lines.push("Nothing has been played yet, so the whole division is redrawn from scratch.");
  } else {
    const moved = o.movedIds.map((id) => {
      const m = matchById.get(id);
      return m ? `${vs(nameOf(names, m.playerAId), nameOf(names, m.playerBId))} is removed` : `a match is removed`;
    });
    const added = o.createPairs.map(([a, b]) => `${vs(nameOf(names, a), nameOf(names, b))} is added`);
    lines.push(...sortedLines(moved), ...sortedLines(added));
    if (moved.length === 0 && added.length === 0) {
      lines.push(o.everyoneWhole ? "No new matches are needed." : "No new match fits.");
    }
    if (inSessionCount > 0) {
      lines.push(
        `${inSessionCount} ${plural(inSessionCount, "match", "matches")} in play right now ${plural(inSessionCount, "is", "are")} left alone.`,
      );
    }
  }
  lines.push(...shortLine(o, shortNames));
  return { key, title, available, recommended: false, lines, shortNames, everyoneWhole: o.everyoneWhole };
}

function pickRecommended(preview: DropPreview, replaceAvailable: boolean, repairAvailable: boolean, locked: boolean): DropOptionKey {
  if (!locked) return "noNew";
  if (replaceAvailable && preview.leaverPlayed === 0) return "replace";
  if (preview.refill.everyoneWhole) return "refill";
  if (repairAvailable && preview.repair.everyoneWhole) return "repair";
  const candidates: { key: DropOptionKey; missing: number }[] = [{ key: "refill", missing: missingOf(preview.refill) }];
  if (repairAvailable) candidates.push({ key: "repair", missing: missingOf(preview.repair) });
  candidates.push({ key: "noNew", missing: missingOf(preview.noNew) });
  let best = candidates[0] as { key: DropOptionKey; missing: number };
  for (const c of candidates) if (c.missing < best.missing) best = c;
  return best.key;
}

// Built from the recommended option so it never contradicts the marked card.
function buildSummary(preview: DropPreview, recommended: DropOptionKey, leaverName: string, locked: boolean): string {
  if (!locked) {
    return `No schedule is locked for this division yet, so dropping ${leaverName} only takes them out of the division.`;
  }
  if (recommended === "replace") return `Everyone keeps a full schedule if a new player replaces ${leaverName}.`;
  if (recommended === "refill" && preview.refill.everyoneWhole) return "Everyone keeps a full schedule with a plain refill.";
  if (recommended === "repair" && preview.repair.everyoneWhole) {
    const n = preview.repair.movedIds.length;
    return `Everyone keeps a full schedule only if ${n} unplayed ${plural(n, "match is", "matches are")} moved.`;
  }
  if (recommended === "noNew" && preview.noNew.everyoneWhole) return "Everyone keeps a full schedule without any new matches.";
  const best = recommended === "repair" ? preview.repair : recommended === "noNew" ? preview.noNew : preview.refill;
  const players = Math.max(1, best.short.length);
  const total = missingOf(best);
  const who = `${players} ${plural(players, "player ends", "players end")}`;
  const how = total === players ? "one match short" : `short by ${total} matches in total`;
  return `No option keeps everyone whole: ${who} ${how}.`;
}

export function buildDropPreviewView(
  preview: DropPreview,
  names: ReadonlyMap<string, string>,
  matches: ReadonlyArray<{ id: string; playerAId: string; playerBId: string }>,
  leaverName: string,
  countBest: number | null,
  ctx: DropPreviewContext,
): DropPreviewView {
  const matchById = new Map(matches.map((m) => [m.id, m] as const));
  const locked = ctx.scheduleLocked;
  const replaceAvailable = ctx.seasonActive && preview.replace.allowed;
  const repairAvailable = locked && preview.repairHelps;
  const recommended = pickRecommended(preview, replaceAvailable, repairAvailable, locked);

  const blocked = preview.replace.blockingMatchIds.length;
  const replace: DropOptionView = {
    key: "replace",
    title: "Replace",
    available: replaceAvailable,
    recommended: false,
    lines: !ctx.seasonActive
      ? [NOT_ACTIVE_SEASON]
      : preview.replace.allowed
        ? [`Allowed: no results are recorded for ${leaverName}, so a new player can take their schedule as it is.`]
        : [`Blocked: ${blocked} ${plural(blocked, "result", "results")} already recorded for ${leaverName}.`],
    shortNames: [],
    everyoneWhole: replaceAvailable,
  };

  const clean = preview.cleanRegenerate;
  const n = ctx.inSessionCount;
  const refill = dropOptionView("refill", "Drop and refill", locked, preview.refill, names, matchById, leaverName, clean, n);
  const repair = dropOptionView("repair", "Drop and re-pair", repairAvailable, preview.repair, names, matchById, leaverName, clean, n);
  const noNew = dropOptionView("noNew", "Drop with no new matches", true, preview.noNew, names, matchById, leaverName, clean, n);
  if (!locked) {
    refill.lines = [NOT_LOCKED];
    repair.lines = [NOT_LOCKED];
  } else if (!repairAvailable) {
    repair.lines = ["Re-pairing would not do better than a plain refill."];
  }

  const view: DropPreviewView = {
    replace,
    refill,
    repair,
    noNew,
    summary: buildSummary(preview, recommended, leaverName, locked),
    countBestLine:
      countBest === null
        ? null
        : `Best-N scoring: after this drop each player's best ${countBest} ${plural(countBest, "result", "results")} count.`,
  };
  view[recommended].recommended = true;
  return view;
}
