// Tests for the move service through its injected `db` seam, using a small
// in-memory fake that implements only the Prisma calls the service makes and
// rolls back on a throw like a real transaction. (The embedded-Postgres suite
// under src/ cannot import web/lib: the integration config has no "@" alias.)

import { describe, it, expect } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { moveMembersToDivision, moveMemberToPosition } from "./move-division-members.js";

interface SeasonRow { id: string; isActive: boolean; endedAt: Date | null }
interface DivRow { id: string; seasonId: string; name: string; tierPos: number; groupNumber: number; discordRoleId: string | null }
interface MemberRow {
  id: string;
  seasonId: string;
  divisionId: string;
  playerId: string;
  draftOrder: number;
  joinedAt: Date;
  status: string;
  seedRank: number | null;
}
interface State {
  seasons: SeasonRow[];
  divisions: DivRow[];
  members: MemberRow[];
  matchDivisionIds: string[];
}

function makeDb(state: State): PrismaClient {
  const memberView = (m: MemberRow) => ({
    ...m,
    player: { displayName: `Name ${m.playerId}`, discordId: `d-${m.playerId}` },
    division: state.divisions.find((d) => d.id === m.divisionId)!,
  });
  const tx = {
    season: {
      updateMany: async (a: { where: { id: string; isActive: boolean; endedAt: null } }) => {
        const n = state.seasons.filter((s) => s.id === a.where.id && s.isActive === a.where.isActive && s.endedAt === null).length;
        return { count: n };
      },
      findUnique: async (a: { where: { id: string } }) => state.seasons.find((s) => s.id === a.where.id) ?? null,
    },
    division: {
      findFirst: async (a: { where: { id: string; seasonId: string } }) =>
        state.divisions.find((d) => d.id === a.where.id && d.seasonId === a.where.seasonId) ?? null,
      findMany: async (a: { where: { seasonId: string } }) =>
        state.divisions
          .filter((d) => d.seasonId === a.where.seasonId)
          .sort((x, y) => x.tierPos - y.tierPos || x.groupNumber - y.groupNumber),
    },
    match: {
      count: async (a: { where: { division: { seasonId: string } } }) => {
        const ids = new Set(state.divisions.filter((d) => d.seasonId === a.where.division.seasonId).map((d) => d.id));
        return state.matchDivisionIds.filter((id) => ids.has(id)).length;
      },
    },
    divisionMember: {
      findMany: async (a: { where: { seasonId: string; divisionId?: string; OR?: Array<{ playerId?: { in: string[] }; divisionId?: string }> } }) =>
        state.members
          .filter((m) => m.seasonId === a.where.seasonId)
          .filter((m) => (a.where.divisionId ? m.divisionId === a.where.divisionId : true))
          .filter((m) =>
            a.where.OR
              ? a.where.OR.some((c) => (c.playerId ? c.playerId.in.includes(m.playerId) : false) || (c.divisionId ? m.divisionId === c.divisionId : false))
              : true,
          )
          .map(memberView),
      findFirst: async (a: { where: { seasonId: string; playerId: string } }) => {
        const m = state.members.find((x) => x.seasonId === a.where.seasonId && x.playerId === a.where.playerId);
        return m ? memberView(m) : null;
      },
      updateMany: async (a: { where: { id: string; divisionId: string }; data: { divisionId?: string; draftOrder?: number } }) => {
        const m = state.members.find((x) => x.id === a.where.id && x.divisionId === a.where.divisionId);
        if (!m) return { count: 0 };
        if (a.data.divisionId !== undefined) m.divisionId = a.data.divisionId;
        if (a.data.draftOrder !== undefined) m.draftOrder = a.data.draftOrder;
        return { count: 1 };
      },
    },
  };
  const db = {
    $transaction: async <T,>(fn: (t: typeof tx) => Promise<T>): Promise<T> => {
      const snapshot = state.members.map((m) => ({ ...m }));
      try {
        return await fn(tx);
      } catch (err) {
        state.members = snapshot;
        throw err;
      }
    },
  };
  return db as unknown as PrismaClient;
}

function seed(overrides: Partial<SeasonRow> = {}, matches: string[] = []): State {
  const mem = (id: string, div: string, order: number, seed: number): MemberRow => ({
    id: `m-${id}`,
    seasonId: "S",
    divisionId: div,
    playerId: id,
    draftOrder: order,
    joinedAt: new Date(2026, 0, 1, 0, 0, order),
    status: "ACTIVE",
    seedRank: seed,
  });
  return {
    seasons: [{ id: "S", isActive: false, endedAt: null, ...overrides }],
    divisions: [
      { id: "A", seasonId: "S", name: "Rare 1", tierPos: 1, groupNumber: 1, discordRoleId: null },
      { id: "B", seasonId: "S", name: "Common 1", tierPos: 2, groupNumber: 1, discordRoleId: null },
      { id: "C", seasonId: "S", name: "Common 2", tierPos: 2, groupNumber: 2, discordRoleId: null },
    ],
    members: [mem("a1", "A", 0, 11), mem("a2", "A", 1, 12), mem("b1", "B", 0, 21), mem("b2", "B", 1, 22), mem("c1", "C", 0, 31)],
    matchDivisionIds: matches,
  };
}

const snap = (s: State) => JSON.stringify(s.members);

describe("moveMembersToDivision", () => {
  it("moves several players to the end, keeping seedRank, status and relative order", async () => {
    const st = seed();
    const res = await moveMembersToDivision({ seasonId: "S", playerIds: ["c1", "a2", "a1"], targetDivisionId: "B" }, makeDb(st));
    expect(res.ok).toBe(true);
    const inB = st.members.filter((m) => m.divisionId === "B").sort((x, y) => x.draftOrder - y.draftOrder);
    expect(inB.map((m) => m.playerId)).toEqual(["b1", "b2", "a1", "a2", "c1"]);
    expect(inB.map((m) => m.draftOrder)).toEqual([0, 1, 2, 3, 4]);
    expect(inB.map((m) => m.seedRank)).toEqual([21, 22, 11, 12, 31]);
    expect(inB.every((m) => m.status === "ACTIVE")).toBe(true);
    expect(st.members.map((m) => m.id).sort()).toEqual(["m-a1", "m-a2", "m-b1", "m-b2", "m-c1"]);
  });

  it.each([
    ["a live season", { isActive: true }, [] as string[]],
    ["an ended season", { endedAt: new Date("2026-01-01") }, [] as string[]],
    ["a season with matches", {}, ["A"]],
  ])("refuses %s and changes nothing", async (_n, over, matches) => {
    const st = seed(over, matches);
    const before = snap(st);
    const res = await moveMembersToDivision({ seasonId: "S", playerIds: ["a1"], targetDivisionId: "B" }, makeDb(st));
    expect(res.ok).toBe(false);
    expect(snap(st)).toBe(before);
  });

  it("refuses an unknown player and changes nothing (all or nothing)", async () => {
    const st = seed();
    const before = snap(st);
    const res = await moveMembersToDivision({ seasonId: "S", playerIds: ["a1", "ghost"], targetDivisionId: "B" }, makeDb(st));
    expect(res.ok).toBe(false);
    expect(snap(st)).toBe(before);
  });

  it("refuses a target that is not in the season", async () => {
    const st = seed();
    const before = snap(st);
    const res = await moveMembersToDivision({ seasonId: "S", playerIds: ["a1"], targetDivisionId: "nope" }, makeDb(st));
    expect(res.ok).toBe(false);
    expect(snap(st)).toBe(before);
  });
});

describe("moveMemberToPosition", () => {
  it("updates the row in place across divisions and keeps seedRank", async () => {
    const st = seed();
    const res = await moveMemberToPosition({ seasonId: "S", playerId: "a1", targetDivisionId: "B", targetIndex: 1 }, makeDb(st));
    expect(res.ok).toBe(true);
    const inB = st.members.filter((m) => m.divisionId === "B").sort((x, y) => x.draftOrder - y.draftOrder);
    expect(inB.map((m) => m.playerId)).toEqual(["b1", "a1", "b2"]);
    expect(inB.find((m) => m.playerId === "a1")).toMatchObject({ id: "m-a1", seedRank: 11, status: "ACTIVE" });
  });

  it("reorders within a division", async () => {
    const st = seed();
    await moveMemberToPosition({ seasonId: "S", playerId: "b2", targetDivisionId: "B", targetIndex: 0 }, makeDb(st));
    const inB = st.members.filter((m) => m.divisionId === "B").sort((x, y) => x.draftOrder - y.draftOrder);
    expect(inB.map((m) => m.playerId)).toEqual(["b2", "b1"]);
  });

  it.each([
    ["a live season", { isActive: true }, [] as string[]],
    ["an ended season", { endedAt: new Date("2026-01-01") }, [] as string[]],
    ["a season with matches", {}, ["B"]],
  ])("refuses %s and changes nothing", async (_n, over, matches) => {
    const st = seed(over, matches);
    const before = snap(st);
    const res = await moveMemberToPosition({ seasonId: "S", playerId: "a1", targetDivisionId: "B", targetIndex: 0 }, makeDb(st));
    expect(res.ok).toBe(false);
    expect(snap(st)).toBe(before);
  });
});
