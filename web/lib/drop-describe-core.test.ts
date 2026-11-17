import { describe, expect, test } from "vitest";
import { describeDrop, type DroppedSummary } from "./drop-describe-core";

const base: DroppedSummary = { name: "Lan", voided: 2, created: 1, moved: 0, told: 5, countBest: null };

describe("describeDrop", () => {
  test.each([
    {
      name: "no moves, no best-N",
      r: base,
      want: "Lan dropped, 2 unplayed matches voided, 1 new matchup drawn, 5 players told by DM.",
    },
    {
      name: "one move sits before the DM count",
      r: { ...base, moved: 1 },
      want: "Lan dropped, 2 unplayed matches voided, 1 new matchup drawn, 1 unplayed match moved, 5 players told by DM.",
    },
    {
      name: "two moves pluralise",
      r: { ...base, moved: 2 },
      want: "Lan dropped, 2 unplayed matches voided, 1 new matchup drawn, 2 unplayed matches moved, 5 players told by DM.",
    },
    {
      name: "no moves with best-N",
      r: { ...base, countBest: 3 },
      want: "Lan dropped, 2 unplayed matches voided, 1 new matchup drawn, 5 players told by DM, division now counts best 3.",
    },
    {
      name: "one move with best-N keeps best-N last",
      r: { ...base, moved: 1, countBest: 3 },
      want: "Lan dropped, 2 unplayed matches voided, 1 new matchup drawn, 1 unplayed match moved, 5 players told by DM, division now counts best 3.",
    },
    {
      name: "two moves with best-N, singulars elsewhere",
      r: { name: "Mo", voided: 1, created: 0, moved: 2, told: 1, countBest: 4 },
      want: "Mo dropped, 1 unplayed match voided, no new matchups, 2 unplayed matches moved, 1 player told by DM, division now counts best 4.",
    },
  ])("$name", ({ r, want }) => {
    expect(describeDrop(r)).toBe(want);
  });
});
