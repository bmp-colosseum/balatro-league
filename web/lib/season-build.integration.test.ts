// The web's season builds against a real Postgres: who moves up and down, and
// the up/down counts a built season is left with.

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "./prisma";
import { buildSeasonFromContinuity } from "./build-season-continuity";
import { buildSeasonFromRound } from "./build-season";
import { loadDivisionStandings } from "./standings-cache";

const actor = { discordId: "test", displayName: "test" };

beforeEach(async () => {
  await prisma.divisionStandings.deleteMany();
  await prisma.match.deleteMany();
  await prisma.divisionMember.deleteMany();
  await prisma.signup.deleteMany();
  await prisma.signupRound.deleteMany();
  await prisma.division.deleteMany();
  await prisma.tier.deleteMany();
  await prisma.season.deleteMany();
  await prisma.player.deleteMany();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

interface DivisionSpec {
  tier: string;
  players: string[];
  up: number;
  down: number;
  tieLastTwo?: boolean;
}

// An ended season where everyone beats everyone listed after them.
async function endedSeason(number: number, specs: DivisionSpec[]): Promise<Record<string, string>> {
  const season = await prisma.season.create({ data: { number, isActive: false, endedAt: new Date() } });
  const divisionIds: Record<string, string> = {};
  for (const [i, spec] of specs.entries()) {
    const tier = await prisma.tier.create({ data: { seasonId: season.id, position: i + 1, name: spec.tier } });
    const division = await prisma.division.create({
      data: {
        seasonId: season.id, tierId: tier.id, groupNumber: 1, name: `${spec.tier} 1`,
        promoteCount: spec.up, relegateCount: spec.down,
      },
    });
    divisionIds[spec.tier] = division.id;
    const ids: string[] = [];
    for (const discordId of spec.players) {
      const p = await prisma.player.create({ data: { discordId, displayName: discordId } });
      await prisma.divisionMember.create({
        data: { divisionId: division.id, seasonId: season.id, playerId: p.id, status: "ACTIVE" },
      });
      ids.push(p.id);
    }
    for (let a = 0; a < ids.length; a++) {
      for (let b = a + 1; b < ids.length; b++) {
        const draw = spec.tieLastTwo === true && a === ids.length - 2;
        const winner = ids[a]!;
        const [playerAId, playerBId] = [ids[a]!, ids[b]!].sort() as [string, string];
        await prisma.match.create({
          data: {
            divisionId: division.id, playerAId, playerBId, format: "LEAGUE_BO2", status: "CONFIRMED",
            gamesWonA: draw ? 1 : playerAId === winner ? 2 : 0,
            gamesWonB: draw ? 1 : playerBId === winner ? 2 : 0,
            winnerId: draw ? null : winner,
          },
        });
      }
    }
  }
  return divisionIds;
}

async function signupRound(discordIds: string[]): Promise<string> {
  const round = await prisma.signupRound.create({
    data: { name: "Round", guildId: "g", channelId: "c", messageId: "m", status: "CLOSED" },
  });
  await prisma.signup.createMany({
    data: discordIds.map((d) => ({ roundId: round.id, discordId: d, displayName: d })),
  });
  return round.id;
}

async function builtDivisions(seasonId: string) {
  const divisions = await prisma.division.findMany({
    where: { seasonId },
    orderBy: [{ tier: { position: "asc" } }, { groupNumber: "asc" }],
    include: { members: { include: { player: true } } },
  });
  return new Map(
    divisions.map((d) => [
      d.name,
      { up: d.promoteCount, down: d.relegateCount, players: d.members.map((m) => m.player.discordId).sort() },
    ]),
  );
}

describe("buildSeasonFromContinuity", () => {
  it("moves each division's own numbers in standings order, then sets counts by size", async () => {
    // g1..g3 last played in season 1, in a division that promotes nobody and relegates 1.
    await endedSeason(1, [
      { tier: "Legendary", players: ["old1"], up: 1, down: 1 },
      { tier: "Rare", players: names("g", 3), up: 0, down: 1 },
      { tier: "Common", players: ["old2"], up: 1, down: 1 },
    ]);
    const l = names("l", 4);
    const r = names("r", 9);
    const c = names("c", 8);
    const ids = await endedSeason(2, [
      { tier: "Legendary", players: l, up: 1, down: 1 },
      { tier: "Rare", players: r, up: 2, down: 1, tieLastTwo: true },
      { tier: "Common", players: c, up: 1, down: 1 },
    ]);
    const rareRows = await loadDivisionStandings(ids.Rare!);
    expect(rareRows[7]?.rank).toBe(rareRows[8]?.rank); // a genuine tie across the line
    const dropped = rareRows[8]!.player.discordId;
    const heldRare = r.slice(2).filter((p) => p !== dropped);

    const roundId = await signupRound([...l, ...r, ...c, ...names("g", 3)]);
    const result = await buildSeasonFromContinuity({
      roundId, moves: {}, actor,
      // One more Common than last season, so the old bottom division is no longer the bottom.
      shape: [
        { name: "Legendary", divisionCount: 1 },
        { name: "Rare", divisionCount: 1 },
        { name: "Common", divisionCount: 2 },
      ],
    });
    if (result === null || typeof result === "string") throw new Error(`build refused: ${String(result)}`);

    const built = await builtDivisions(result.seasonId);
    expect([...built.values()].map((d) => d.players)).toEqual([
      ["l1", "l2", "l3", "r1", "r2"].sort(),
      ["l4", "c1", "g1", "g2", ...heldRare].sort(),
      [...c.slice(1), dropped, "g3"].sort(),
      [],
    ]);
    expect([...built.values()].map((d) => [d.up, d.down])).toEqual([[1, 1], [2, 2], [2, 2], [1, 1]]);
  });
});

describe("buildSeasonFromRound", () => {
  it("leaves a 9-player division on 2/2 and an 8-player one on 1/1", async () => {
    const roundId = await signupRound(names("p", 17));
    const result = await buildSeasonFromRound({
      roundId, subtitle: null, actor,
      config: JSON.stringify([{ name: "Top", divisionCount: 1 }, { name: "Bottom", divisionCount: 1 }]),
    });
    const built = await builtDivisions(result!.seasonId);
    expect([...built.values()].map((d) => [d.players.length, d.up, d.down]).sort()).toEqual([[8, 1, 1], [9, 2, 2]]);
    expect((await prisma.signupRound.findUnique({ where: { id: roundId } }))?.status).toBe("BUILT");
  });
});
