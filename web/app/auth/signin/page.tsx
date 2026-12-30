import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { SiteNav } from "@/components/SiteNav";
import { Button } from "@/components/ui/button";
import { pathFromCallbackUrl, safeSignInRedirect } from "@/lib/signin-redirect";

// Noindex (SEO audit L5) -- an auth gateway, not content.
export const metadata = {
  title: "Sign in",
  robots: { index: false },
};

// Auth.js's default cookie name: with the prefix over https, without it on localhost.
async function failedSignInPath(): Promise<string | undefined> {
  const jar = await cookies();
  const cookie = jar.get("__Secure-authjs.callback-url") ?? jar.get("authjs.callback-url");
  return pathFromCallbackUrl(cookie?.value);
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; error?: string | string[] }>;
}) {
  const { from: rawFrom, error } = await searchParams;
  const from = Array.isArray(rawFrom) ? rawFrom[0] : rawFrom;
  const failed = Boolean(error);
  const redirectTo = safeSignInRedirect(from ?? (failed ? await failedSignInPath() : undefined));
  // The browser can repeat the return from Discord: one request signs the visitor in and the
  // repeat fails. If they are signed in after all, carry on.
  if (failed && (await auth())?.user) redirect(redirectTo);

  async function loginAction() {
    "use server";
    await signIn("discord", { redirectTo });
  }

  return (
    <>
      <SiteNav activePath="" />
      <main>
        <h1>Sign in with Discord</h1>
        {failed && (
          <div className="flash error" role="alert">
            Sign-in didn&apos;t go through. Please try again.
          </div>
        )}
        <div className="card">
          <p>
            Log in with Discord to view your profile, report results, and join signups.
          </p>
          {redirectTo !== "/me" && (
            <p className="muted" style={{ fontSize: 13 }}>
              You&apos;ll come back to <strong>{redirectTo}</strong> after signing in.
            </p>
          )}
          <form action={loginAction}>
            <Button type="submit" style={{ background: "var(--gold)", color: "var(--gold-ink)" }}>
              Sign in with Discord
            </Button>
          </form>
        </div>
      </main>
    </>
  );
}
