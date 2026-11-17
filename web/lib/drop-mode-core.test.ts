import { describe, expect, test } from "vitest";
import { formString, parseDropMode, type DropMode } from "./drop-mode-core";

const cases: { name: string; mode: string | null; refill: string | null; want: DropMode }[] = [
  { name: "no fields -> refill", mode: null, refill: null, want: "refill" },
  { name: "legacy refill yes", mode: null, refill: "yes", want: "refill" },
  { name: "legacy refill no", mode: null, refill: "no", want: "none" },
  { name: "legacy refill garbage -> refill", mode: null, refill: "maybe", want: "refill" },
  { name: "mode refill", mode: "refill", refill: null, want: "refill" },
  { name: "mode repair", mode: "repair", refill: null, want: "repair" },
  { name: "mode none", mode: "none", refill: null, want: "none" },
  { name: "valid mode beats legacy refill no", mode: "repair", refill: "no", want: "repair" },
  { name: "valid mode refill beats legacy no", mode: "refill", refill: "no", want: "refill" },
  { name: "valid mode none beats legacy yes", mode: "none", refill: "yes", want: "none" },
  { name: "invalid mode falls back to legacy no", mode: "bogus", refill: "no", want: "none" },
  { name: "invalid mode falls back to refill", mode: "bogus", refill: "yes", want: "refill" },
  { name: "empty mode falls back to legacy", mode: "", refill: "no", want: "none" },
  { name: "mode is case sensitive", mode: "Repair", refill: null, want: "refill" },
];

describe("formString", () => {
  test("keeps strings, nulls everything else", () => {
    expect(formString("x")).toBe("x");
    expect(formString(null)).toBeNull();
    expect(formString(new File([], "f"))).toBeNull();
  });
});

describe("parseDropMode", () => {
  test.each(cases)("$name", ({ mode, refill, want }) => {
    expect(parseDropMode(mode, refill)).toBe(want);
  });
});
