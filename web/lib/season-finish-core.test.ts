import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { seasonFinishes, type FinishDivision, type FinishRow } from "./season-finish-core";

const row = (playerId: string, rank: number, played = 3): FinishRow => ({
  playerId, rank, wins: 0, draws: 0, losses: 0, points: 0, played,
});

function division(id: string, size: number, up: number, down: number): FinishDivision {
  const ids = Array.from({ length: size }, (_, i) => `${id}-${i + 1}`);
  return {
    divisionId: id,
    promoteCount: up,
    relegateCount: down,
    activePlayerIds: ids,
    rows: ids.map((p, i) => row(p, i + 1)),
  };
}

describe("seasonFinishes", () => {
  it("never promotes from the season's first division or relegates from its last", () => {
    const f = seasonFinishes([division("a", 4, 2, 1), division("b", 9, 2, 1), division("c", 4, 1, 2)]);
    expect(f.get("a-1")).toMatchObject({ promoteCount: 0, relegateCount: 1 });
    expect(f.get("b-1")).toMatchObject({ promoteCount: 2, relegateCount: 1 });
    expect(f.get("c-4")).toMatchObject({ promoteCount: 1, relegateCount: 0 });
  });

  it("uses row position, not the shared rank, for players who tie", () => {
    const d = division("b", 4, 1, 1);
    const tied = { ...d, rows: [row("b-1", 1), row("b-2", 1), row("b-3", 3), row("b-4", 3)] };
    const f = seasonFinishes([division("a", 1, 1, 1), tied, division("c", 1, 1, 1)]);
    expect(["b-1", "b-2", "b-3", "b-4"].map((p) => f.get(p)?.standingRank)).toEqual([1, 2, 3, 4]);
    expect(f.get("b-4")?.standing?.rank).toBe(3);
  });

  it("skips dropped players when counting positions", () => {
    const d = division("b", 4, 1, 1);
    const f = seasonFinishes([{ ...d, activePlayerIds: ["b-2", "b-3", "b-4"] }]);
    expect(f.has("b-1")).toBe(false);
    expect(f.get("b-2")).toMatchObject({ standingRank: 1, divSize: 3 });
    expect(f.get("b-4")).toMatchObject({ standingRank: 3, divSize: 3 });
  });

  it("holds a player with no games, even in a tiny division", () => {
    const d = division("b", 2, 2, 2);
    const f = seasonFinishes([division("a", 1, 1, 1), { ...d, rows: [row("b-1", 1), row("b-2", 2, 0)] }, division("c", 1, 1, 1)]);
    expect(f.get("b-2")).toMatchObject({ promoteCount: 0, relegateCount: 0, standing: null });
  });

  it("gives every active player exactly one finish", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(12), fc.nat(3), fc.nat(3)), { maxLength: 8 }), (specs) => {
        const divs = specs.map(([size, up, down], i) => division(`d${i}`, size, up, down));
        const f = seasonFinishes(divs);
        expect([...f.keys()].sort()).toEqual(divs.flatMap((d) => [...d.activePlayerIds]).sort());
      }),
    );
  });
});
