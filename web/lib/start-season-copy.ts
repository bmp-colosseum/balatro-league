// Wording for the Start season confirmation. Pure, so the warning is testable.
export function startSeasonConfirm(runningLabel: string | null): string {
  const start = "Start this season? Divisions lock, matchups are drawn, and Discord is set up.";
  if (!runningLabel) return start;
  return `${runningLabel} is still running. Starting this season closes it without saving final placements. Cancel and end ${runningLabel} first, unless you mean to do that.\n\n${start}`;
}
