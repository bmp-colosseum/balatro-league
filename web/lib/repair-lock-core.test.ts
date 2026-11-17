import { describe, expect, test } from "vitest";
import fc from "fast-check";
import type { ExistingMatch } from "./schedule";
import { planDivisionRepair } from "./drop-preview-core";
import { IN_SESSION_STATUS, lockInSessionMatches } from "./repair-lock-core";

const unplayed = (id: string, a: string, b: string): ExistingMatch => ({ id, playerAId: a, playerBId: b, status: "PENDING", gamesWonA: 0, gamesWonB: 0 });
const played = (id: string, a: string, b: string): ExistingMatch => ({ id, playerAId: a, playerBId: b, status: "CONFIRMED", gamesWonA: 1, gamesWonB: 1 });

// Remaining players b..f after z left. b and c already played each other, so the
// only way to make them whole is to move an unplayed match in the d-e-f triangle.
const members = ["b", "c", "d", "e", "f"];
const matches = (): ExistingMatch[] => [
  played("m-bc", "b", "c"),
  unplayed("m-bz", "b", "z"),
  unplayed("m-cz", "c", "z"),
  unplayed("m-de", "d", "e"),
  unplayed("m-df", "d", "f"),
  unplayed("m-ef", "e", "f"),
];

describe("lockInSessionMatches", () => {
  test("baseline: without a lock the planner moves a triangle match", () => {
    expect(planDivisionRepair(members, matches(), 2).moveIds).toEqual(["m-de"]);
  });

  test("a locked pair is never moved, in either pair order", () => {
    for (const pair of [["d", "e"], ["e", "d"]] as [string, string][]) {
      const plan = planDivisionRepair(members, lockInSessionMatches(matches(), members, [pair]), 2);
      expect(plan.moveIds).not.toContain("m-de");
      expect(plan.createPairs.some(([a, b]) => a === "d" && b === "e")).toBe(false);
    }
  });

  test("locking every movable match leaves nothing to move even though b and c stay short", () => {
    const locked = lockInSessionMatches(matches(), members, [["d", "e"], ["d", "f"], ["e", "f"]]);
    const plan = planDivisionRepair(members, locked, 2);
    expect(plan.moveIds).toEqual([]);
    expect(plan.short.map((s) => s.playerId)).toEqual(["b", "c"]);
  });

  test("pairs with the leaver are unaffected by a lock", () => {
    const out = lockInSessionMatches(matches(), members, [["b", "z"]]);
    expect(out).toEqual(matches());
  });

  test("played rows and non-listed rows are untouched; the locked row only changes status", () => {
    const out = lockInSessionMatches(matches(), members, [["d", "e"]]);
    expect(out.find((m) => m.id === "m-de")).toEqual({ ...unplayed("m-de", "d", "e"), status: IN_SESSION_STATUS });
    expect(out.filter((m) => m.id !== "m-de")).toEqual(matches().filter((m) => m.id !== "m-de"));
  });

  test("a locked row is not pruned when a member is dropped elsewhere", () => {
    const plan = planDivisionRepair(members, lockInSessionMatches(matches(), members, [["d", "e"]]), 2);
    expect(plan.pruneIds).not.toContain("m-de");
  });

  test("input is not mutated", () => {
    const input = matches();
    lockInSessionMatches(input, members, [["d", "e"]]);
    expect(input).toEqual(matches());
  });

  test("property: output differs from input only on locked unplayed member-member rows", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const rowArb = fc
      .record({
        i: fc.integer({ min: 0, max: 4 }),
        j: fc.integer({ min: 0, max: 4 }),
        played: fc.boolean(),
      })
      .filter((r) => r.i !== r.j)
      .map((r, n) => (r.played ? played(`m${n}`, ids[r.i]!, ids[r.j]!) : unplayed(`m${n}`, ids[r.i]!, ids[r.j]!)));
    fc.assert(
      fc.property(
        fc.array(rowArb, { maxLength: 8 }),
        fc.array(fc.tuple(fc.constantFrom(...ids), fc.constantFrom(...ids)), { maxLength: 5 }),
        fc.subarray(ids),
        (rows, pairs, mem) => {
          const rowsWithIds = rows.map((r, n) => ({ ...r, id: `r${n}` }));
          const out = lockInSessionMatches(rowsWithIds, mem, pairs);
          const lockedKeys = new Set(pairs.map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
          out.forEach((o, n) => {
            const before = rowsWithIds[n]!;
            const shouldLock =
              before.status === "PENDING" &&
              mem.includes(before.playerAId) &&
              mem.includes(before.playerBId) &&
              lockedKeys.has(before.playerAId < before.playerBId ? `${before.playerAId}|${before.playerBId}` : `${before.playerBId}|${before.playerAId}`);
            expect(o).toEqual(shouldLock ? { ...before, status: IN_SESSION_STATUS } : before);
          });
        },
      ),
    );
  });
});
