// The sign-in wiring: what auth.ts hands Auth.js, and what the page does with a failed return.
import { beforeEach, describe, expect, it, vi } from "vitest";

interface CapturedConfig {
  pages: { signIn: string; error: string };
  cookies: Record<string, { name: string; options: { domain?: string } }>;
}

const state = vi.hoisted(() => ({
  signedIn: false,
  jar: {} as Record<string, string>,
  config: undefined as unknown,
}));

vi.mock("next-auth", () => ({
  default: (config: unknown) => {
    state.config = config;
    return {
      handlers: {},
      signIn: vi.fn(),
      signOut: vi.fn(),
      auth: async () => (state.signedIn ? { user: { name: "x" } } : null),
    };
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name in state.jar ? { value: state.jar[name] } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/components/ui/button", () => ({ Button: () => null }));
vi.mock("@/components/SiteNav", () => ({ SiteNav: () => null }));
vi.mock("@/lib/discord", () => ({ fetchGuildMember: async () => null }));

const CALLBACK_COOKIE = "__Secure-authjs.callback-url";

async function load() {
  const page = (await import("@/app/auth/signin/page")).default;
  const raw = state.config;
  const config = (typeof raw === "function" ? () => (raw as () => unknown)() : () => raw) as () => CapturedConfig;
  return { page, config };
}

/** Where the visit ends: a redirect, or the form with or without the retry message. */
async function visit(query: Record<string, string>): Promise<string> {
  const { page } = await load();
  try {
    const html = JSON.stringify(await page({ searchParams: Promise.resolve(query) }));
    return html.includes("go through") ? "form with retry message" : "form";
  } catch (e) {
    return (e as Error).message;
  }
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("AUTH_COOKIE_DOMAIN", ".bmpcolosseum.com");
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("AUTH_MODE", "");
  state.signedIn = false;
  state.jar = {};
});

describe("sign-in wiring", () => {
  it("Auth.js sends failures to the sign-in page", async () => {
    const { config } = await load();
    expect(config().pages).toEqual({ signIn: "/auth/signin", error: "/auth/signin" });
  });

  it("the session cookie is the shared one and the flow cookies carry this site's names", async () => {
    const { config } = await load();
    const { cookies } = config();
    expect(cookies.sessionToken).toMatchObject({
      name: "__Secure-authjs.session-token",
      options: { domain: ".bmpcolosseum.com" },
    });
    expect(cookies.callbackUrl?.name).toBe(CALLBACK_COOKIE);
    expect(cookies.pkceCodeVerifier?.name).toBe("__Secure-authjs.pkce.code_verifier");
  });

  it("an ordinary visit shows the form, signed in or not", async () => {
    expect(await visit({})).toBe("form");
    state.signedIn = true;
    expect(await visit({})).toBe("form");
  });

  it("a failed return shows the retry message", async () => {
    expect(await visit({ error: "Configuration" })).toBe("form with retry message");
  });

  it.each<[string, string, string]>([
    ["the page they were heading for", "https://x.test/report?page=a", "redirect:/report?page=a"],
    ["a double-slash path is refused", "https://x.test//evil.com", "redirect:/me"],
    ["the sign-in page itself is refused", "https://x.test/auth/signin?error=x", "redirect:/me"],
  ])("signed in after all: %s", async (_label, cookie, expected) => {
    state.signedIn = true;
    state.jar = { [CALLBACK_COOKIE]: cookie };
    expect(await visit({ error: "Configuration" })).toBe(expected);
  });

  it("an off-site from is refused", async () => {
    state.signedIn = true;
    expect(await visit({ error: "x", from: "//evil.com" })).toBe("redirect:/me");
  });
});
