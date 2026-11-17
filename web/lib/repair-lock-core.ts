// Pure: keeps the repair planner away from matches that are being played right
// now. Zero runtime imports.
//
// A guided /start-match session writes its Match row only when it completes, so
// while two players are mid-session their pre-created row still looks like an
// unplayed PENDING 0-0 slot and planDivisionRepair would treat it as movable.
// Moving it would DM both players that the match was swapped out, and the
// session's completion upsert would then re-create the pair over target.
//
// The planner's core (isUnplayedPending in schedule-locked.ts) treats any row
// whose status is not "PENDING" as a fixed, played pair: never in moveIds,
// never pruned, counted toward both players' degree, and its pair is never
// re-created. So a locked row is returned with status IN_SESSION_STATUS. The
// rewritten copy is planner input only; it is never written to the database.

import type { ExistingMatch } from "./schedule";

export const IN_SESSION_STATUS = "IN_SESSION";

// MatchSession states that are over. Every other state is "unfinished".
export const FINISHED_SESSION_STATES = ["COMPLETE", "CANCELLED"] as const;

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function lockInSessionMatches(
  matches: readonly ExistingMatch[],
  memberIds: readonly string[],
  inSessionPairs: ReadonlyArray<readonly [string, string]>,
): ExistingMatch[] {
  const locked = new Set(inSessionPairs.map(([a, b]) => pairKey(a, b)));
  const members = new Set(memberIds);
  return matches.map((m) =>
    m.status === "PENDING" &&
    m.gamesWonA === 0 &&
    m.gamesWonB === 0 &&
    members.has(m.playerAId) &&
    members.has(m.playerBId) &&
    locked.has(pairKey(m.playerAId, m.playerBId))
      ? { ...m, status: IN_SESSION_STATUS }
      : m,
  );
}
