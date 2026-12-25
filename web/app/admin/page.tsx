import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { unreadDmCount } from "@/lib/loaders/dms";
import { loadSeasonSteps } from "@/lib/loaders/season-steps";
import { currentStep, needsAttention, type SeasonStep } from "@/lib/season-steps-core";
import { SiteNav } from "@/components/SiteNav";
import { AdminNav } from "@/components/AdminNav";
import { AdminFinder } from "@/components/AdminFinder";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

function NextStepCard({ label, step }: { label: string; step: SeasonStep }) {
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div className="muted" style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
        {label}
      </div>
      <strong style={{ fontSize: 16 }}>{step.title}</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {step.detail}
      </p>
      <div style={{ marginTop: 4 }}>
        <Button render={<Link href={step.href} />} nativeButton={false} className="h-11 px-5 text-sm">
          {step.actionLabel}
        </Button>
      </div>
      <Link href="/admin/season-tools" className="muted" style={{ fontSize: 12, display: "inline-flex", minHeight: 44, alignItems: "center" }}>
        See all steps
      </Link>
    </div>
  );
}

export default async function AdminHome() {
  await requireAdmin();
  const [{ input, result, stats, disputedMatches }, unreadDms] = await Promise.all([loadSeasonSteps(), unreadDmCount()]);

  const thisStep = currentStep(result.thisSeason);
  const nextStep = currentStep(result.nextSeason);
  const attention = needsAttention({
    disputedMatches,
    unreadDms,
    round: input.round,
    draft: input.draft,
  });

  const facts: string[] = [];
  if (stats.activeSeason && input.active) {
    facts.push(stats.activeSeason.name);
    facts.push(`${stats.activeSeason.divisionCount} division${stats.activeSeason.divisionCount === 1 ? "" : "s"}`);
    facts.push(`${input.active.matchesDone} of ${input.active.matchesTotal} matches done`);
  } else {
    facts.push("No active season");
  }
  facts.push(`${stats.totalPlayers} player${stats.totalPlayers === 1 ? "" : "s"}`);

  return (
    <>
      <SiteNav activePath="/admin" />
      <AdminNav activePath="/admin" />
      <main>
        <h2>Home</h2>

        <h3 style={{ marginBottom: 6 }}>Do this next</h3>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))" }}>
          {thisStep && <NextStepCard label="This season" step={thisStep} />}
          {nextStep && <NextStepCard label="Next season" step={nextStep} />}
        </div>

        <h3 style={{ margin: "20px 0 6px" }}>Needs attention</h3>
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {attention.length === 0 ? (
            <span className="muted">Nothing waiting on you.</span>
          ) : (
            attention.map((item) => (
              <div key={item.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: 44 }}>
                <span>{item.text}</span>
                <Link href={item.href} style={{ marginLeft: "auto" }}>
                  {item.actionLabel}
                </Link>
              </div>
            ))
          )}
        </div>

        <h3 style={{ margin: "20px 0 6px" }}>Find a player or division</h3>
        <AdminFinder />

        <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>
          {facts.join(", ")}
        </p>
      </main>
    </>
  );
}
