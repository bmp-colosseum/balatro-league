// Move several draft-season players into one division in a single transaction.
// All or nothing. Updates the membership rows in place (never delete+create) so
// seedRank, status and joinedAt survive. Auth-agnostic: the caller gates.

import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { removeGuildMemberRole } from "@/lib/discord";
import { MAX_BULK_MOVE, planBulkMove, type PlanMember } from "@/lib/move-division-members-core";

export interface MovedPlayer {
  playerId: string;
  displayName: string;
  fromDivisionId: string;
  fromDivisionName: string;
}

export type MoveMembersResult =
  | { ok: true; targetName: string; moved: MovedPlayer[]; skippedCount: number }
  | { ok: false; error: string };

class Refused extends Error {}

export async function moveMembersToDivision(
  input: { seasonId: string; playerIds: string[]; targetDivisionId: string },
  db: PrismaClient = prisma,
): Promise<MoveMembersResult> {
  const playerIds = [...new Set(input.playerIds)];
  if (playerIds.length === 0) return { ok: false, error: "Pick at least one player." };
  if (playerIds.length > MAX_BULK_MOVE) return { ok: false, error: `Move at most ${MAX_BULK_MOVE} players at a time.` };

  const roleRemovals: Array<{ discordId: string; roleId: string }> = [];
  try {
    const result = await db.$transaction(async (tx) => {
      // Takes the season row lock: a concurrent activation waits, then sees isActive.
      const locked = await tx.season.updateMany({
        where: { id: input.seasonId, isActive: false, endedAt: null },
        data: { isActive: false },
      });
      if (locked.count !== 1) {
        const s = await tx.season.findUnique({ where: { id: input.seasonId }, select: { id: true } });
        throw new Refused(s ? "This season is live or ended, so players can't be moved here." : "Season not found.");
      }
      const target = await tx.division.findFirst({
        where: { id: input.targetDivisionId, seasonId: input.seasonId },
        select: { id: true, name: true },
      });
      if (!target) throw new Refused("That division isn't part of this season.");
      if ((await tx.match.count({ where: { division: { seasonId: input.seasonId } } })) > 0) {
        throw new Refused("Matches already exist for this season, so players can't be moved here.");
      }
      const divisions = await tx.division.findMany({
        where: { seasonId: input.seasonId },
        orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
        select: { id: true, name: true, discordRoleId: true },
      });
      const rows = await tx.divisionMember.findMany({
        where: {
          seasonId: input.seasonId,
          OR: [{ playerId: { in: playerIds } }, { divisionId: target.id }],
        },
        select: {
          id: true,
          playerId: true,
          divisionId: true,
          draftOrder: true,
          joinedAt: true,
          player: { select: { displayName: true, discordId: true } },
        },
      });
      const members: PlanMember[] = rows.map((r) => ({
        playerId: r.playerId,
        divisionId: r.divisionId,
        draftOrder: r.draftOrder,
        joinedAt: r.joinedAt.getTime(),
      }));
      const plan = planBulkMove(members, playerIds, target.id, divisions.map((d) => d.id));
      if (plan.unknownPlayerIds.length > 0) {
        throw new Refused("Some of those players aren't in this season.");
      }
      const rowByPlayer = new Map(rows.map((r) => [r.playerId, r]));
      const divById = new Map(divisions.map((d) => [d.id, d]));

      for (const r of plan.reorders) {
        const row = rowByPlayer.get(r.playerId)!;
        const res = await tx.divisionMember.updateMany({
          where: { id: row.id, divisionId: target.id },
          data: { draftOrder: r.draftOrder },
        });
        if (res.count !== 1) throw new Refused("The division changed while moving. Refresh and try again.");
      }
      const moved: MovedPlayer[] = [];
      for (const mv of plan.moves) {
        const row = rowByPlayer.get(mv.playerId)!;
        const res = await tx.divisionMember.updateMany({
          where: { id: row.id, divisionId: mv.fromDivisionId },
          data: { divisionId: target.id, draftOrder: mv.draftOrder },
        });
        if (res.count !== 1) throw new Refused("A player moved while you were working. Refresh and try again.");
        const from = divById.get(mv.fromDivisionId);
        if (from?.discordRoleId) roleRemovals.push({ discordId: row.player.discordId, roleId: from.discordRoleId });
        moved.push({
          playerId: mv.playerId,
          displayName: row.player.displayName,
          fromDivisionId: mv.fromDivisionId,
          fromDivisionName: from?.name ?? "",
        });
      }
      return { targetName: target.name, moved, skippedCount: plan.skippedPlayerIds.length };
    });

    // Discord roles come off only after the commit.
    const guildId = process.env.DISCORD_GUILD_ID;
    if (guildId) {
      for (const r of roleRemovals) await removeGuildMemberRole(guildId, r.discordId, r.roleId);
    }
    return { ok: true, ...result };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.message };
    throw err;
  }
}
