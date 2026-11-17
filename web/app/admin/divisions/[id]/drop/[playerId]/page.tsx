// Drop preview: what each way of dropping one player would do, shown before
// anything is written. Both drop entry points (the division members table and
// the profile admin card) link here, so the experience is identical. The drop
// buttons post to the existing dropDivisionMember action.

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { loadDropPreview } from "@/lib/loaders/drop-preview";
import type { DropOptionView } from "@/lib/drop-preview-view-core";
import { SiteNav } from "@/components/SiteNav";
import { AdminNav } from "@/components/AdminNav";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Input } from "@/components/ui/input";
import { dropDivisionMember } from "@/app/divisions/[id]/actions";

export const dynamic = "force-dynamic";

// Form values the action reads: `mode` (new) and the legacy `refill` flag.
const FORM_VALUES: Record<"refill" | "repair" | "noNew", { mode: string; refill: string }> = {
  refill: { mode: "refill", refill: "yes" },
  repair: { mode: "repair", refill: "yes" },
  noNew: { mode: "none", refill: "no" },
};

function OptionCard({
  option,
  divisionId,
  playerId,
  playerName,
  divisionName,
  seasonId,
}: {
  option: DropOptionView;
  divisionId: string;
  playerId: string;
  playerName: string;
  divisionName: string;
  seasonId: string;
}) {
  const cardClass = option.recommended ? "card card-success" : "card";
  return (
    <div className={cardClass} style={option.available ? undefined : { opacity: 0.6 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <strong>{option.title}</strong>
        {option.recommended && (
          <span className="pill" style={{ color: "var(--success)" }}>Recommended</span>
        )}
        {!option.available && <span className="pill muted">Not available</span>}
      </div>
      <ul style={{ margin: "8px 0", paddingLeft: 20 }}>
        {option.lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>

      {option.key === "replace" ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Replace is done from the season&apos;s roster tools:{" "}
          <Link href={`/seasons/${seasonId}`} className="link-action" style={{ color: "var(--accent-2-text)" }}>
            Open roster tools
          </Link>
        </p>
      ) : option.available ? (
        <form action={dropDivisionMember} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input type="hidden" name="divisionId" value={divisionId} />
          <input type="hidden" name="playerId" value={playerId} />
          <input type="hidden" name="mode" value={FORM_VALUES[option.key].mode} />
          <input type="hidden" name="refill" value={FORM_VALUES[option.key].refill} />
          <Input
            type="text"
            name="reason"
            placeholder="Reason (optional)"
            style={{ flex: "1 1 200px" }}
          />
          <ConfirmButton
            variant={option.recommended ? "default" : "secondary"}
            message={`${option.title}: drop ${playerName} from ${divisionName}? The whole division is told what changed.`}
          >
            {option.title}
          </ConfirmButton>
        </form>
      ) : null}
    </div>
  );
}

export default async function DropPreviewPage({
  params,
}: {
  params: Promise<{ id: string; playerId: string }>;
}) {
  await requireAdmin();
  const { id, playerId } = await params;
  const page = await loadDropPreview(id, playerId);
  if (!page) notFound();
  const { view } = page;
  const options: DropOptionView[] = [view.replace, view.refill, view.repair, view.noNew].filter(
    (o) => o.key !== "repair" || o.available,
  );

  return (
    <>
      <SiteNav activePath="/admin" />
      <AdminNav activePath="/admin/divisions" />
      <main>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>
            Drop {page.playerName} from {page.divisionName}
          </h2>
          <Link href={`/divisions/${page.divisionId}`} className="muted" style={{ marginLeft: "auto" }}>
            {"<- Back to division"}
          </Link>
        </div>

        <p style={{ marginTop: 8 }}>{view.summary}</p>
        {view.countBestLine && <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>{view.countBestLine}</p>}
        <p className="muted" style={{ fontSize: 13 }}>
          Nothing has been changed yet. Pick an option below to drop the player. The plan is worked
          out again when you press, so a result reported meanwhile can change it.
        </p>

        {options.map((option) => (
          <OptionCard
            key={option.key}
            option={option}
            divisionId={page.divisionId}
            playerId={page.playerId}
            playerName={page.playerName}
            divisionName={page.divisionName}
            seasonId={page.seasonId}
          />
        ))}
      </main>
    </>
  );
}
