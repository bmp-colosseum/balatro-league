// Pure core for the season checklist and the admin Home "Do this next" cards.
// One source of truth for which step of the season an organiser is on. Plain
// data in, plain data out: the loader (loaders/season-steps.ts) gathers the
// numbers, this decides. No clock, no Prisma.
//
// Two tracks: "this season" (only when a season is active) and "next season"
// (signups through to starting it). Each track has at most ONE current step.
// A step only reads "done" when the database proves it; anything we cannot
// know (for example whether players were arranged) never claims "done".

import { seasonCountdown } from "./season-countdown-core";

export type StepStatus = "done" | "current" | "todo" | "blocked";

export interface SeasonStep {
  key: string;
  title: string;
  detail: string;
  status: StepStatus;
  href: string;
  actionLabel: string;
  // Extra links shown inside the step (for example Season winners in End).
  extraLinks?: { href: string; label: string }[];
}

export interface Track {
  steps: SeasonStep[];
  // Key of the one current step, or null when there is none.
  currentKey: string | null;
}

export interface ActiveSeasonInput {
  id: string;
  name: string;
  startedAtMs: number;
  scheduledEndAtMs: number | null;
  matchesDone: number;
  matchesTotal: number;
  // Matches still to be played or settled (the same number the End page warns about).
  unfinished: number;
  // Season-check findings of error severity; null when not known.
  auditErrors: number | null;
}

export interface NextRoundInput {
  id: string;
  status: "OPEN" | "CLOSED" | "BUILT";
  signedUp: number;
  closesAtMs: number | null;
  // Signups are closed (status CLOSED, or a built round with a close time).
  signupsClosed: boolean;
}

export interface NextDraftInput {
  // Players placed in the draft season built from the round.
  memberCount: number;
}

export interface SeasonStepsInput {
  nowMs: number;
  active: ActiveSeasonInput | null;
  round: NextRoundInput | null;
  draft: NextDraftInput | null;
}

export interface SeasonStepsResult {
  thisSeason: Track;
  nextSeason: Track;
}

// Days before the planned end at which the organiser should be clearing up.
export const WRAP_UP_DAYS = 3;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// League dates are shown in UTC everywhere on the site (season-window-text.ts,
// the home page, the hall of fame), so this does the same and says so.
function closeDateUtc(ms: number): string {
  const text = new Date(ms).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${text} (UTC)`;
}

function finish(steps: SeasonStep[], currentKey: string | null): Track {
  return {
    steps: steps.map((s) => (s.key === currentKey ? { ...s, status: "current" as const } : s)),
    currentKey,
  };
}

// Which step of this season is current. Order of the rules matters.
export function currentThisSeasonKey(a: ActiveSeasonInput, nowMs: number): string {
  if (a.scheduledEndAtMs === null) return "end-date";
  const countdown = seasonCountdown({
    startMs: a.startedAtMs,
    scheduledEndMs: a.scheduledEndAtMs,
    endedMs: null,
    nowMs,
  });
  const farFromEnd = countdown.kind === "ends" && (countdown.daysLeft ?? 0) > WRAP_UP_DAYS;
  const allPlayed = a.matchesTotal > 0 && a.unfinished === 0;
  if (farFromEnd && !allPlayed) return "play";
  if (a.unfinished > 0) return "clear";
  if ((a.auditErrors ?? 0) > 0) return "check";
  return "end";
}

export function thisSeasonTrack(a: ActiveSeasonInput | null, nowMs: number): Track {
  if (!a) return { steps: [], currentKey: null };
  const countdown = seasonCountdown({
    startMs: a.startedAtMs,
    scheduledEndMs: a.scheduledEndAtMs,
    endedMs: null,
    nowMs,
  });
  const noneLeft = a.matchesTotal > 0 && a.unfinished === 0;

  const steps: SeasonStep[] = [
    {
      key: "end-date",
      title: "Set an end date",
      detail:
        a.scheduledEndAtMs === null
          ? "Players see this date. Pick one so everyone knows the deadline."
          : countdown.label,
      status: a.scheduledEndAtMs !== null ? "done" : "todo",
      href: `/seasons/${a.id}#end-date`,
      actionLabel: a.scheduledEndAtMs === null ? "Set the end date" : "Change the end date",
    },
    {
      key: "play",
      title: "Play matches",
      detail: a.matchesTotal > 0 ? `${a.matchesDone} of ${a.matchesTotal} done` : "No matches yet",
      status: noneLeft ? "done" : "todo",
      href: `/admin/matches?status=unplayed&season=${a.id}`,
      actionLabel: "See matches",
    },
    {
      key: "clear",
      title: "Clear unfinished matches",
      detail:
        a.unfinished > 0
          ? `${plural(a.unfinished, "match is", "matches are")} still unplayed. Play, settle or cancel them.`
          : "Nothing left to clear.",
      status: noneLeft ? "done" : "todo",
      href: `/admin/matches?season=${a.id}`,
      actionLabel: "Clear matches",
    },
    {
      key: "check",
      title: "Check for problems",
      detail:
        a.auditErrors === null
          ? "Looks for scoring and data problems before you end the season."
          : a.auditErrors === 0
            ? "No problems found."
            : `${plural(a.auditErrors, "problem", "problems")} to look at.`,
      status: noneLeft && a.auditErrors === 0 ? "done" : "todo",
      href: `/admin/season-audit?season=${a.id}`,
      actionLabel: "Check the season",
    },
    {
      key: "end",
      title: "End the season",
      detail: "Preview who moves up and down, then end it. Pick the division winners first if you want champion roles.",
      status: "todo",
      href: `/admin/seasons/${a.id}/end`,
      actionLabel: "End the season",
      extraLinks: [{ href: `/admin/seasons/${a.id}/winners`, label: "Season winners" }],
    },
  ];
  return finish(steps, currentThisSeasonKey(a, nowMs));
}

export function currentNextSeasonKey(round: NextRoundInput | null, draft: NextDraftInput | null): string | null {
  if (!round) return "open";
  if (round.status === "OPEN" && !round.signupsClosed) return "close";
  if (!hasDraft(round, draft)) return "build";
  return "arrange";
}

function hasDraft(round: NextRoundInput | null, draft: NextDraftInput | null): boolean {
  return round !== null && draft !== null && draft.memberCount > 0;
}

export function nextSeasonTrack(
  round: NextRoundInput | null,
  draft: NextDraftInput | null,
  seasonRunning: boolean,
): Track {
  const built = hasDraft(round, draft);
  const roundHref = round ? `/admin/signups/${round.id}/preview` : "/admin/signups";

  const closeDetail = round
    ? `${round.signedUp} signed up` +
      (round.signupsClosed
        ? ", closed"
        : round.closesAtMs !== null
          ? `, closes ${closeDateUtc(round.closesAtMs)}`
          : "")
    : "Open signups first.";

  const steps: SeasonStep[] = [
    {
      key: "open",
      title: "Open signups",
      detail: round ? "Signups have been opened." : "Let players sign up for the next season.",
      status: round ? "done" : "todo",
      href: "/admin/seasons",
      actionLabel: "Open signups",
    },
    {
      key: "close",
      title: "Close signups",
      detail: closeDetail,
      status: round && round.signupsClosed ? "done" : "todo",
      href: "/admin/seasons",
      actionLabel: "Close signups",
    },
    {
      key: "build",
      title: "Build divisions",
      detail: built
        ? "Divisions are built."
        : round && round.status === "BUILT"
          ? "The draft has no players. Build it again."
          : "Sort the signed-up players into divisions.",
      status: built ? "done" : "todo",
      href: roundHref,
      actionLabel: "Build divisions",
    },
    {
      key: "arrange",
      title: "Arrange players",
      detail: built
        ? round && !round.signupsClosed
          ? "Move players between divisions if needed. Signups are still open, so close them before you start."
          : "Move players between divisions if needed, then start the season from the same page."
        : "Opens once the divisions are built.",
      status: "todo",
      href: roundHref,
      actionLabel: "Arrange players",
    },
    {
      key: "start",
      title: "Start the season",
      detail: !built
        ? "Build the divisions first."
        : seasonRunning
          ? "Starting it ends the running season without final placements. End the running season first."
          : "Starts the new season and sets up every match.",
      status: built ? "todo" : "blocked",
      href: round ? roundHref : "/admin/seasons",
      actionLabel: "Start the season",
    },
  ];
  return finish(steps, currentNextSeasonKey(round, draft));
}

export function seasonSteps(input: SeasonStepsInput): SeasonStepsResult {
  return {
    thisSeason: thisSeasonTrack(input.active, input.nowMs),
    nextSeason: nextSeasonTrack(input.round, input.draft, input.active !== null),
  };
}

export interface RoundCandidate {
  // True when the season this round led to is running or already ended. A
  // round's own status never says so: after close, build, start the round
  // stays CLOSED while its season is live.
  seasonLiveOrEnded: boolean;
}

// The round that belongs to NEXT season is the newest one, and only while the
// season it led to (if any) is still a draft. A newer round that has gone live
// means there is no next-season round yet; never fall back to an older one.
export function pickNextSeasonRound<T extends RoundCandidate>(roundsNewestFirst: T[]): T | null {
  const newest = roundsNewestFirst[0];
  return newest && !newest.seasonLiveOrEnded ? newest : null;
}

export interface AttentionItem {
  key: string;
  text: string;
  href: string;
  actionLabel: string;
}

// Things waiting on the organiser right now, most urgent first. Empty list
// means "Nothing waiting on you."
export function needsAttention(input: {
  disputedMatches: number;
  unreadDms: number;
  round: NextRoundInput | null;
  draft: NextDraftInput | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (input.disputedMatches > 0) {
    items.push({
      key: "disputes",
      text: `${plural(input.disputedMatches, "disputed match", "disputed matches")}`,
      href: "/admin/matches?status=disputed",
      actionLabel: "Review",
    });
  }
  if (input.unreadDms > 0) {
    items.push({
      key: "dms",
      text: `${plural(input.unreadDms, "unread message", "unread messages")}`,
      href: "/admin/messages",
      actionLabel: "Open messages",
    });
  }
  const { round, draft } = input;
  if (round && round.status === "BUILT" && draft) {
    if (draft.memberCount === 0) {
      items.push({
        key: "empty-draft",
        text: "The next season's divisions have no players.",
        href: `/admin/signups/${round.id}/preview`,
        actionLabel: "Build them again",
      });
    } else if (!round.signupsClosed) {
      items.push({
        key: "signups-open-after-build",
        text: "Signups are still open after the divisions were built. New signups will not be placed until you re-open the arranger.",
        href: "/admin/seasons",
        actionLabel: "Close signups",
      });
    }
  }
  return items;
}

export function currentStep(track: Track): SeasonStep | null {
  return track.steps.find((s) => s.key === track.currentKey) ?? null;
}
