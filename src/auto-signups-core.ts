// Pure decision core for "auto-open signups" -- cuts the manual step where an
// admin opens next season's signups by hand about a week into the current
// season. Shared by the bot's hourly tick (src/auto-signups.ts) and the web
// Season Tools status line (web/lib/auto-signups.ts); synced into
// web/lib/auto-signups-core.ts by web/scripts/sync-schema.mjs, same pattern
// as schedule.ts / owen-placement.ts / standings-mode.ts.
//
// Deliberately takes only plain values -- no Prisma rows, no Date.now() reads
// inside -- so every branch is a one-line table test with no DB or clock
// faking required.

export const MS_PER_DAY = 86_400_000;

export interface AutoSignupInput {
  // Clock reads happen at the call site; passed in so "due" is deterministic.
  now: Date;
  // LeagueConfig signups_auto_open_days. 0 (or negative) means the feature is
  // off regardless of every other input.
  autoOpenDays: number;
  // The currently-active season's start date -- the anchor the due date is
  // computed from (startedAt + autoOpenDays).
  activeSeasonStartedAt: Date;
  // Does a Season with number = activeSeason.number + 1 already exist? If
  // not, the tick must create it before it can open signups for it.
  nextSeasonExists: boolean;
  // Has ANY SignupRound ever been created for that next season (any status --
  // OPEN, CLOSED, or BUILT)? True means signups for it were already handled
  // (by a human or by a prior tick) -- never create a second round for the
  // same season even after it closes.
  nextSeasonHadRound: boolean;
  // Is there an OPEN SignupRound anywhere right now (for ANY season)? Only one
  // round may be OPEN system-wide (see openSignupsForSeason's stale-round
  // comment), so this alone is enough to know "signups are already open".
  anyOpenRoundExists: boolean;
  // The active season's planned end. When set, the setting means "this many
  // days BEFORE the season ends" (the TO's rhythm: signups open and the
  // one-week-left reminder goes out a week before the end). When unset the
  // due date falls back to startedAt + autoOpenDays.
  activeSeasonScheduledEndAt?: Date | null;
}

// The moment signups open and the "one week left" reminder posts.
export function autoSignupsDueAt(input: Pick<AutoSignupInput, "autoOpenDays" | "activeSeasonStartedAt" | "activeSeasonScheduledEndAt">): Date {
  return input.activeSeasonScheduledEndAt
    ? addDays(input.activeSeasonScheduledEndAt, -input.autoOpenDays)
    : addDays(input.activeSeasonStartedAt, input.autoOpenDays);
}

// Is the "one week left" announcement due for this season? Pure; the shell
// passes the season number the reminder was last posted for.
export function weekLeftReminderDue(input: {
  now: Date;
  autoOpenDays: number;
  activeSeasonNumber: number;
  activeSeasonStartedAt: Date;
  activeSeasonScheduledEndAt: Date | null;
  lastReminderSeasonNumber: number | null;
}): boolean {
  if (!Number.isFinite(input.autoOpenDays) || input.autoOpenDays <= 0) return false;
  if (!input.activeSeasonScheduledEndAt) return false; // no end date, nothing to count down to
  if (input.lastReminderSeasonNumber === input.activeSeasonNumber) return false;
  if (input.now.getTime() >= input.activeSeasonScheduledEndAt.getTime()) return false; // season already over
  return input.now.getTime() >= autoSignupsDueAt(input).getTime();
}

// The posted-reminder record kept in LeagueConfig `week_left_reminder_season`.
// messageId is null while the post is only claimed (crash-safe pre-send claim)
// and for legacy rows, which were just the season number and can't be edited.
export interface WeekLeftRecord {
  season: number;
  endAt: string | null;
  channelId: string | null;
  messageId: string | null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

// Parses the stored value: new JSON object, or the legacy plain season number
// ("7" -> { season: 7 } with no message info). Anything else -> null.
export function parseWeekLeftRecord(raw: string | null | undefined): WeekLeftRecord | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed === "number") {
    return Number.isFinite(parsed) ? { season: parsed, endAt: null, channelId: null, messageId: null } : null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const o = parsed as Record<string, unknown>;
  if (typeof o.season !== "number" || !Number.isFinite(o.season)) return null;
  return { season: o.season, endAt: strOrNull(o.endAt), channelId: strOrNull(o.channelId), messageId: strOrNull(o.messageId) };
}

export function serializeWeekLeftRecord(record: WeekLeftRecord): string {
  return JSON.stringify({ season: record.season, endAt: record.endAt, channelId: record.channelId, messageId: record.messageId });
}

export type WeekLeftReminderAction = { kind: "none" } | { kind: "post" } | { kind: "edit" } | { kind: "delete-and-reset" };

// What the hourly tick should do about the "one week left" announcement.
//  post             -- due and nothing recorded for this season
//  edit             -- posted message exists, end date changed, still due
//  delete-and-reset -- posted message exists, end date cleared or moved so far
//                      out the reminder isn't due yet (it re-posts later)
//  none             -- everything else, incl. legacy rows (no message to touch)
//                      and a season already over (leave the message alone)
export function weekLeftReminderAction(input: {
  now: Date;
  autoOpenDays: number;
  activeSeasonNumber: number;
  activeSeasonStartedAt: Date;
  activeSeasonScheduledEndAt: Date | null;
  record: WeekLeftRecord | null;
}): WeekLeftReminderAction {
  const { record } = input;
  const end = input.activeSeasonScheduledEndAt;
  if (!record || record.season !== input.activeSeasonNumber) {
    return weekLeftReminderDue({
      now: input.now,
      autoOpenDays: input.autoOpenDays,
      activeSeasonNumber: input.activeSeasonNumber,
      activeSeasonStartedAt: input.activeSeasonStartedAt,
      activeSeasonScheduledEndAt: end,
      lastReminderSeasonNumber: null,
    })
      ? { kind: "post" }
      : { kind: "none" };
  }
  if (!record.messageId) return { kind: "none" };
  if (!end) return { kind: "delete-and-reset" };
  if (!Number.isFinite(input.autoOpenDays) || input.autoOpenDays <= 0) return { kind: "none" };
  const nowMs = input.now.getTime();
  if (nowMs >= end.getTime()) return { kind: "none" };
  if (nowMs < autoSignupsDueAt(input).getTime()) return { kind: "delete-and-reset" };
  return record.endAt !== end.toISOString() ? { kind: "edit" } : { kind: "none" };
}

// The announcement text -- one builder for the first post and every edit.
export function weekLeftReminderContent(label: string, endUnixSeconds: number, roleId: string | null): string {
  const role = roleId ? `<@&${roleId}> ` : "";
  return (
    `${role}**One week left in ${label}!** The season ends <t:${endUnixSeconds}:F> (<t:${endUnixSeconds}:R>). ` +
    `Get your remaining matches played before then -- press **Who do I play?** in your division channel to see who is left.`
  );
}

export type AutoSignupDecision =
  // autoOpenDays <= 0 -- feature disabled, nothing else matters.
  | { action: "off" }
  // Not due yet -- dueAt is activeSeasonStartedAt + autoOpenDays days.
  | { action: "wait"; dueAt: Date }
  // Due, but the next season doesn't exist yet -- create it, then open it.
  | { action: "needs-next-season" }
  // Due, next season exists and already has a round -- nothing to do.
  | { action: "already-open" }
  // Due, next season exists, no round yet, nothing else is open -- go.
  | { action: "open-now" };

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

// The single decision the tick (and the status line) make from plain facts.
// Order matters: "off" and "already open" both short-circuit ahead of the due
// check so a late-running tick can never reopen or double-create.
export function decideAutoSignups(input: AutoSignupInput): AutoSignupDecision {
  if (!Number.isFinite(input.autoOpenDays) || input.autoOpenDays <= 0) {
    return { action: "off" };
  }
  if (input.anyOpenRoundExists) {
    return { action: "already-open" };
  }
  if (input.nextSeasonExists && input.nextSeasonHadRound) {
    return { action: "already-open" };
  }
  const dueAt = autoSignupsDueAt(input);
  if (input.now.getTime() < dueAt.getTime()) {
    return { action: "wait", dueAt };
  }
  if (!input.nextSeasonExists) {
    return { action: "needs-next-season" };
  }
  return { action: "open-now" };
}
