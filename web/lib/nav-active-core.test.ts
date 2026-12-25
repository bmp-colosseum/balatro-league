import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { resolveActiveNav, type ActiveNavLink } from "./nav-active-core.js";
import { ADMIN_LINKS, sectionTarget } from "./nav-links.js";

const HOME = "/admin";
const SEASON = "/admin/season-tools";
const MATCHES = "/admin/matches";
const MESSAGES = "/admin/messages";
const SETTINGS = "/admin/settings";
const SYSTEM = "/admin/activity";

// Every activePath value any page passes to <AdminNav activePath=...> (grep of
// web/app/admin), with the section and child it must light up.
const PAGE_PATHS: { path: string; section: string; child: string | null }[] = [
  { path: "/admin", section: HOME, child: null },
  { path: "/admin/activity", section: SYSTEM, child: "/admin/activity" },
  { path: "/admin/audit", section: SYSTEM, child: "/admin/audit" },
  { path: "/admin/avoided-pairs", section: SETTINGS, child: "/admin/avoided-pairs" },
  { path: "/admin/bans", section: SETTINGS, child: "/admin/bans" },
  { path: "/admin/config", section: SETTINGS, child: "/admin/config" },
  { path: "/admin/deck-bans", section: SETTINGS, child: "/admin/deck-bans" },
  { path: "/admin/divisions", section: SEASON, child: "/admin/divisions" },
  { path: "/admin/host", section: SYSTEM, child: "/admin/host" },
  { path: "/admin/matches", section: MATCHES, child: "/admin/matches" },
  { path: "/admin/messages", section: MESSAGES, child: null },
  { path: "/admin/mmr", section: SETTINGS, child: "/admin/mmr" },
  { path: "/admin/ops", section: SYSTEM, child: "/admin/ops" },
  { path: "/admin/participation", section: MATCHES, child: "/admin/participation" },
  { path: "/admin/play-times", section: SYSTEM, child: "/admin/play-times" },
  { path: "/admin/roles", section: SYSTEM, child: "/admin/roles" },
  { path: "/admin/schedule-audit", section: MATCHES, child: "/admin/schedule-audit" },
  { path: "/admin/season-audit", section: SYSTEM, child: "/admin/season-audit" },
  { path: "/admin/season-tools", section: SEASON, child: "/admin/season-tools" },
  { path: "/admin/seasons", section: SEASON, child: "/admin/seasons" },
  { path: "/admin/settings", section: SETTINGS, child: "/admin/settings" },
  { path: "/admin/signups", section: SEASON, child: "/admin/signups" },
  { path: "/admin/standings-preview", section: SEASON, child: "/admin/standings-preview" },
  { path: "/admin/traits", section: SETTINGS, child: "/admin/traits" },
  { path: "/admin/transcripts", section: MESSAGES, child: null },
  { path: "/admin/whats-at-stake", section: MATCHES, child: "/admin/whats-at-stake" },
];

describe("resolveActiveNav on the real admin links", () => {
  it.each(PAGE_PATHS)("$path lights up $section / $child", ({ path, section, child }) => {
    expect(resolveActiveNav(path, ADMIN_LINKS)).toEqual({ section, child });
  });

  it.each([
    { path: "/admin/seasons/abc/end", section: SEASON, child: "/admin/seasons" },
    { path: "/admin/seasons/templates", section: SEASON, child: "/admin/seasons" },
    { path: "/admin/signups/r1/preview", section: SEASON, child: "/admin/signups" },
    { path: "/admin/divisions/d1/drop/p1", section: SEASON, child: "/admin/divisions" },
    { path: "/admin/matches/m1", section: MATCHES, child: "/admin/matches" },
    { path: "/admin/transcripts/t1", section: MESSAGES, child: null },
    { path: "/admin/matches/", section: MATCHES, child: "/admin/matches" },
    { path: "/admin/matches?status=pending", section: MATCHES, child: "/admin/matches" },
  ])("sub-page $path", ({ path, section, child }) => {
    expect(resolveActiveNav(path, ADMIN_LINKS)).toEqual({ section, child });
  });

  it("season-tools never lights up Seasons, and seasons never lights up the checklist", () => {
    expect(resolveActiveNav("/admin/season-tools", ADMIN_LINKS).child).toBe("/admin/season-tools");
    expect(resolveActiveNav("/admin/seasons", ADMIN_LINKS).child).toBe("/admin/seasons");
  });

  it("an unknown page lights nothing up", () => {
    expect(resolveActiveNav("/admin/nope", ADMIN_LINKS)).toEqual({ section: null, child: null });
    expect(resolveActiveNav("/somewhere", ADMIN_LINKS)).toEqual({ section: null, child: null });
  });

  it("Home is exact: no other admin page lights it", () => {
    for (const p of PAGE_PATHS.filter((x) => x.path !== "/admin")) {
      expect(resolveActiveNav(p.path, ADMIN_LINKS).section).not.toBe(HOME);
    }
  });
});

describe("resolveActiveNav rules", () => {
  const links: ActiveNavLink[] = [
    {
      href: "/a",
      children: [
        { href: "/a/x" },
        { href: "/a/x/deep" },
      ],
    },
    { href: "/b", alsoMatches: ["/c"] },
  ];

  it("longest matching href wins", () => {
    expect(resolveActiveNav("/a/x/deep/more", links)).toEqual({ section: "/a", child: "/a/x/deep" });
    expect(resolveActiveNav("/a/x/other", links)).toEqual({ section: "/a", child: "/a/x" });
  });

  it("matches whole segments only", () => {
    expect(resolveActiveNav("/a/xy", links)).toEqual({ section: null, child: null });
  });

  it("alsoMatches counts for a plain link", () => {
    expect(resolveActiveNav("/c/1", links)).toEqual({ section: "/b", child: null });
  });

  it("on a tie the first in nav order wins", () => {
    const tie: ActiveNavLink[] = [{ href: "/z" }, { href: "/z" }];
    expect(resolveActiveNav("/z", tie).section).toBe("/z");
  });

  it("never returns more than one section and one child, and they belong together", () => {
    const segment = fc.constantFrom("admin", "seasons", "season-tools", "signups", "matches", "x", "settings", "activity");
    fc.assert(
      fc.property(fc.array(segment, { minLength: 0, maxLength: 4 }), (segs) => {
        const path = "/" + segs.join("/");
        const r = resolveActiveNav(path, ADMIN_LINKS);
        if (r.section === null) {
          expect(r.child).toBeNull();
          return;
        }
        const sec = ADMIN_LINKS.find((l) => l.href === r.section);
        expect(sec).toBeDefined();
        if (r.child !== null) expect((sec?.children ?? []).some((c) => c.href === r.child)).toBe(true);
      }),
    );
  });
});

describe("admin links shape", () => {
  it("has the six sections in order, with no nested sections", () => {
    expect(ADMIN_LINKS.map((l) => l.label)).toEqual(["Home", "Season", "Matches", "Messages", "Settings", "System"]);
    for (const l of ADMIN_LINKS) for (const c of l.children ?? []) expect(c.children).toBeUndefined();
  });

  it("every section's own href is its first child's href", () => {
    for (const l of ADMIN_LINKS) if (l.children) expect(l.href).toBe(l.children[0]?.href);
  });

  it("keeps every old admin page reachable, plus signups, seasons and standings preview", () => {
    const hrefs = new Set(ADMIN_LINKS.flatMap((l) => [l.href, ...(l.children ?? []).map((c) => c.href)]));
    for (const h of [
      "/admin", "/admin/matches", "/admin/divisions", "/admin/schedule-audit", "/admin/participation",
      "/admin/whats-at-stake", "/admin/messages", "/admin/season-tools", "/admin/settings", "/admin/config",
      "/admin/traits", "/admin/deck-bans", "/admin/avoided-pairs", "/admin/bans", "/admin/mmr",
      "/admin/activity", "/admin/play-times", "/admin/ops", "/admin/host", "/admin/roles", "/admin/audit",
      "/admin/season-audit", "/admin/signups", "/admin/seasons", "/admin/standings-preview",
    ]) expect(hrefs.has(h), h).toBe(true);
  });

  it("a child href appears once across the whole nav", () => {
    const all = ADMIN_LINKS.flatMap((l) => (l.children ?? []).map((c) => c.href));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("sectionTarget", () => {
  it("goes to the first child the viewer may see", () => {
    const settings = ADMIN_LINKS.find((l) => l.label === "Settings");
    expect(settings).toBeDefined();
    if (!settings) return;
    expect(sectionTarget(settings, () => true)).toBe("/admin/settings");
    expect(sectionTarget(settings, (l) => !l.devOpsOnly)).toBe("/admin/config");
  });

  it("a plain link goes to itself, and null when hidden", () => {
    const messages = ADMIN_LINKS.find((l) => l.label === "Messages");
    if (!messages) throw new Error("missing Messages");
    expect(sectionTarget(messages, () => true)).toBe("/admin/messages");
    expect(sectionTarget(messages, () => false)).toBeNull();
  });
});
