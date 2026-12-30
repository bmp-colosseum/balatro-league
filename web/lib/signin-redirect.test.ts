import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { pathFromCallbackUrl, safeSignInRedirect } from "./signin-redirect.js";

describe("safeSignInRedirect", () => {
  it("passes through a same-origin relative path", () => {
    expect(safeSignInRedirect("/report")).toBe("/report");
    expect(safeSignInRedirect("/players")).toBe("/players");
    expect(safeSignInRedirect("/divisions/abc123")).toBe("/divisions/abc123");
  });

  it("falls back to /me when from is missing or empty", () => {
    expect(safeSignInRedirect(undefined)).toBe("/me");
    expect(safeSignInRedirect(null)).toBe("/me");
    expect(safeSignInRedirect("")).toBe("/me");
  });

  it("honors a custom fallback", () => {
    expect(safeSignInRedirect(undefined, "/standings")).toBe("/standings");
  });

  it.each([
    "https://evil.com",
    "http://evil.com/phish",
    "//evil.com",
    "/\\evil.com",
    "evil.com",
    "me",
    " /me",
    "/me ",
    "/me\nhttp://evil.com",
  ])("rejects an unsafe target: %s", (from) => {
    expect(safeSignInRedirect(from)).toBe("/me");
  });

  it("never returns a value that doesn't start with exactly one leading slash (no open redirect)", () => {
    fc.assert(
      fc.property(fc.string(), (from) => {
        const result = safeSignInRedirect(from);
        expect(result === "/me" || (result.startsWith("/") && !result.startsWith("//"))).toBe(true);
      }),
    );
  });

  it("is idempotent -- re-validating its own output returns the same path", () => {
    fc.assert(
      fc.property(fc.webPath(), (from) => {
        const once = safeSignInRedirect(from);
        const twice = safeSignInRedirect(once);
        expect(twice).toBe(once);
      }),
    );
  });
});

describe("pathFromCallbackUrl", () => {
  it.each<[string, string | undefined, string | undefined]>([
    ["a full url", "https://league.bmpcolosseum.com/report", "/report"],
    ["keeps the query", "https://x.test/players?q=a", "/players?q=a"],
    ["missing", undefined, undefined],
    ["not a url", "/report", undefined],
    ["another scheme", "javascript:alert(1)", undefined],
    ["the sign-in page would loop", "https://x.test/auth/signin?error=Configuration", undefined],
    ["an encoded sign-in page", "https://x.test/%61uth/signin?error=x", undefined],
    ["a malformed escape", "https://x.test/%zz", undefined],
    ["an auth api route", "https://x.test/api/auth/error", undefined],
  ])("%s", (_label, raw, expected) => {
    expect(pathFromCallbackUrl(raw)).toBe(expected);
  });

  it("a double slash in the path is still refused by safeSignInRedirect", () => {
    expect(safeSignInRedirect(pathFromCallbackUrl("https://x.test//evil.com"))).toBe("/me");
  });
});
