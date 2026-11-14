import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { formatDivisionName, nextDivisionGroupNumber } from "./format-season";

describe("nextDivisionGroupNumber", () => {
  it.each([
    { taken: [], expected: 1, why: "empty tier starts at 1" },
    { taken: [1, 2, 3], expected: 4, why: "no gap appends" },
    { taken: [1, 2, 4, 5], expected: 3, why: "deleted Common 3 comes back as 3, not 6" },
    { taken: [2, 3], expected: 1, why: "gap at the front is filled first" },
    { taken: [4, 2, 1], expected: 3, why: "order of the input does not matter" },
  ])("$why", ({ taken, expected }) => {
    expect(nextDivisionGroupNumber(taken)).toBe(expected);
  });

  it("never returns a taken number and never skips a free one", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 30 }), { maxLength: 30 }), (taken) => {
        const n = nextDivisionGroupNumber(taken);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(taken).not.toContain(n);
        for (let k = 1; k < n; k++) expect(taken).toContain(k);
      }),
    );
  });
});

describe("formatDivisionName", () => {
  it("names a re-added division canonically", () => {
    expect(formatDivisionName("Common", 3, 5)).toBe("Common 3");
    expect(formatDivisionName("Legendary", 1, 1)).toBe("Legendary");
  });
});
