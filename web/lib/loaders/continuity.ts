import "server-only";

// "Based on the current season" placement projection — Owen's real algorithm,
// built onto his FIXED ladder (Legendary + Rare/Unc/Common, sized to the signup
// count), not the current season's shape. Each returner's current division maps
// onto the ladder (promotion/relegation applied), rookies slot in by
// greatest-lower-bound MMR, divisions overflow-balance to ~ceil(total/#divs), and
// the floor protects returners from being dropped. One MMR scale (stored hidden
// MMR else BMP peak ×1.5). Pure projection; nothing is written.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatSeasonLabel } from "@/lib/format-season";
import { owenLadder } from "@/lib/season-plan";
import {
  carryOverMembers,
  slotForDivision,
  slotsFromShape,
  tierCounts,
  type CarriedMember,
  type LadderSlot,
} from "@/lib/season-shape-core";
import { loadManyDivisionStandings } from "@/lib/standings-cache";
import { seasonFinishes, type SeasonFinish } from "@/lib/season-finish-core";
import { getPlacementRules } from "@/lib/placement-rules";
import { isActiveBan, nextSeasonNumber } from "@/lib/bans";
import {
  buildOwenPlacement,
  type ReturnerInput,
  type RookieInput,
  type PlacementDivision,
  type PlacementMember,
} from "@/lib/owen-placement";

export type ContinuityMember = PlacementMember;
export type ContinuityDivision = PlacementDivision;
export interface ContinuityResult {
  divisions: ContinuityDivision[];
  returnerCount: number;
  rookieCount: number;
  basedOnSeason: string;
}

// The season placement continues from: the live one, else the latest ended one.
// A built-but-unactivated DRAFT is NOT a valid base. Shared so the projection and
// the "last season" counts on the shape card can never pick different seasons.
const BASE_SEASON_WHERE = { OR: [{ isActive: true }, { endedAt: { not: null } }] } satisfies Prisma.SeasonWhereInput;
const BASE_SEASON_ORDER = [{ isActive: "desc" }, { number: "desc" }] satisfies Prisma.SeasonOrderByWithRelationInput[];

const HOLD: SeasonFinish = { divisionId: "", standingRank: 1, divSize: 1, promoteCount: 0, relegateCount: 0, standing: null };

// Everyone's finish in each of these seasons, keyed by season then player. Rows come
// from the official standings loader (scoring mode, tiebreak, shootouts), so the
// players who move here are the ones standings and season end say move.
async function loadSeasonFinishes(seasonIds: string[]): Promise<Map<string, Map<string, SeasonFinish>>> {
  if (seasonIds.length === 0) return new Map();
  const divisions = await prisma.division.findMany({
    where: { seasonId: { in: seasonIds } },
    orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
    select: {
      id: true,
      seasonId: true,
      promoteCount: true,
      relegateCount: true,
      members: { where: { status: "ACTIVE" }, select: { playerId: true } },
    },
  });
  const rowsByDivision = await loadManyDivisionStandings(divisions.map((d) => d.id));
  return new Map(
    seasonIds.map((seasonId) => [
      seasonId,
      seasonFinishes(
        divisions
          .filter((d) => d.seasonId === seasonId)
          .map((d) => ({
            divisionId: d.id,
            promoteCount: d.promoteCount,
            relegateCount: d.relegateCount,
            activePlayerIds: d.members.map((m) => m.playerId),
            rows: (rowsByDivision.get(d.id) ?? []).map((r) => ({
              playerId: r.player.id,
              rank: r.rank ?? 0,
              wins: r.wins,
              draws: r.draws,
              losses: r.losses,
              points: r.points,
              played: r.played,
            })),
          })),
      ),
    ]),
  );
}

// Divisions per tier in the base season, top tier first (empty when there is none).
export async function loadPriorShape(): Promise<{ name: string; divisionCount: number }[]> {
  const season = await prisma.season.findFirst({
    where: BASE_SEASON_WHERE,
    orderBy: BASE_SEASON_ORDER,
    select: { divisions: { select: { tier: { select: { name: true, position: true } } } } },
  });
  return tierCounts((season?.divisions ?? []).map((d) => ({ tierName: d.tier.name, tierPosition: d.tier.position })));
}

// slots: the ladder to project onto. Omit it for the default ladder sized to the
// signup count; pass a draft's own slots to index that draft.
export async function loadContinuityPlacement(
  roundId: string,
  slots?: LadderSlot[],
): Promise<ContinuityResult | "NO_ROUND" | "NO_SEASON"> {
  const round = await prisma.signupRound.findUnique({
    where: { id: roundId },
    include: { signups: { where: { withdrawn: false }, orderBy: { signedUpAt: "asc" } } },
  });
  if (!round) return "NO_ROUND";

  // Base continuity on the CURRENT season — or, when none is active (e.g. right
  // after ending a season, before the next is activated), the MOST RECENTLY
  // ENDED season. That's still "the season players are returning from", so
  // returners keep their finish instead of every draft member showing as NEW.
  // `isActive` desc prefers a live season; `number` desc then picks the latest
  // ended one. A built-but-unactivated DRAFT (isActive:false, endedAt:null) is
  // NOT a valid base, so the OR requires it to be either active or ended.
  const activeSeason = await prisma.season.findFirst({
    where: BASE_SEASON_WHERE,
    orderBy: BASE_SEASON_ORDER,
    include: {
      divisions: {
        orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
        include: {
          tier: true,
          members: { where: { status: "ACTIVE" }, select: { playerId: true } },
        },
      },
    },
  });
  if (!activeSeason) return "NO_SEASON";

  // playerId -> active-season division index (0 = top).
  const divIndexByPlayer = new Map<string, number>();
  activeSeason.divisions.forEach((d, i) => d.members.forEach((m) => divIndexByPlayer.set(m.playerId, i)));

  // Build the NEXT season on Owen's fixed ladder (Legendary + Rare/Unc/Common,
  // sized to the signup count) — not the current season's shape. Map each active
  // division onto the ladder by tier + position, clamping extra divisions onto
  // the tier's last slot (e.g. an old Rare 6 → Owen Rare 5). This consolidates a
  // mismatched current structure into the clean ladder.
  // The ladder is the caller's slots (a chosen shape, or a draft's own divisions)
  // or, with none, the default ladder sized to the signup count. Index i of the
  // result is slot i.
  const owenDivs: LadderSlot[] =
    slots && slots.length > 0 ? [...slots] : slotsFromShape(owenLadder(round.signups.length));
  const owenIndexForActive = activeSeason.divisions.map((d) => slotForDivision(owenDivs, d.tier.name, d.groupNumber));

  // Everyone's finish in the base season.
  const finishByPlayer = (await loadSeasonFinishes([activeSeason.id])).get(activeSeason.id) ?? new Map<string, SeasonFinish>();

  const discordIds = round.signups.map((s) => s.discordId);
  const [players, nextSeason] = await Promise.all([
    prisma.player.findMany({
      where: { discordId: { in: discordIds } },
      select: { id: true, discordId: true, hiddenMmr: true, bannedAt: true, banLiftsAtSeasonNumber: true },
    }),
    nextSeasonNumber(),
  ]);
  const playerByDiscord = new Map(players.map((p) => [p.discordId, p]));
  // ALL snapshots (every BMP season), not just the latest — peak is per-season,
  // so the all-time peak = max peakMmr across all of them.
  const allSnaps = discordIds.length
    ? await prisma.playerMmrSnapshot.findMany({
        where: { discordId: { in: discordIds }, rankedMmr: { not: null } },
        orderBy: { capturedAt: "desc" },
        select: { discordId: true, rankedMmr: true, peakMmr: true },
      })
    : [];
  // Per player: current ranked MMR (latest snapshot) + all-time peak (max across seasons).
  const peakByDiscord = new Map<string, number>();
  const bmpByDiscord = new Map<string, number | null>();
  for (const s of allSnaps) {
    if (!bmpByDiscord.has(s.discordId)) {
      // First seen = latest (ordered desc) → current ranked MMR.
      bmpByDiscord.set(s.discordId, s.rankedMmr ?? s.peakMmr ?? null);
    }
    const prev = peakByDiscord.get(s.discordId) ?? 0;
    const cand = Math.max(s.peakMmr ?? 0, s.rankedMmr ?? 0);
    if (cand > prev) peakByDiscord.set(s.discordId, cand);
  }

  // One consistent MMR scale: stored hidden MMR, else BMP peak ×1.5.
  // Stored MMR, else BMP peak ×1.5, else the base seed (BMP base 200 × 1.5 = 300).
  const mmrOf = (discordId: string) => {
    const stored = playerByDiscord.get(discordId)?.hiddenMmr;
    if (stored != null) return stored;
    const peak = peakByDiscord.get(discordId);
    return peak ? Math.round(peak * 1.5) : 300;
  };

  // GAP RETURNERS: signups who are NOT in the active season but who played a
  // PRIOR one. Place them at their MOST RECENT division finish (however many
  // seasons back) so relegation sticks across a gap — buildOwenPlacement then
  // applies promotion/relegation from that finish just like a normal returner
  // (a bottom finisher comes back one division lower). Only runs if such players
  // exist, so a normal build pays nothing.
  // Anyone with ANY membership in the active season (incl. DROPPED) is NOT a gap
  // returner — the active season's divisions query is ACTIVE-only, so pull all
  // statuses here so a dropped-then-resigned player keeps their normal handling.
  const activeSeasonMembers = await prisma.divisionMember.findMany({
    where: { division: { seasonId: activeSeason.id } },
    select: { playerId: true },
  });
  const activePlayerIds = new Set(activeSeasonMembers.map((m) => m.playerId));
  const gapIds = [
    ...new Set(
      round.signups
        .map((s) => playerByDiscord.get(s.discordId)?.id)
        .filter((id): id is string => !!id && !activePlayerIds.has(id)),
    ),
  ];
  const gapReturner = new Map<string, { owenIndex: number; finish: SeasonFinish }>();
  if (gapIds.length) {
    // Their memberships across ENDED seasons, newest season first.
    const priorMemberships = await prisma.divisionMember.findMany({
      where: { playerId: { in: gapIds }, division: { season: { isActive: false, NOT: { id: activeSeason.id } } } },
      select: {
        playerId: true,
        division: { select: { id: true, seasonId: true, groupNumber: true, tier: { select: { name: true } }, season: { select: { number: true } } } },
      },
      orderBy: [{ division: { season: { number: "desc" } } }, { divisionId: "asc" }],
    });
    const lastDivByPlayer = new Map<string, { seasonId: string; divisionId: string; tierName: string; groupNumber: number }>();
    for (const m of priorMemberships) {
      if (lastDivByPlayer.has(m.playerId)) continue; // first seen = most recent (ordered desc)
      lastDivByPlayer.set(m.playerId, { seasonId: m.division.seasonId, divisionId: m.division.id, tierName: m.division.tier.name, groupNumber: m.division.groupNumber });
    }
    const oldFinishes = await loadSeasonFinishes([...new Set([...lastDivByPlayer.values()].map((d) => d.seasonId))]);
    for (const [pid, last] of lastDivByPlayer) {
      const found = oldFinishes.get(last.seasonId)?.get(pid);
      gapReturner.set(pid, {
        owenIndex: slotForDivision(owenDivs, last.tierName, last.groupNumber),
        // No active finish there (they dropped out): they hold that division.
        finish: found?.divisionId === last.divisionId ? found : HOLD,
      });
    }
  }

  const returners: ReturnerInput[] = [];
  const rookies: RookieInput[] = [];
  for (const s of round.signups) {
    const p = playerByDiscord.get(s.discordId);
    if (p && isActiveBan(p, nextSeason)) continue; // banned players are never projected / placed
    const activeIndex = p ? divIndexByPlayer.get(p.id) : undefined;
    const gap = p && activeIndex == null ? gapReturner.get(p.id) : undefined;
    if (p && activeIndex != null) {
      const finish = finishByPlayer.get(p.id) ?? HOLD;
      returners.push({
        discordId: s.discordId,
        displayName: s.displayName,
        mmr: mmrOf(s.discordId),
        // Their current division mapped onto Owen's ladder.
        divIndex: owenIndexForActive[activeIndex] ?? owenDivs.length - 1,
        standingRank: finish.standingRank,
        divSize: finish.divSize,
        promoteCount: finish.promoteCount,
        relegateCount: finish.relegateCount,
        standing: finish.standing,
        bmp: bmpByDiscord.get(s.discordId) ?? null,
      });
    } else if (gap) {
      // Gap returner: placed at their most recent division finish (relegation
      // from that finish is applied by buildOwenPlacement, same as a returner).
      returners.push({
        discordId: s.discordId,
        displayName: s.displayName,
        mmr: mmrOf(s.discordId),
        divIndex: gap.owenIndex,
        standingRank: gap.finish.standingRank,
        divSize: gap.finish.divSize,
        promoteCount: gap.finish.promoteCount,
        relegateCount: gap.finish.relegateCount,
        standing: gap.finish.standing,
        bmp: bmpByDiscord.get(s.discordId) ?? null,
      });
    } else {
      rookies.push({
        discordId: s.discordId,
        displayName: s.displayName,
        mmr: mmrOf(s.discordId),
        bmp: bmpByDiscord.get(s.discordId) ?? null,
      });
    }
  }

  // Configurable top fixed size; the rest split evenly.
  const rules = await getPlacementRules();
  const topTarget = rules.topFixedSize > 0 ? rules.topFixedSize : undefined;
  const reserved = topTarget ?? 0;
  const restDivs = Math.max(1, owenDivs.length - 1);
  const targetSize = Math.max(1, Math.ceil(Math.max(0, round.signups.length - reserved) / restDivs));
  const placed = buildOwenPlacement(owenDivs, returners, rookies, targetSize, { topTarget });

  return {
    divisions: placed,
    returnerCount: returners.length,
    rookieCount: rookies.length,
    basedOnSeason: formatSeasonLabel(activeSeason),
  };
}

export interface DraftDivisionRow {
  id: string;
  name: string;
  tierName: string;
  tierPosition: number;
  groupNumber: number;
  memberCount: number;
}

// A draft's divisions in ladder order (tier position, then group number).
export async function loadDraftDivisions(seasonId: string): Promise<DraftDivisionRow[]> {
  const divisions = await prisma.division.findMany({
    where: { seasonId },
    orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
    select: {
      id: true,
      name: true,
      groupNumber: true,
      tier: { select: { name: true, position: true } },
      _count: { select: { members: true } },
    },
  });
  return divisions.map((d) => ({
    id: d.id,
    name: d.name,
    tierName: d.tier.name,
    tierPosition: d.tier.position,
    groupNumber: d.groupNumber,
    memberCount: d._count.members,
  }));
}

// People in the draft who have no signup row in this round (added by hand) and
// the seat each keeps in a new layout. The re-lay uses the same pure function.
export async function loadHandAddedMembers(
  roundId: string,
  seasonId: string,
  slots: LadderSlot[],
): Promise<CarriedMember[]> {
  const [signups, members, nextSeason] = await Promise.all([
    prisma.signup.findMany({ where: { roundId }, select: { discordId: true } }),
    prisma.divisionMember.findMany({
      where: { seasonId, status: "ACTIVE" },
      select: {
        player: { select: { discordId: true, displayName: true, bannedAt: true, banLiftsAtSeasonNumber: true } },
        division: { select: { groupNumber: true, tier: { select: { name: true } } } },
      },
    }),
    nextSeasonNumber(),
  ]);
  return carryOverMembers({
    oldMembers: members.map((m) => ({
      discordId: m.player.discordId,
      displayName: m.player.displayName,
      banned: isActiveBan(m.player, nextSeason),
      tierName: m.division.tier.name,
      groupNumber: m.division.groupNumber,
    })),
    signupDiscordIds: signups.map((s) => s.discordId),
    slots,
  });
}
