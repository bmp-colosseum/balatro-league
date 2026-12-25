// Secondary nav shown on /admin/* pages. Two flat rows, no dropdowns:
//   top row    Home, Season, Matches, Messages, Settings, System
//   second row the pages of the section you are in (only when it has any)
// A top-row link with children goes to its first child you may see. The
// highlight (one section, one child) comes from the pure resolveActiveNav.
// On a phone each row scrolls sideways inside its own strip (the page body
// never does) and every link is at least 44px tall, so every admin page is
// two taps away. Link definitions come from the shared nav-links module so
// the admin nav, public nav and command palette never drift. Async so it can
// hide devOps-only links from non-DevOps users.

import Link from "next/link";
import { auth } from "@/auth";
import { hasDevOpsBinding } from "@/lib/admin";
import { ADMIN_LINKS, sectionTarget, type AdminNavLink } from "@/lib/nav-links";
import { resolveActiveNav } from "@/lib/nav-active-core";
import { unreadDmCount } from "@/lib/loaders/dms";

async function canSeeDevOpsLinks(): Promise<boolean> {
  const session = await auth();
  const user = session?.user as { discordId?: string } | undefined;
  const isOwner =
    !!process.env.LEAGUE_OWNER_DISCORD_ID &&
    user?.discordId === process.env.LEAGUE_OWNER_DISCORD_ID;
  if (isOwner) return true;
  return hasDevOpsBinding();
}

const linkClass = (isActive: boolean) =>
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded px-2.5 py-1 text-[13px] transition-colors sm:min-h-0 " +
  (isActive ? "bg-[var(--bg)] text-[var(--accent-2-text)]" : "text-[var(--muted)] hover:text-foreground");

function DmBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      // text-white on --danger measured 2.10-3.82:1 (contrast audit,
      // 2026-10) -- --danger-ink is the dark-ink companion (same recipe as
      // --gold-ink/--admin-ink) that clears 4.5:1.
      className="ml-1.5 inline-flex items-center justify-center rounded-full px-1.5 text-[10px] font-semibold leading-4 text-[var(--danger-ink)]"
      style={{ background: "var(--danger)" }}
    >
      {count}
    </span>
  );
}

export async function AdminNav({ activePath }: { activePath: string }) {
  const [showDevOps, unreadDms] = await Promise.all([canSeeDevOpsLinks(), unreadDmCount()]);
  const visible = (l: AdminNavLink) => !l.devOpsOnly || showDevOps;
  const active = resolveActiveNav(activePath, ADMIN_LINKS);

  const topLinks = ADMIN_LINKS.map((link) => ({ link, target: sectionTarget(link, visible) })).filter(
    (x): x is { link: AdminNavLink; target: string } => x.target !== null,
  );
  const activeSection = ADMIN_LINKS.find((l) => l.href === active.section) ?? null;
  const secondRow = activeSection?.children?.filter(visible) ?? [];

  return (
    <div className="border-b border-border bg-secondary px-4 py-1 md:px-6">
      <nav
        aria-label="Admin sections"
        className="pixel mx-auto flex max-w-[1100px] items-center gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible md:gap-2"
      >
        {topLinks.map(({ link, target }) => (
          <Link
            key={link.href}
            href={target}
            aria-current={active.section === link.href ? "page" : undefined}
            className={linkClass(active.section === link.href)}
          >
            {link.label}
            {link.href === "/admin/messages" && <DmBadge count={unreadDms} />}
          </Link>
        ))}
      </nav>
      {secondRow.length > 0 && activeSection && (
        <nav
          aria-label={`${activeSection.label} pages`}
          className="mx-auto mt-0.5 flex max-w-[1100px] items-center gap-1 overflow-x-auto border-t border-border pt-0.5 sm:flex-wrap sm:overflow-visible md:gap-2"
        >
          {secondRow.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active.child === link.href ? "page" : undefined}
              className={linkClass(active.child === link.href)}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
