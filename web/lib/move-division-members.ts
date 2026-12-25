// Move draft-season players between divisions inside one transaction, all or
// nothing. Membership rows are updated in place (never delete+create) so
// seedRank, status and joinedAt survive. Auth-agnostic: the caller gates.

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { removeGuildMemberRole } from "@/lib/discord";
import {
  MAX_BULK_MOVE,
  planBulkMove,
  planPositionMove,
  type PlanMember,
} from "@/lib/move-division-members-core";

export interface MovedPlayer {
  playerId: string;
  displayName: string;
  fromDivisionId: string;
  fromDivisionName: string;
}

export type MoveMembersResult =
  | { ok: true; targetName: string; moved: MovedPlayer[]; skippedCount: number }
  | { ok: false; error: string };

export type MovePositionResult =
  | {
      ok: true;
      playerName: string;
      targetName: string;
      fromDivisionId: string;
      fromDivisionName: string;
      crossDivision: boolean;
      insertAt: number;
    }
  | { ok: false; error: string };

class Refused extends Error {}

type Tx = Prisma.TransactionClient;

// Takes the season row lock (a concurrent activation waits, then sees isActive),
// refuses live/ended seasons and seasons that already have matches, and returns
// the target division. Must run first inside the transaction.
async function guardDraftSeason(tx: Tx, seasonId: string, targetDivisionId: string): Promise<{ id: string; name: string }> {
  const locked = await tx.season.updateMany({
    where: { id: seasonId, isActive: false, endedAt: null },
    data: { isActive: false },
  });
  if (locked.count !== 1) {
    const s = await tx.season.findUnique({ where: { id: seasonId }, select: { id: true } });
    throw new Refused(s ? "This season is live or ended, so players can't be moved here." : "Season not found.");
  }
  const target = await tx.division.findFirst({
    where: { id: targetDivisionId, seasonId },
    select: { id: true, name: true },
  });
  if (!target) throw new Refused("That division isn't part of this season.");
  if ((await tx.match.count({ where: { division: { seasonId } } })) > 0) {
    throw new Refused("Matches already exist for this season, so players can't be moved here.");
  }
  return target;
}

async function removeRolesAfterCommit(removals: Array<{ discordId: string; roleId: string }>): Promise<void> {
  const guildId = process.env.DISCORD_GUILD_ID;
  if (!guildId) return;
  for (const r of removals) await removeGuildMemberRole(guildId, r.discordId, r.roleId);
}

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
      const target = await guardDraftSeason(tx, input.seasonId, input.targetDivisionId);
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

    await removeRolesAfterCommit(roleRemovals);
    return { ok: true, ...result };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.message };
    throw err;
  }
}

// Drop one player at an exact index in a division (cross-division or reorder).
export async function moveMemberToPosition(
  input: { seasonId: string; playerId: string; targetDivisionId: string; targetIndex: number },
  db: PrismaClient = prisma,
): Promise<MovePositionResult> {
  const roleRemovals: Array<{ discordId: string; roleId: string }> = [];
  try {
    const result = await db.$transaction(async (tx) => {
      const target = await guardDraftSeason(tx, input.seasonId, input.targetDivisionId);
      const moving = await tx.divisionMember.findFirst({
        where: { seasonId: input.seasonId, playerId: input.playerId },
        select: {
          id: true,
          divisionId: true,
          draftOrder: true,
          joinedAt: true,
          division: { select: { name: true, discordRoleId: true } },
          player: { select: { displayName: true, discordId: true } },
        },
      });
      if (!moving) throw new Refused("That player is no longer in this season. Refresh the page.");
      const crossDivision = moving.divisionId !== target.id;

      const targetRows = await tx.divisionMember.findMany({
        where: { seasonId: input.seasonId, divisionId: target.id },
        select: { id: true, playerId: true, draftOrder: true, joinedAt: true },
      });
      const rowIdByPlayer = new Map(targetRows.map((r) => [r.playerId, r.id]));
      const order = planPositionMove(
        targetRows.map((r) => ({ playerId: r.playerId, divisionId: target.id, draftOrder: r.draftOrder, joinedAt: r.joinedAt.getTime() })),
        input.playerId,
        input.targetIndex,
      );
      const insertAt = order.indexOf(input.playerId);

      if (crossDivision) {
        const res = await tx.divisionMember.updateMany({
          where: { id: moving.id, divisionId: moving.divisionId },
          data: { divisionId: target.id, draftOrder: insertAt },
        });
        if (res.count !== 1) throw new Refused("A player moved while you were working. Refresh and try again.");
        rowIdByPlayer.set(input.playerId, moving.id);
        if (moving.division.discordRoleId) {
          roleRemovals.push({ discordId: moving.player.discordId, roleId: moving.division.discordRoleId });
        }
      }
      for (let i = 0; i < order.length; i++) {
        const id = rowIdByPlayer.get(order[i]!)!;
        const res = await tx.divisionMember.updateMany({
          where: { id, divisionId: target.id },
          data: { draftOrder: i },
        });
        if (res.count !== 1) throw new Refused("The division changed while moving. Refresh and try again.");
      }
      return {
        playerName: moving.player.displayName,
        targetName: target.name,
        fromDivisionId: moving.divisionId,
        fromDivisionName: moving.division.name,
        crossDivision,
        insertAt,
      };
    });

    await removeRolesAfterCommit(roleRemovals);
    return { ok: true, ...result };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.message };
    throw err;
  }
}
