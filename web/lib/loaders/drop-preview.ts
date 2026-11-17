import "server-only";

// Data for /admin/divisions/[id]/drop/[playerId]: what each way of dropping one
// player would do, computed BEFORE anything is written. Gathers rows, resolves
// the target exactly like resyncSeasonSchedules (web/lib/schedule-sync.ts) for
// the roster WITHOUT the leaver, then hands plain values to the pure cores.
// No writes, no decisions here.

import { prisma } from "@/lib/prisma";
import { scheduleDegree, type ExistingMatch } from "@/lib/schedule";
import { getPlacementRules } from "@/lib/placement-rules";
import { loadAvoidedPairIdPairs } from "@/lib/loaders/avoided-pairs";
import { isScheduleLocked } from "@/lib/schedule-locked";
import { IN_SESSION_STATUS, lockInSessionMatches } from "@/lib/repair-lock-core";
import { loadInSessionPairs } from "@/lib/loaders/in-session-pairs";
import { previewDrop } from "@/lib/drop-preview-core";
import { buildDropPreviewView, countBestAfterDrop, type DropPreviewView } from "@/lib/drop-preview-view-core";

export interface DropPreviewPage {
  divisionId: string;
  divisionName: string;
  seasonId: string;
  playerId: string;
  playerName: string;
  view: DropPreviewView;
}

export async function loadDropPreview(divisionId: string, playerId: string): Promise<DropPreviewPage | null> {
  const division = await prisma.division.findUnique({
    where: { id: divisionId },
    select: {
      name: true,
      seasonId: true,
      opponentsPerPlayer: true,
      season: { select: { scoringMode: true, isActive: true, scheduleLocked: true } },
      members: {
        select: { playerId: true, status: true, player: { select: { displayName: true } } },
      },
      matches: {
        where: { format: "LEAGUE_BO2" },
        select: { id: true, playerAId: true, playerBId: true, status: true, gamesWonA: true, gamesWonB: true },
      },
    },
  });
  if (!division) return null;

  const active = division.members.filter((m) => m.status === "ACTIVE");
  const leaver = active.find((m) => m.playerId === playerId);
  if (!leaver) return null;
  const droppedCount = division.members.filter((m) => m.status === "DROPPED").length;

  // The drop voids the leaver's PENDING matches before resyncSeasonSchedules
  // asks "is this season schedule-locked": the flag, or a 0-0 PENDING match
  // still left in the season. Evaluate it the same way, without the leaver's.
  const [rules, forbidden, inSession, leftover] = await Promise.all([
    getPlacementRules(),
    loadAvoidedPairIdPairs(),
    loadInSessionPairs(divisionId),
    prisma.match.findFirst({
      where: {
        format: "LEAGUE_BO2",
        status: "PENDING",
        gamesWonA: 0,
        gamesWonB: 0,
        division: { seasonId: division.seasonId },
        NOT: { divisionId, OR: [{ playerAId: playerId }, { playerBId: playerId }] },
      },
      select: { status: true, gamesWonA: true, gamesWonB: true },
    }),
  ]);
  const scheduleLocked = isScheduleLocked(division.season.scheduleLocked, leftover ? [leftover] : []);

  const activeMemberIds = active.map((m) => m.playerId);
  const remainingCount = activeMemberIds.length - 1;
  // Same rule as resyncSeasonSchedules: under 2 members there is nothing to pair.
  const target =
    remainingCount < 2 ? 0 : scheduleDegree(division.opponentsPerPlayer, rules.defaultOpponentsPerPlayer, remainingCount);

  // A match being played right now has no result yet; the repair keeps it fixed
  // (same call as resyncSeasonSchedules, with the REMAINING members).
  const remainingIds = activeMemberIds.filter((id) => id !== playerId);
  const matches = lockInSessionMatches(division.matches as ExistingMatch[], remainingIds, inSession);
  const inSessionCount = matches.filter((m) => m.status === IN_SESSION_STATUS).length;
  const preview = previewDrop({ leaverId: playerId, activeMemberIds, matches, target, forbidden });

  const names = new Map(division.members.map((m) => [m.playerId, m.player.displayName] as const));
  const countBest = countBestAfterDrop({
    scoringMode: division.season.scoringMode,
    opponentsPerPlayer: division.opponentsPerPlayer,
    defaultOpponentsPerPlayer: rules.defaultOpponentsPerPlayer,
    activeCount: activeMemberIds.length,
    droppedCount,
  });
  const view = buildDropPreviewView(preview, names, matches, leaver.player.displayName, countBest, {
    seasonActive: division.season.isActive,
    scheduleLocked,
    inSessionCount,
  });

  return {
    divisionId,
    divisionName: division.name,
    seasonId: division.seasonId,
    playerId,
    playerName: leaver.player.displayName,
    view,
  };
}
