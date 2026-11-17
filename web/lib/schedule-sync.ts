import "server-only";

// Repair a locked season's pre-created schedule after a mid-season roster change
// (move / add / drop). For each division: prune unplayed (PENDING 0-0) matches
// that now involve a non-member, then fill every active member up to their target
// opponent count — preserving every existing (played or still-valid) match, so
// nobody's current schedule is disturbed. No-op on seasons that aren't schedule-
// locked (legacy on-demand round-robin). Idempotent: safe to call after every
// roster action and to expose as a manual "re-sync" button.

import { prisma } from "@/lib/prisma";
import { planDivisionRepair } from "@/lib/drop-preview-core";
import { planDivisionResync, needsCleanRegenerate, scheduleDegree, type ExistingMatch } from "@/lib/schedule";
import { lockOneDivision } from "@/lib/lock-schedule";
import { notifyScheduleRegenerated } from "@/lib/schedule-regenerate";
import { getPlacementRules } from "@/lib/placement-rules";
import { loadAvoidedPairIdPairs } from "@/lib/loaders/avoided-pairs";
import type { Pairing } from "@/lib/schedule-diff-core";

// `beforeByDivision`: a caller that deletes rows itself before resyncing (the
// drop action voids the leaver's pending matches first) passes the pairings it
// captured beforehand, so the change DMs compare against the real "before".
export async function resyncSeasonSchedules(
  seasonId: string,
  opts: {
    beforeByDivision?: Map<string, Pairing[]>;
    fill?: boolean;
    notice?: { departedName?: string; countBest?: number };
    // Divisions whose fill may MOVE unplayed matches between remaining players
    // (planDivisionRepair) instead of only adding; see the guard below.
    repairDivisionIds?: ReadonlySet<string>;
  } = {},
): Promise<{ pruned: number; created: number; moved: number }> {
  // fill=false: prune orphaned matchups and tell the affected players, but
  // create nothing new. The TO's choice when a season scores best-N: a
  // leaver's opponents simply play one match fewer and everyone counts their
  // best N-1, instead of drawing replacement matchups out of nowhere.
  const fill = opts.fill ?? true;
  // A season has a locked schedule iff the flag is set OR — the ground truth — a
  // pre-created (0-0 PENDING) match exists. We honour either, so a flag that's
  // wrongly false (e.g. a season activated before the flag existed) still gets
  // maintained, and we re-set the flag below so the rest of the app heals. Legacy
  // on-demand seasons have no 0-0 PENDING rows, so they correctly no-op.
  const flag = await prisma.season.findUnique({ where: { id: seasonId }, select: { scheduleLocked: true } });
  const hasPreCreated =
    (await prisma.match.count({
      where: { format: "LEAGUE_BO2", status: "PENDING", gamesWonA: 0, gamesWonB: 0, division: { seasonId } },
    })) > 0;
  if (!flag?.scheduleLocked && !hasPreCreated) return { pruned: 0, created: 0, moved: 0 };

  const season = await prisma.season.findUnique({
    where: { id: seasonId },
    select: {
      divisions: {
        orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
        select: {
          id: true,
          name: true,
          opponentsPerPlayer: true,
          members: { where: { status: "ACTIVE" }, select: { playerId: true } },
          matches: {
            where: { format: "LEAGUE_BO2" },
            select: { id: true, playerAId: true, playerBId: true, status: true, gamesWonA: true, gamesWonB: true },
          },
        },
      },
    },
  });
  if (!season) return { pruned: 0, created: 0, moved: 0 };
  // Self-heal a stale flag so every consumer that reads season.scheduleLocked
  // (standings, admin match-fixing, /schedule, …) starts filtering correctly.
  if (!flag?.scheduleLocked) {
    await prisma.season.update({ where: { id: seasonId }, data: { scheduleLocked: true } });
  }
  const rules = await getPlacementRules();
  const forbidden = await loadAvoidedPairIdPairs();

  let pruned = 0;
  let created = 0;
  let moved = 0;
  for (let idx = 0; idx < season.divisions.length; idx++) {
    const d = season.divisions[idx]!;
    const memberIds = d.members.map((m) => m.playerId);
    const matches = d.matches as ExistingMatch[];
    // Respect the per-division opponentsPerPlayer OVERRIDE; only fall back to the
    // season default when it's unset. This MUST match lockOneDivision /
    // lockDivisionSchedules -- otherwise a resync re-corrupts an overridden
    // division (e.g. a division switched to a smaller graph gets filled right
    // back up to a full round-robin).
    // (<2 members -> target 0: prune-only, no pairs to make.)
    const target =
      memberIds.length < 2
        ? 0
        : scheduleDegree(d.opponentsPerPlayer, rules.defaultOpponentsPerPlayer, memberIds.length);
    // Nothing played in this division yet and the roster change left the slate
    // uneven (someone would end up with a 5th match, or short): wipe and rebuild
    // the SoS-balanced graph instead of patching -- the same thing the
    // "Regenerate schedule" button does, applied automatically while it is safe.
    // `matches` is this division's pre-change LEAGUE_BO2 pairings -- the
    // "before" snapshot the change DMs diff against (unless the caller already
    // deleted rows and handed us an earlier one).
    const pairingsBefore = opts.beforeByDivision?.get(d.id) ?? matches;
    if (fill && needsCleanRegenerate(memberIds, matches, target)) {
      const wiped = await prisma.match.deleteMany({ where: { divisionId: d.id, format: "LEAGUE_BO2" } });
      pruned += wiped.count;
      created += await lockOneDivision(d.id);
      await notifyScheduleRegenerated(d.id, d.name, pairingsBefore, "regenerated", opts.notice ?? {});
      continue;
    }
    let plan: { pruneIds: string[]; createPairs: [string, string][] } = planDivisionResync(memberIds, matches, target, forbidden);
    let didMove = false;

    // Repair mode: the plan may also move unplayed matches between remaining
    // players. The moved rows are deleted with a guarded where clause inside the
    // same transaction that creates the replacement pairs; if a result landed
    // since the plan was computed the whole transaction rolls back and this
    // division falls back to the add-only path on freshly loaded matches.
    if (fill && opts.repairDivisionIds?.has(d.id)) {
      const repair = planDivisionRepair(memberIds, matches, target, forbidden);
      if (repair.moveIds.length === 0) {
        plan = repair;
      } else {
        try {
          await prisma.$transaction(async (tx) => {
            if (repair.pruneIds.length) {
              await tx.match.deleteMany({ where: { id: { in: repair.pruneIds } } });
            }
            const del = await tx.match.deleteMany({
              where: { id: { in: repair.moveIds }, divisionId: d.id, ...PRECREATED },
            });
            if (del.count !== repair.moveIds.length) throw new MoveGuardError();
            if (repair.createPairs.length) {
              await tx.match.createMany({ data: pairRows(d.id, repair.createPairs), skipDuplicates: true });
            }
          });
          pruned += repair.pruneIds.length;
          created += repair.createPairs.length;
          moved += repair.moveIds.length;
          didMove = true;
          plan = { pruneIds: [], createPairs: [] };
          await notifyScheduleRegenerated(d.id, d.name, pairingsBefore, "changed", opts.notice ?? {});
        } catch (err) {
          if (!(err instanceof MoveGuardError)) throw err;
          const fresh = await prisma.match.findMany({
            where: { divisionId: d.id, format: "LEAGUE_BO2" },
            select: { id: true, playerAId: true, playerBId: true, status: true, gamesWonA: true, gamesWonB: true },
          });
          plan = planDivisionResync(memberIds, fresh as ExistingMatch[], target, forbidden);
        }
      }
    }
    if (didMove) continue;

    if (plan.pruneIds.length) {
      await prisma.match.deleteMany({ where: { id: { in: plan.pruneIds } } });
      pruned += plan.pruneIds.length;
    }
    if (fill && plan.createPairs.length) {
      await prisma.match.createMany({ data: pairRows(d.id, plan.createPairs), skipDuplicates: true });
      created += plan.createPairs.length;
    }
    if (plan.pruneIds.length || (fill && plan.createPairs.length)) {
      await notifyScheduleRegenerated(d.id, d.name, pairingsBefore, "changed", opts.notice ?? {});
    }
  }
  return { pruned, created, moved };
}

// A pre-created, untouched league match: the only kind a repair may delete.
const PRECREATED = { format: "LEAGUE_BO2", status: "PENDING", gamesWonA: 0, gamesWonB: 0 } as const;

class MoveGuardError extends Error {
  constructor() {
    super("a moved match changed since the repair plan was computed");
  }
}

function pairRows(divisionId: string, pairs: ReadonlyArray<readonly [string, string]>) {
  return pairs.map(([a, b]) => ({
    divisionId,
    playerAId: a,
    playerBId: b,
    ...PRECREATED,
  }));
}
