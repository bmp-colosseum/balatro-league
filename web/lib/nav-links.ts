// Single source of truth for navigation links, shared by the public nav
// (SiteNav), the admin nav (AdminNav), and the command palette -- so the
// three surfaces never drift (same labels, same destinations). Plain data,
// importable from both server components and the client palette.

export interface NavLink {
  href: string;
  label: string;
  exact?: boolean;
}

// Public primary nav -- shown to everyone. (Join / My profile / Admin are
// appended conditionally by SiteNav; they aren't part of the always-on set.)
// "Players" is a sign-in wall for a logged-out visitor (the page itself
// redirects to /auth/signin), so SiteNav drops it from the rendered nav for
// that audience -- it stays in this shared list since the command palette
// still offers it to everyone (clicking it bounces the same way the page
// always has). "Traits" isn't here at all: it's a cosmetic-badges page, not
// a primary-nav destination -- it's linked from the profile's Traits card
// instead (see ProfileView.tsx).
export const PRIMARY_LINKS: NavLink[] = [
  // "/" is the standings page now -- /standings is a permanent redirect to
  // it (web/app/standings/page.tsx), so the nav's own Standings link skips
  // straight to the canonical URL instead of bouncing through the redirect.
  { href: "/", label: "Standings" },
  { href: "/players", label: "Players" },
  { href: "/stats", label: "Stats" },
  { href: "/hall-of-fame", label: "Hall of Fame" },
  { href: "/seasons", label: "Seasons" },
  { href: "/how-it-works", label: "How it works" },
];

export interface AdminNavLink extends NavLink {
  devOpsOnly?: boolean;
  // Extra path prefixes that count as this link for the active-state check
  // (pages that pass a different activePath than their own href).
  alsoMatches?: string[];
  // The pages of a section. A section is a plain link in the top row that goes
  // to its first child the viewer may see, and its children show in a second
  // row while you are inside it. Never a dropdown. The section's own `href`
  // is the first child's href (the command palette and the active-state check
  // use the children, not the section).
  children?: AdminNavLink[];
}

// Six sections, flat: Home, Season, Matches, Messages, Settings, System.
// See web/lib/nav-active-core.ts for how the current page picks exactly one
// section and one child.
export const ADMIN_LINKS: AdminNavLink[] = [
  { href: "/admin", label: "Home", exact: true },
  {
    href: "/admin/season-tools",
    label: "Season",
    children: [
      { href: "/admin/season-tools", label: "Checklist" },
      { href: "/admin/signups", label: "Signups" },
      { href: "/admin/seasons", label: "Seasons" },
      { href: "/admin/divisions", label: "Divisions" },
      { href: "/admin/standings-preview", label: "Standings preview" },
    ],
  },
  {
    href: "/admin/matches",
    label: "Matches",
    children: [
      { href: "/admin/matches", label: "All matches" },
      { href: "/admin/schedule-audit", label: "Schedule check" },
      { href: "/admin/participation", label: "Participation" },
      { href: "/admin/whats-at-stake", label: "At stake" },
    ],
  },
  { href: "/admin/messages", label: "Messages", alsoMatches: ["/admin/transcripts"] },
  {
    href: "/admin/settings",
    label: "Settings",
    children: [
      { href: "/admin/settings", label: "Site settings", devOpsOnly: true },
      { href: "/admin/config", label: "Config" },
      { href: "/admin/traits", label: "Traits" },
      { href: "/admin/deck-bans", label: "Deck Bans" },
      { href: "/admin/avoided-pairs", label: "Avoided Pairs" },
      { href: "/admin/bans", label: "Bans" },
      { href: "/admin/mmr", label: "MMR" },
    ],
  },
  {
    href: "/admin/activity",
    label: "System",
    children: [
      { href: "/admin/activity", label: "Activity" },
      { href: "/admin/play-times", label: "Play times" },
      { href: "/admin/ops", label: "Ops", devOpsOnly: true },
      { href: "/admin/host", label: "Host" },
      { href: "/admin/roles", label: "Role check" },
      { href: "/admin/audit", label: "Admin log" },
      { href: "/admin/season-audit", label: "Season check" },
    ],
  },
];

// Where a top-row link goes: itself, or its first child the viewer may see.
export function sectionTarget(link: AdminNavLink, visible: (l: AdminNavLink) => boolean): string | null {
  if (!link.children || link.children.length === 0) return visible(link) ? link.href : null;
  return link.children.find(visible)?.href ?? null;
}
