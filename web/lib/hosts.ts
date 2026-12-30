// The one place the web app names its own production origins. Pure and
// zero-import: seo, the product switcher, the Tour profile links and the Discord
// message fallbacks all read these instead of repeating a host literal, so a
// future domain move is a one-file edit (guarded by hosts.test.ts).
//
// The bot (src/) is a separate package and keeps its own single constant in
// src/hosts.ts; web/lib/hosts.test.ts pins that the two agree.
//
// Env overrides (NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_TOUR_URL, NEXTAUTH_URL) stay
// with the callers; these are only the fallbacks used when no override is set.
// The League has a single canonical host and no www variant.

export const LEAGUE_HOST = "league.bmpcolosseum.com";
export const TOUR_HOST = "teamtour.bmpcolosseum.com";

export const LEAGUE_ORIGIN = `https://${LEAGUE_HOST}`;
export const TOUR_ORIGIN = `https://${TOUR_HOST}`;
