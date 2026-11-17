import "server-only";

// The pairs in one division that have an unfinished guided match session (any
// MatchSession state except COMPLETE / CANCELLED). Their Match row is written
// only at completion, so until then the pre-created slot looks unplayed. Used by
// the drop repair (resyncSeasonSchedules) and by the drop preview page so both
// answer "which matches are being played right now" the same way.
//
// Casual sessions have no division and never match. Pairs are returned
// canonical (a < b), deduplicated.

import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { FINISHED_SESSION_STATES } from "@/lib/repair-lock-core";

export async function loadInSessionPairs(
  divisionId: string,
  client: Pick<PrismaClient, "matchSession"> = prisma,
): Promise<[string, string][]> {
  const sessions = await client.matchSession.findMany({
    where: { divisionId, isCasual: false, state: { notIn: [...FINISHED_SESSION_STATES] } },
    select: { playerAId: true, playerBId: true },
  });
  const seen = new Map<string, [string, string]>();
  for (const s of sessions) {
    const pair: [string, string] = s.playerAId < s.playerBId ? [s.playerAId, s.playerBId] : [s.playerBId, s.playerAId];
    seen.set(pair.join("|"), pair);
  }
  return [...seen.values()];
}
