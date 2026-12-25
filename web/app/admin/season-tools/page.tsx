import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { loadNewcomers } from "@/lib/loaders/newcomers";
import { loadSeasonSteps } from "@/lib/loaders/season-steps";
import { loadAutoSignupsStatus, formatAutoSignupsLine } from "@/lib/auto-signups";
import type { SeasonStep } from "@/lib/season-steps-core";
import { SiteNav } from "@/components/SiteNav";
import { AdminNav } from "@/components/AdminNav";
import { DiscordId } from "@/components/DiscordId";
import { ActionFlashForm } from "@/components/ActionFlashForm";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Button } from "@/components/ui/button";
import { previewOnboardingGuide, sendOnboardingGuideToAll } from "./actions";

export const dynamic = "force-dynamic";

// One step of the checklist. Done steps collapse to a single line, the current
// step is an accent card with its button, later steps are quiet one-liners
// that still link. Nothing here writes anything.
function StepRow({ step }: { step: SeasonStep }) {
  if (step.status === "current") {
    return (
      <div className="card card-accent" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="muted" style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
          Do this next
        </div>
        <strong style={{ fontSize: 16 }}>{step.title}</strong>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {step.detail}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 4 }}>
          <Button render={<Link href={step.href} />} nativeButton={false} className="h-11 px-5 text-sm">
            {step.actionLabel}
          </Button>
          {(step.extraLinks ?? []).map((l) => (
            <Link key={l.href} href={l.href} style={{ fontSize: 13 }}>
              {l.label}
            </Link>
          ))}
        </div>
      </div>
    );
  }
  const done = step.status === "done";
  return (
    <div
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: 44, padding: "2px 4px" }}
    >
      {done && <span className="pill" style={{ fontSize: 11 }}>done</span>}
      <Link href={step.href} style={{ color: done || step.status === "blocked" ? "var(--muted)" : undefined }}>
        {step.title}
      </Link>
      <span className="muted" style={{ fontSize: 12 }}>
        {step.detail}
      </span>
      {(step.extraLinks ?? []).map((l) => (
        <Link key={l.href} href={l.href} style={{ fontSize: 12 }}>
          {l.label}
        </Link>
      ))}
    </div>
  );
}

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 style={{ marginBottom: 8 }}>{title}</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{children}</div>
    </section>
  );
}

export default async function SeasonChecklistPage() {
  await requireAdmin();

  const [{ result }, newcomersData, autoSignups] = await Promise.all([
    loadSeasonSteps(),
    loadNewcomers(),
    loadAutoSignupsStatus(),
  ]);

  return (
    <>
      <SiteNav activePath="/admin" />
      <AdminNav activePath="/admin/season-tools" />
      <main>
        <h2>Season checklist</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          Where you are in the season, and what to do next. Each step opens the page that does the work.
        </p>

        <div
          style={{
            display: "grid",
            gap: 24,
            gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))",
            alignItems: "start",
          }}
        >
          <Column title="This season">
            {result.thisSeason.steps.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No season is running. Start the next one from the list on the right.
              </p>
            ) : (
              result.thisSeason.steps.map((s) => <StepRow key={s.key} step={s} />)
            )}
          </Column>
          <Column title="Next season">
            {result.nextSeason.steps.map((s) => (
              <StepRow key={s.key} step={s} />
            ))}
            <p className="muted" style={{ fontSize: 12, margin: "4px 4px 0" }}>
              Automatic signups: {formatAutoSignupsLine(autoSignups)}{" "}
              <Link href="/admin/config">Settings</Link>
            </p>
          </Column>
        </div>

        <h3 style={{ margin: "24px 0 8px" }}>New players</h3>
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong>First-timers this season</strong>
            <span className="pill" style={{ fontSize: 11 }}>
              {newcomersData.seasonNumber == null
                ? "no active season"
                : `${newcomersData.newcomers.length} new player${newcomersData.newcomers.length === 1 ? "" : "s"}`}
            </span>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "2px 0 8px" }}>
            Players whose first-ever season is this one. The guide explains how the league works,
            start to finish. Preview it yourself before sending it out.
          </p>
          {newcomersData.newcomers.length > 0 && (
            <ul style={{ margin: "0 0 10px", paddingLeft: 18, fontSize: 13 }}>
              {newcomersData.newcomers.map((n) => (
                <li key={n.playerId}>
                  {n.displayName} <DiscordId value={n.discordId} username={n.username} />
                  {n.alreadySentGuide && (
                    <span className="pill" style={{ fontSize: 10, marginLeft: 6, background: "rgba(46,204,113,0.18)", color: "var(--flash-success-text)" }}>
                      guide sent
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <ActionFlashForm action={previewOnboardingGuide}>
              <SubmitButton variant="secondary" pendingText="Sending...">
                Preview: DM the guide to me
              </SubmitButton>
            </ActionFlashForm>
            {newcomersData.newcomers.length > 0 && (
              <ActionFlashForm action={sendOnboardingGuideToAll}>
                <ConfirmButton
                  message={`Send the onboarding guide to all ${newcomersData.newcomers.length} new player(s)? Anyone already sent it is skipped.`}
                  variant="default"
                >
                  Send to all {newcomersData.newcomers.length} new player{newcomersData.newcomers.length === 1 ? "" : "s"}
                </ConfirmButton>
              </ActionFlashForm>
            )}
          </div>
        </div>

        <p className="muted" style={{ fontSize: 13, marginTop: 20 }}>
          Also useful: <Link href="/admin/play-times">Play times</Link>,{" "}
          <Link href="/hall-of-fame">Hall of Fame</Link>, <Link href="/admin/roles">Role check</Link>,{" "}
          <Link href="/admin/standings-preview">Standings preview</Link>,{" "}
          <Link href="/admin/season-audit">Season check</Link>.
        </p>
      </main>
    </>
  );
}
