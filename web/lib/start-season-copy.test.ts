import { describe, expect, it } from "vitest";
import { startSeasonConfirm } from "./start-season-copy";

describe("startSeasonConfirm", () => {
  it("warns that the running season loses its final placements", () => {
    const text = startSeasonConfirm("Season 12");
    expect(text).toContain("Season 12 is still running");
    expect(text).toContain("without saving final placements");
  });
  it("says nothing about another season when none is running", () => {
    expect(startSeasonConfirm(null)).not.toContain("still running");
  });
});
