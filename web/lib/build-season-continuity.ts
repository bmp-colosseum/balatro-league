import "server-only";

// Build (or populate) a real season from the "Based on current season"
// continuity projection, including any hand-moves. The client sends only the
// MOVES; the server re-runs the canonical placement, applies them, and writes a
// DRAFT season on Owen's ladder. Leaves isActive:false — activation is separate.
//
// Two modes, auto-detected (mirrors buildSeasonFromRound):
//   - CREATE: the round has no resultingSeasonId yet → make a new draft season.
//   - POPULATE (re-lay): the round was opened from a season (resultingSeasonId
//     pre-set) and that season is still a DRAFT with no matches: wipe its
//     structure and rebuild it from the projection. A live, ended, schedule-locked
//     or already-played season is never touched (returns ALREADY_BUILT).

import { prisma } from "@/lib/prisma";
import { recordAudit, type AuditActor } from "@/lib/audit";
import { formatSeasonLabel, nextSeasonNumber } from "@/lib/format-season";
import { isActiveBan } from "@/lib/bans";
import { loadContinuityPlacement } from "@/lib/loaders/continuity";
import type { TierConfig } from "@/lib/season-plan";
import {
  buildGuard,
  canRelay,
  carryOverMembers,
  divisionIdForLateSignup,
  slotsFromDivisions,
  slotsFromPlacement,
  slotsFromShape,
  standardShapeInputs,
  tierCounts,
  type CarriedMember,
} from "@/lib/season-shape-core";
import { placePlayerInDivision } from "@/lib/division-membership";

export interface BuildContinuityInput {
  roundId: string;
  moves: Record<string, number>;
  subtitle?: string | null;
  actor: AuditActor;
  // Divisions per tier chosen by the organiser. Omit for the default ladder.
  shape?: TierConfig[];
  // Only an explicit re-lay may replace a draft that already has people.
  replace?: boolean;
}

export interface BuildContinuityResult {
  seasonId: string;
  seasonNumber: number;
  divisionCount: number;
  playersPlaced: number;
  handMoved: number;
  // People kept from the old draft who had no signup row (added by hand).
  carriedOver: number;
  mode: "create" | "populate";
}

// Keep the draft in sync with the live sign-up list: pull in anyone who signed
// up after the draft was created (placed where the continuity algorithm puts
// them), and drop anyone who withdrew. Existing placements (your hand-moves) are
// never touched — we only ADD missing players and REMOVE withdrawn ones. Safe to
// call on every load of the arranger. Never throws on the happy path.
export async function absorbSignupsIntoDraft(
  roundId: string,
  seasonId: string,
): Promise<{ added: number; removed: number }> {
  const round = await prisma.signupRound.findUnique({ where: { id: roundId }, include: { signups: true } });
  if (!round) return { added: 0, removed: 0 };
  const active = round.signups.filter((s) => !s.withdrawn);
  const withdrawnDiscord = new Set(round.signups.filter((s) => s.withdrawn).map((s) => s.discordId));

  const season = await prisma.season.findUnique({
    where: { id: seasonId },
    select: {
      isActive: true,
      endedAt: true,
      scheduleLocked: true,
      divisions: {
        orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
        select: {
          id: true,
          name: true,
          groupNumber: true,
          tier: { select: { name: true, position: true } },
          members: { select: { id: true, player: { select: { discordId: true } } } },
        },
      },
    },
  });
  if (!season) return { added: 0, removed: 0 };
  // Only a real draft: not live, not ended, schedule unlocked and no matches (a
  // reopened, played season has endedAt cleared but still has its matches).
  const matchCount = await prisma.match.count({ where: { division: { seasonId } } });
  if (!canRelay({ ...season, matchCount })) return { added: 0, removed: 0 };
  const draftDivisions = season.divisions;
  if (draftDivisions.length === 0) return { added: 0, removed: 0 };

  const present = new Set<string>();
  let removed = 0;
  for (const d of draftDivisions) {
    for (const m of d.members) {
      present.add(m.player.discordId);
      if (withdrawnDiscord.has(m.player.discordId)) {
        await prisma.divisionMember.delete({ where: { id: m.id } }).catch(() => {});
        removed++;
        present.delete(m.player.discordId);
      }
    }
  }

  const missing = active.filter((s) => !present.has(s.discordId));
  if (missing.length === 0) return { added: 0, removed };

  // Ensure Player rows + figure out where each newcomer lands (continuity).
  const upserted = await Promise.all(
    missing.map((s) =>
      prisma.player.upsert({
        where: { discordId: s.discordId },
        create: { discordId: s.discordId, displayName: s.displayName },
        update: { displayName: s.displayName },
      }),
    ),
  );
  // Banned newcomers are never absorbed into the draft (respects temp-ban expiry).
  const absorbNextSeason = await nextSeasonNumber(prisma);
  const players = upserted.filter((p) => !isActiveBan(p, absorbNextSeason));
  const playerByDiscord = new Map(players.map((p) => [p.discordId, p]));

  // Project onto the draft's OWN divisions, so index i is draft division i even
  // when the organiser added or removed divisions by hand.
  const cont = await loadContinuityPlacement(
    roundId,
    slotsFromDivisions(
      draftDivisions.map((d) => ({
        tierName: d.tier.name,
        tierPosition: d.tier.position,
        groupNumber: d.groupNumber,
        name: d.name,
      })),
    ),
  );
  const idxByDiscord = new Map<string, number>();
  if (cont && cont !== "NO_ROUND" && cont !== "NO_SEASON") {
    cont.divisions.forEach((dv, i) => dv.members.forEach((m) => idxByDiscord.set(m.discordId, i)));
  }

  let added = 0;
  for (const s of missing) {
    const player = playerByDiscord.get(s.discordId);
    if (!player) continue;
    const divId = divisionIdForLateSignup(draftDivisions, idxByDiscord.get(s.discordId));
    if (!divId) continue;
    await placePlayerInDivision(divId, player.id);
    added++;
  }
  return { added, removed };
}

type TxOutcome =
  | { kind: "ALREADY_BUILT" }
  | { kind: "NOT_STANDARD" }
  | { kind: "HAS_MEMBERS" }
  | {
      kind: "done";
      seasonId: string;
      number: number;
      mode: "create" | "populate";
      placed: number;
      carried: CarriedMember[];
      previousLayout: Record<string, string> | null;
    };

export async function buildSeasonFromContinuity(
  input: BuildContinuityInput,
): Promise<BuildContinuityResult | null | "NO_SEASON" | "ALREADY_BUILT" | "NOT_STANDARD" | "HAS_MEMBERS"> {
  const { roundId, moves, actor, shape } = input;
  if (!roundId) return null;

  const placement = await loadContinuityPlacement(roundId, shape ? slotsFromShape(shape) : undefined);
  if (placement === "NO_ROUND") return null;
  if (placement === "NO_SEASON") return "NO_SEASON";

  const round = await prisma.signupRound.findUnique({
    where: { id: roundId },
    include: { signups: true },
  });
  if (!round) return null;
  const signedUp = round.signups.filter((s) => !s.withdrawn);

  // Upsert a Player for every signup, then drop banned players — they're never
  // placed. loadContinuityPlacement already excludes them from the projection.
  const upserted = await Promise.all(
    signedUp.map((s) =>
      prisma.player.upsert({
        where: { discordId: s.discordId },
        create: { discordId: s.discordId, displayName: s.displayName },
        update: { displayName: s.displayName },
      }),
    ),
  );
  const buildNextSeason = await nextSeasonNumber(prisma);
  const players = upserted.filter((p) => !isActiveBan(p, buildNextSeason));
  const playerByDiscordId = new Map(players.map((p) => [p.discordId, p]));

  const divs = placement.divisions; // ordered top-down (0 = Legendary)
  const n = divs.length;
  const slots = slotsFromPlacement(divs);
  const computedByDiscord = new Map<string, number>();
  divs.forEach((d, idx) => d.members.forEach((m) => computedByDiscord.set(m.discordId, idx)));
  const effectiveIdx = (discordId: string) => {
    const mv = moves[discordId];
    const idx = mv != null ? mv : computedByDiscord.get(discordId) ?? n - 1;
    return Math.max(0, Math.min(n - 1, idx));
  };
  const handMoved = [...computedByDiscord.keys()].filter(
    (id) => effectiveIdx(id) !== computedByDiscord.get(id),
  ).length;

  // Target season, structure and members all change in ONE transaction, so a
  // failure part-way leaves the old draft exactly as it was.
  const outcome: TxOutcome = await prisma.$transaction(
    async (tx): Promise<TxOutcome> => {
      let targetSeasonId: string;
      let number: number;
      let mode: "create" | "populate";
      let carried: CarriedMember[] = [];
      let previousLayout: Record<string, string> | null = null;
      const carriedPlayers = new Map<string, { id: string; rating: number | null }>();

      // First lock the ROUND row (a no-op update) and read its pointer fresh, so two
      // admins building at once take turns instead of each creating a season.
      await tx.signupRound.updateMany({ where: { id: roundId }, data: { status: round.status } });
      const resultingSeasonId =
        (await tx.signupRound.findUnique({ where: { id: roundId }, select: { resultingSeasonId: true } }))
          ?.resultingSeasonId ?? null;

      // Lock the existing draft row (an UPDATE takes the row lock, and only
      // matches a season that is not live and not ended), so activation cannot
      // slip in between the checks below and the wipe.
      const locked = resultingSeasonId
        ? await tx.season.updateMany({
            where: { id: resultingSeasonId, isActive: false, endedAt: null },
            data: { isActive: false },
          })
        : { count: 0 };
      const existing = resultingSeasonId
        ? await tx.season.findUnique({
            where: { id: resultingSeasonId },
            select: { id: true, number: true, isActive: true, endedAt: true, scheduleLocked: true },
          })
        : null;

      if (existing) {
        const matchCount = await tx.match.count({ where: { division: { seasonId: existing.id } } });
        const memberCount = await tx.divisionMember.count({ where: { seasonId: existing.id } });
        const guard = buildGuard({
          canRelay: locked.count === 1 && canRelay({ ...existing, matchCount }),
          memberCount,
          replace: input.replace === true,
        });
        if (guard === "ALREADY_BUILT") return { kind: "ALREADY_BUILT" };
        if (guard === "HAS_MEMBERS") return { kind: "HAS_MEMBERS" }; // a plain build never replaces a populated draft

        // Existing DRAFT, re-lay: read who is in it now (after the lock, before the wipe).
        const oldMembers = await tx.divisionMember.findMany({
          where: { seasonId: existing.id, status: "ACTIVE" },
          select: {
            player: {
              select: { id: true, discordId: true, displayName: true, rating: true, bannedAt: true, banLiftsAtSeasonNumber: true },
            },
            division: { select: { name: true, groupNumber: true, tier: { select: { name: true, position: true } } } },
          },
        });
        if (shape && oldMembers.length > 0) {
          const oldDivisions = await tx.division.findMany({
            where: { seasonId: existing.id },
            select: { tier: { select: { name: true, position: true } } },
          });
          const oldShape = standardShapeInputs(
            tierCounts(oldDivisions.map((d) => ({ tierName: d.tier.name, tierPosition: d.tier.position }))),
          );
          if (!oldShape) return { kind: "NOT_STANDARD" }; // never flatten a custom ladder
        }
        previousLayout = Object.fromEntries(oldMembers.map((m) => [m.player.discordId, m.division.name]));
        carried = carryOverMembers({
          oldMembers: oldMembers.map((m) => ({
            discordId: m.player.discordId,
            displayName: m.player.displayName,
            banned: isActiveBan(m.player, buildNextSeason),
            tierName: m.division.tier.name,
            groupNumber: m.division.groupNumber,
          })),
          signupDiscordIds: round.signups.map((s) => s.discordId), // withdrawn rows count: not carried
          slots,
        });
        for (const m of oldMembers) carriedPlayers.set(m.player.discordId, { id: m.player.id, rating: m.player.rating });

        mode = "populate";
        targetSeasonId = existing.id;
        number = existing.number;
        await tx.divisionMember.deleteMany({ where: { seasonId: targetSeasonId } });
        await tx.division.deleteMany({ where: { seasonId: targetSeasonId } });
        await tx.tier.deleteMany({ where: { seasonId: targetSeasonId } });
        if (input.subtitle !== undefined) {
          await tx.season.update({ where: { id: targetSeasonId }, data: { subtitle: input.subtitle ?? null } });
        }
      } else {
        // No season yet, or a dangling pointer: make a fresh one.
        mode = "create";
        number = await nextSeasonNumber(tx);
        const season = await tx.season.create({
          data: { number, subtitle: input.subtitle ?? null, isActive: false, targetGroupSize: 5, minGroupSize: 3 },
        });
        targetSeasonId = season.id;
      }

      // Tiers (in order) + divisions on the target season.
      const tierOrder: string[] = [];
      for (const d of divs) if (!tierOrder.includes(d.tierName)) tierOrder.push(d.tierName);
      const tierIdByName = new Map<string, string>();
      for (let i = 0; i < tierOrder.length; i++) {
        const t = await tx.tier.create({ data: { seasonId: targetSeasonId, position: i + 1, name: tierOrder[i]! } });
        tierIdByName.set(tierOrder[i]!, t.id);
      }
      const divisionIdByIndex = new Map<number, string>();
      for (let idx = 0; idx < n; idx++) {
        const d = divs[idx]!;
        const division = await tx.division.create({
          data: {
            seasonId: targetSeasonId,
            tierId: tierIdByName.get(d.tierName)!,
            groupNumber: slots[idx]!.groupNumber,
            name: d.name,
          },
        });
        divisionIdByIndex.set(idx, division.id);
      }

      // Place every player into their effective (possibly hand-moved) division,
      // then the people kept from the old draft. draftOrder counts up within a
      // division and seedRank snapshots Player.rating, as placePlayerInDivision does.
      const orderByDivision = new Map<string, number>();
      const memberRows: {
        seasonId: string;
        divisionId: string;
        playerId: string;
        status: "ACTIVE";
        draftOrder: number;
        seedRank: number | null;
      }[] = [];
      const addMember = (divisionId: string, playerId: string, rating: number | null) => {
        const order = (orderByDivision.get(divisionId) ?? 0) + 1;
        orderByDivision.set(divisionId, order);
        memberRows.push({ seasonId: targetSeasonId, divisionId, playerId, status: "ACTIVE", draftOrder: order, seedRank: rating });
      };
      let placed = 0;
      for (const discordId of computedByDiscord.keys()) {
        const player = playerByDiscordId.get(discordId);
        if (!player) continue;
        const divisionId = divisionIdByIndex.get(effectiveIdx(discordId));
        if (!divisionId) continue;
        addMember(divisionId, player.id, player.rating ?? null);
        placed++;
      }
      for (const c of carried) {
        const divisionId = divisionIdByIndex.get(c.slotIndex);
        const player = carriedPlayers.get(c.discordId);
        if (divisionId && player) addMember(divisionId, player.id, player.rating);
      }
      await tx.divisionMember.createMany({ data: memberRows });

      // Link the draft to the round, but DON'T mark it BUILT: creating/refreshing
      // an editable draft to arrange it must NOT close Discord sign-ups (the Sign Up
      // button disables the moment status != OPEN). Sign-ups close when the admin
      // closes them / at activation, not when you open the arranger.
      await tx.signupRound.update({ where: { id: roundId }, data: { resultingSeasonId: targetSeasonId } });

      return { kind: "done", seasonId: targetSeasonId, number, mode, placed, carried, previousLayout };
    },
    { timeout: 30000, maxWait: 10000 },
  );

  if (outcome.kind !== "done") return outcome.kind;
  const { seasonId: targetSeasonId, number, mode, placed, carried, previousLayout } = outcome;

  // (The draft is committed here. A step that uses the global prisma client,
  // such as applyMovementCountsBySize(targetSeasonId), belongs right after this line.)

  recordAudit({
    actor,
    action: "season.build",
    targetType: "Season",
    targetId: targetSeasonId,
    summary: `${mode === "populate" ? "Populated" : "Built"} ${formatSeasonLabel({ number, subtitle: input.subtitle ?? null })} from the continuity preview (${n} divisions, ${placed} placed, ${handMoved} hand-moved${carried.length > 0 ? `, ${carried.length} kept from the old draft` : ""})`,
    metadata: {
      roundId,
      signupCount: players.length,
      handMoved,
      mode,
      source: "continuity",
      shape: Object.fromEntries((shape ?? tierCounts(slots)).map((t) => [t.name, t.divisionCount])),
      carriedOver: carried.length,
      ...(previousLayout ? { previousLayout } : {}),
    },
  });

  return {
    seasonId: targetSeasonId,
    seasonNumber: number,
    divisionCount: n,
    playersPlaced: placed,
    handMoved,
    carriedOver: carried.length,
    mode,
  };
}
