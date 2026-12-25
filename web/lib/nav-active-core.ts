// Pure core for the admin nav's "where am I" highlight: given the activePath a
// page passes to AdminNav, pick exactly ONE section (top row) and at most one
// child (second row). The longest matching href wins, matching on whole path
// segments so "/admin/season-tools" never lights up "/admin/seasons".

export interface ActiveNavLink {
  href: string;
  // Only the exact path matches (Home, so every other /admin/* page does not).
  exact?: boolean;
  // Extra prefixes that also count as this link.
  alsoMatches?: string[];
  children?: ActiveNavLink[];
}

export interface ActiveNav {
  section: string | null; // href of the section in the top row
  child: string | null; // href of the child in the second row
}

// Length of the best match of `path` against `prefix` (whole segments), or -1.
function matchLength(path: string, prefix: string, exact: boolean): number {
  if (path === prefix) return prefix.length;
  if (exact) return -1;
  return path.startsWith(prefix + "/") ? prefix.length : -1;
}

function linkScore(path: string, link: ActiveNavLink): number {
  const prefixes = [link.href, ...(link.alsoMatches ?? [])];
  return Math.max(...prefixes.map((p) => matchLength(path, p, link.exact === true)));
}

export function resolveActiveNav(activePath: string, links: ActiveNavLink[]): ActiveNav {
  // Strip a query or hash and a trailing slash so "/admin/matches/" still matches.
  const path = (activePath.split(/[?#]/)[0] ?? "").replace(/(.)\/+$/, "$1");
  let best: { score: number; section: string; child: string | null } | null = null;
  for (const section of links) {
    const candidates: { score: number; child: string | null }[] =
      section.children && section.children.length > 0
        ? section.children.map((c) => ({ score: linkScore(path, c), child: c.href }))
        : [{ score: linkScore(path, section), child: null }];
    for (const c of candidates) {
      if (c.score < 0) continue;
      // Strictly greater: on a tie the first section / child in nav order wins.
      if (!best || c.score > best.score) best = { score: c.score, section: section.href, child: c.child };
    }
  }
  return best ? { section: best.section, child: best.child } : { section: null, child: null };
}
