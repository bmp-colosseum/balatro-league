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
      season: { select: { scoringMode: true } },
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

  const [rules, forbidden] = await Promise.all([getPlacementRules(), loadAvoidedPairIdPairs()]);

  const activeMemberIds = active.map((m) => m.playerId);
  const remainingCount = activeMemberIds.length - 1;
  // Same rule as resyncSeasonSchedules: under 2 members there is nothing to pair.
  const target =
    remainingCount < 2 ? 0 : scheduleDegree(division.opponentsPerPlayer, rules.defaultOpponentsPerPlayer, remainingCount);

  const matches = division.matches as ExistingMatch[];
  const preview = previewDrop({ leaverId: playerId, activeMemberIds, matches, target, forbidden });

  const names = new Map(division.members.map((m) => [m.playerId, m.player.displayName] as const));
  const countBest = countBestAfterDrop({
    scoringMode: division.season.scoringMode,
    opponentsPerPlayer: division.opponentsPerPlayer,
    defaultOpponentsPerPlayer: rules.defaultOpponentsPerPlayer,
    activeCount: activeMemberIds.length,
    droppedCount,
  });
  const view = buildDropPreviewView(preview, names, matches, leaver.player.displayName, countBest);

  return {
    divisionId,
    divisionName: division.name,
    seasonId: division.seasonId,
    playerId,
    playerName: leaver.player.displayName,
    view,
  };
}
