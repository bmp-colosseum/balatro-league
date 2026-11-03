import { describe, it, expect } from "vitest";
import { isDiscordGoneError, isUnknownMessageError } from "./discord-gone.js";

describe("discord gone-error classifiers", () => {
  it.each<[string, unknown, boolean, boolean]>([
    ["unknown message", { code: 10008 }, true, true],
    ["unknown channel", { code: 10003 }, true, false],
    ["missing permissions", { code: 50013 }, false, false],
    ["rate limit style error", { code: 429 }, false, false],
    ["string code", { code: "10008" }, false, false],
    ["plain Error", new Error("boom"), false, false],
    ["null", null, false, false],
    ["undefined", undefined, false, false],
    ["a string", "10008", false, false],
  ])("%s", (_n, err, gone, unknownMessage) => {
    expect(isDiscordGoneError(err)).toBe(gone);
    expect(isUnknownMessageError(err)).toBe(unknownMessage);
  });
});
