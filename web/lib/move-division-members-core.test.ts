import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { planBulkMove, planPositionMove, describeMove, type PlanMember } from "./move-division-members-core.js";

const m = (playerId: string, divisionId: string, draftOrder: number, joinedAt = 0): PlanMember => ({
  playerId,
  divisionId,
  draftOrder,
  joinedAt,
});

describe("planBulkMove", () => {
  it("appends moved players after the existing target members, keeping their order", () => {
    const members = [m("a", "D1", 0), m("b", "D1", 1), m("c", "D1", 2), m("x", "T", 0), m("y", "T", 1)];
    const plan = planBulkMove(members, ["c", "a"], "T");
    expect(plan.moves).toEqual([
      { playerId: "a", fromDivisionId: "D1", draftOrder: 2 },
      { playerId: "c", fromDivisionId: "D1", draftOrder: 3 },
    ]);
    expect(plan.reorders).toEqual([]);
  });

  it("skips players already in the target", () => {
    const members = [m("a", "D1", 0), m("x", "T", 0)];
    const plan = planBulkMove(members, ["a", "x"], "T");
    expect(plan.skippedPlayerIds).toEqual(["x"]);
    expect(plan.moves.map((p) => p.playerId)).toEqual(["a"]);
  });

  it("does nothing for an empty selection", () => {
    const plan = planBulkMove([m("a", "D1", 0)], [], "T");
    expect(plan).toEqual({ moves: [], reorders: [], skippedPlayerIds: [], unknownPlayerIds: [] });
  });

  it("reports players that are not in the season", () => {
    const plan = planBulkMove([m("a", "D1", 0)], ["a", "ghost"], "T");
    expect(plan.unknownPlayerIds).toEqual(["ghost"]);
  });

  it("orders players from three divisions by division order then draftOrder", () => {
    const members = [m("a1", "A", 0), m("a2", "A", 1), m("b1", "B", 0), m("c1", "C", 0), m("c2", "C", 1)];
    const plan = planBulkMove(members, ["c2", "b1", "a2", "c1", "a1"], "T", ["C", "A", "B"]);
    expect(plan.moves.map((p) => p.playerId)).toEqual(["c1", "c2", "a1", "a2", "b1"]);
    expect(plan.moves.map((p) => p.draftOrder)).toEqual([0, 1, 2, 3, 4]);
  });

  it("closes gaps in the target order", () => {
    const members = [m("a", "D1", 0), m("x", "T", 5), m("y", "T", 9)];
    const plan = planBulkMove(members, ["a"], "T");
    expect(plan.reorders).toEqual([
      { playerId: "x", draftOrder: 0 },
      { playerId: "y", draftOrder: 1 },
    ]);
    expect(plan.moves[0]!.draftOrder).toBe(2);
  });

  it("breaks draftOrder ties by joinedAt then player id", () => {
    const members = [m("b", "T", 0, 5), m("a", "T", 0, 5), m("z", "T", 0, 1)];
    const plan = planBulkMove(members, [], "T");
    expect(plan.reorders).toEqual([
      { playerId: "a", draftOrder: 1 },
      { playerId: "b", draftOrder: 2 },
    ]);
  });

  it("property: nobody lost or duplicated, target ends 0..n-1", () => {
    const divs = ["A", "B", "C", "T"];
    const arb = fc
      .uniqueArray(fc.nat({ max: 60 }), { minLength: 0, maxLength: 30 })
      .chain((ids) =>
        fc.tuple(
          fc.constant(ids),
          fc.array(fc.constantFrom(...divs), { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.nat({ max: 5 }), { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.boolean(), { minLength: ids.length, maxLength: ids.length }),
        ),
      );
    fc.assert(
      fc.property(arb, ([ids, ds, orders, picks]) => {
        const members = ids.map((id, i) => m(`p${id}`, ds[i]!, orders[i]!, i));
        const selected = ids.filter((_, i) => picks[i]).map((id) => `p${id}`);
        const plan = planBulkMove(members, selected, "T");
        const moved = plan.moves.map((p) => p.playerId);
        expect(new Set(moved).size).toBe(moved.length);
        expect([...moved, ...plan.skippedPlayerIds].sort()).toEqual([...selected].sort());
        const finalOrder = new Map(members.map((x) => [x.playerId, { d: x.divisionId, o: x.draftOrder }]));
        for (const r of plan.reorders) finalOrder.set(r.playerId, { d: "T", o: r.draftOrder });
        for (const p of plan.moves) finalOrder.set(p.playerId, { d: "T", o: p.draftOrder });
        const target = [...finalOrder.values()].filter((v) => v.d === "T").map((v) => v.o).sort((a, b) => a - b);
        expect(target).toEqual(target.map((_, i) => i));
      }),
    );
  });
});

describe("planPositionMove", () => {
  it.each([
    [0, ["z", "a", "b"]],
    [1, ["a", "z", "b"]],
    [99, ["a", "b", "z"]],
    [-3, ["z", "a", "b"]],
  ])("index %i", (index, expected) => {
    expect(planPositionMove([m("a", "T", 0), m("b", "T", 1)], "z", index)).toEqual(expected);
  });
  it("ignores the mover if already present", () => {
    expect(planPositionMove([m("a", "T", 0), m("b", "T", 1)], "a", 1)).toEqual(["b", "a"]);
  });
});

describe("describeMove", () => {
  it.each([
    [1, "Moved 1 player to Common 4"],
    [6, "Moved 6 players to Common 4"],
  ])("%i", (n, text) => {
    expect(describeMove(n, "Common 4")).toBe(text);
  });
});
