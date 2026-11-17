import { describe, expect, test } from "vitest";
import { applyRepair, moveGuardWhere, MoveGuardError, pairRows, type RepairTx } from "./repair-apply-core";

type Call = { op: "deleteMany" | "createMany"; arg: unknown };

function fakeTx(deleteCounts: number[], createCount?: number): { tx: RepairTx; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...deleteCounts];
  const tx: RepairTx = {
    match: {
      async deleteMany(arg) {
        calls.push({ op: "deleteMany", arg });
        return { count: queue.shift() ?? 0 };
      },
      async createMany(arg) {
        calls.push({ op: "createMany", arg });
        return { count: createCount ?? arg.data.length };
      },
    },
  };
  return { tx, calls };
}

describe("moveGuardWhere", () => {
  test("pins the exact guard shape", () => {
    expect(moveGuardWhere("d1", ["m1", "m2"])).toEqual({
      id: { in: ["m1", "m2"] },
      divisionId: "d1",
      format: "LEAGUE_BO2",
      status: "PENDING",
      gamesWonA: 0,
      gamesWonB: 0,
    });
  });
});

describe("applyRepair", () => {
  const repair = { pruneIds: ["p1"], moveIds: ["m1", "m2"], createPairs: [["a", "b"], ["c", "d"]] as [string, string][] };

  test("happy path prunes, deletes under the guard, then creates", async () => {
    const { tx, calls } = fakeTx([1, 2]);
    await applyRepair(tx, "d1", repair);
    expect(calls.map((c) => c.op)).toEqual(["deleteMany", "deleteMany", "createMany"]);
    expect(calls[0]!.arg).toEqual({ where: { id: { in: ["p1"] } } });
    expect(calls[1]!.arg).toEqual({ where: moveGuardWhere("d1", ["m1", "m2"]) });
    expect(calls[2]!.arg).toEqual({ data: pairRows("d1", repair.createPairs), skipDuplicates: true });
  });

  test("short guarded delete throws and creates nothing", async () => {
    const { tx, calls } = fakeTx([1, 1]);
    await expect(applyRepair(tx, "d1", repair)).rejects.toBeInstanceOf(MoveGuardError);
    expect(calls.filter((c) => c.op === "createMany")).toHaveLength(0);
  });

  test("created count mismatch throws", async () => {
    const { tx } = fakeTx([1, 2], 1);
    await expect(applyRepair(tx, "d1", repair)).rejects.toBeInstanceOf(MoveGuardError);
  });

  test("no prune and no creates skips those calls", async () => {
    const { tx, calls } = fakeTx([1]);
    await applyRepair(tx, "d1", { pruneIds: [], moveIds: ["m1"], createPairs: [] });
    expect(calls.map((c) => c.op)).toEqual(["deleteMany"]);
  });

  test("created rows are pre-created 0-0 PENDING LEAGUE_BO2", () => {
    expect(pairRows("d1", [["a", "b"]])).toEqual([
      { divisionId: "d1", playerAId: "a", playerBId: "b", format: "LEAGUE_BO2", status: "PENDING", gamesWonA: 0, gamesWonB: 0 },
    ]);
  });
});
