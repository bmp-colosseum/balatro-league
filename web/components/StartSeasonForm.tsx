// The one "Start season" button. Every page that can start a season renders this,
// so the confirmation is the same everywhere. performSeasonActivation closes the
// running season without final placements, so the warning lives on the button.

import type { CSSProperties } from "react";
import { activateSeason } from "@/app/admin/seasons/actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { loadActiveSeasonSummary } from "@/lib/loaders/seasons";
import { startSeasonConfirm } from "@/lib/start-season-copy";

export async function StartSeasonForm({ seasonId, style }: { seasonId: string; style?: CSSProperties }) {
  const running = await loadActiveSeasonSummary();
  const runningLabel = running && running.id !== seasonId ? running.name : null;
  return (
    <form action={activateSeason} style={style}>
      <input type="hidden" name="id" value={seasonId} />
      <ConfirmButton message={startSeasonConfirm(runningLabel)}>Start season</ConfirmButton>
      {runningLabel && (
        <span style={{ fontSize: 12, color: "var(--flash-danger-text)" }}>
          {runningLabel} is still running. End it first.
        </span>
      )}
    </form>
  );
}
