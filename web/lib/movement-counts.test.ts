import { describe, expect, test } from "vitest";
import { applyMovementCountsBySize, movementCountsForSize, type MovementCounts } from "./movement-counts";

describe("movementCountsForSize", () => {
  test.each([
    [0, 1],
    [1, 1],
    [4, 1],
    [8, 1],
    [9, 2],
    [12, 2],
  ])("%i active players -> %i up and %i down", (size, n) => {
    expect(movementCountsForSize(size)).toEqual({ promoteCount: n, relegateCount: n });
  });
});

describe("applyMovementCountsBySize", () => {
  test("sets each division of the season from its active size", async () => {
    const sizes = new Map([
      ["small", 6],
      ["edge", 8],
      ["big", 9],
    ]);
    const written = new Map<string, MovementCounts>();
    const seen: string[] = [];
    const db = {
      division: {
        findMany: async (args: { where: { seasonId: string } }) => {
          seen.push(args.where.seasonId);
          return [...sizes].map(([id, n]) => ({ id, _count: { members: n } }));
        },
        update: async (args: { where: { id: string }; data: MovementCounts }) => {
          written.set(args.where.id, args.data);
          return null;
        },
      },
    };

    await applyMovementCountsBySize("s1", db);

    expect(seen).toEqual(["s1"]);
    expect(Object.fromEntries(written)).toEqual({
      small: { promoteCount: 1, relegateCount: 1 },
      edge: { promoteCount: 1, relegateCount: 1 },
      big: { promoteCount: 2, relegateCount: 2 },
    });
  });
});
