// Gathers the plain numbers the season checklist and admin Home need, then
// hands them to the pure seasonSteps() in lib/season-steps-core.ts. Read-only.
// Assumes requireAdmin() ran in the page. Reuses existing loaders where they
// fit (home stats, signup rounds, the End page's unfinished count, the season
// check) and adds only the two small queries nothing else exposes.

import { prisma } from "@/lib/prisma";
import { loadAdminHomeStats, type AdminHomeStats } from "@/lib/loaders/admin";
import { loadSignupRoundsIndex } from "@/lib/loaders/admin-signups";
import { loadSeasonLifecycle, loadDraftMemberCount } from "@/lib/loaders/admin-preview";
import { loadEndSeasonPreview } from "@/lib/loaders/admin-seasons";
import { loadSeasonAudit } from "@/lib/loaders/season-audit";
import {
  seasonSteps,
  pickNextSeasonRound,
  type ActiveSeasonInput,
  type NextDraftInput,
  type NextRoundInput,
  type SeasonStepsInput,
  type SeasonStepsResult,
} from "@/lib/season-steps-core";

export interface SeasonStepsData {
  input: SeasonStepsInput;
  result: SeasonStepsResult;
  // The home stats the steps were built from, so a page need not load them twice.
  stats: AdminHomeStats;
}

async function loadActiveSeasonInput(
  season: { id: string; name: string; startedAt: Date; scheduledEndAt: Date | null },
): Promise<ActiveSeasonInput> {
  const [byStatus, endPreview, audit] = await Promise.all([
    prisma.match.groupBy({
      by: ["status"],
      where: { format: "LEAGUE_BO2", division: { seasonId: season.id } },
      _count: { _all: true },
    }),
    loadEndSeasonPreview(season.id),
    loadSeasonAudit(season.id),
  ]);
  let done = 0;
  let total = 0;
  for (const row of byStatus) {
    if (row.status === "CANCELLED") continue;
    total += row._count._all;
    if (row.status === "CONFIRMED") done += row._count._all;
  }
  return {
    id: season.id,
    name: season.name,
    startedAtMs: season.startedAt.getTime(),
    scheduledEndAtMs: season.scheduledEndAt?.getTime() ?? null,
    matchesDone: done,
    matchesTotal: total,
    unfinished: endPreview?.unfinishedPairings ?? 0,
    auditErrors: audit ? audit.report.countsBySeverity.error : null,
  };
}

async function loadNextSeasonInputs(): Promise<{ round: NextRoundInput | null; draft: NextDraftInput | null }> {
  const rounds = await loadSignupRoundsIndex();
  const candidates = await Promise.all(
    rounds.map(async (r) => {
      let seasonLiveOrEnded = false;
      if (r.status === "BUILT" && r.resultingSeasonId) {
        const life = await loadSeasonLifecycle(r.resultingSeasonId);
        seasonLiveOrEnded = !life || life.isActive || life.endedAt !== null;
      } else if (r.status === "BUILT") {
        seasonLiveOrEnded = true;
      }
      return { ...r, seasonLiveOrEnded };
    }),
  );
  const picked = pickNextSeasonRound(candidates);
  if (!picked) return { round: null, draft: null };

  const [extra, memberCount] = await Promise.all([
    prisma.signupRound.findUnique({ where: { id: picked.id }, select: { closesAt: true, closedAt: true } }),
    picked.resultingSeasonId ? loadDraftMemberCount(picked.resultingSeasonId) : Promise.resolve(0),
  ]);
  return {
    round: {
      id: picked.id,
      status: picked.status,
      signedUp: picked.signups.length,
      closesAtMs: extra?.closesAt?.getTime() ?? null,
      signupsClosed: picked.status === "CLOSED" || (extra?.closedAt ?? null) !== null,
    },
    draft: picked.resultingSeasonId ? { memberCount } : null,
  };
}

export async function loadSeasonSteps(clock: () => number = Date.now): Promise<SeasonStepsData> {
  const nowMs = clock();
  const stats = await loadAdminHomeStats();
  const [active, next] = await Promise.all([
    stats.activeSeason ? loadActiveSeasonInput(stats.activeSeason) : Promise.resolve(null),
    loadNextSeasonInputs(),
  ]);
  const input: SeasonStepsInput = { nowMs, active, round: next.round, draft: next.draft };
  return { input, result: seasonSteps(input), stats };
}
