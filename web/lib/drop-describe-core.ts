// Pure one-line summary for the ?ok= callout after a drop. Zero imports.

export interface DroppedSummary {
  name: string;
  voided: number;
  created: number;
  moved: number;
  told: number;
  countBest: number | null;
}

export function describeDrop(r: DroppedSummary): string {
  const parts = [
    `${r.name} dropped`,
    `${r.voided} unplayed match${r.voided === 1 ? "" : "es"} voided`,
    r.created > 0 ? `${r.created} new matchup${r.created === 1 ? "" : "s"} drawn` : "no new matchups",
  ];
  if (r.moved > 0) parts.push(`${r.moved} unplayed match${r.moved === 1 ? "" : "es"} moved`);
  parts.push(`${r.told} player${r.told === 1 ? "" : "s"} told by DM`);
  if (r.countBest) parts.push(`division now counts best ${r.countBest}`);
  return parts.join(", ") + ".";
}
