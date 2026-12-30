// Pure decision for where /auth/signin sends you after a successful Discord
// login. No imports -- the page passes in searchParams.from, this decides
// the safe redirect target, the page wires it into signIn()'s redirectTo.
//
// Only a same-origin, relative path is accepted (must start with exactly one
// "/", never "//" or "/\" -- both are protocol-relative / browser-normalized
// ways to point off-site, the classic open-redirect trick) so a crafted
// ?from= query param can never bounce a signed-in player to an attacker's
// domain. Anything else (missing, absolute URL, off-origin, malformed) falls
// back to the given default.

export function safeSignInRedirect(from: string | null | undefined, fallback = "/me"): string {
  if (!from) return fallback;
  if (from.length === 0) return fallback;
  if (!from.startsWith("/")) return fallback;
  if (from.startsWith("//")) return fallback;
  if (from.startsWith("/\\")) return fallback;
  // No embedded whitespace/control characters -- a same-origin path is one
  // token, never needs them.
  if (/[\s<>]/.test(from)) return fallback;
  return from;
}

/**
 * Where a FAILED sign-in was heading, from Auth.js's callback-url cookie (a full URL). Auth.js
 * redirects a failed return with only `?error=`, so the cookie is the only record. Auth pages are
 * dropped so a retry cannot loop. Pass the result through safeSignInRedirect.
 */
export function pathFromCallbackUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let url: URL;
  let decodedPath: string;
  try {
    url = new URL(raw);
    // Decoded, so an encoded "/%61uth/signin" is recognised too.
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (/^\/(api\/)?auth(\/|$)/.test(decodedPath)) return undefined;
  return `${url.pathname}${url.search}`;
}
