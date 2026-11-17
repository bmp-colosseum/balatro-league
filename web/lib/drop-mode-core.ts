// Pure parsing of the drop form's mode fields. Zero imports.
//
// "refill"  add-only: the leaver's ex-opponents get replacement matches.
// "repair"  like refill, but unplayed matches between remaining players may be
//           moved so everyone reaches their target (planDivisionRepair).
// "none"    no new matches: ex-opponents end one match short.

export type DropMode = "refill" | "repair" | "none";

const MODES: readonly DropMode[] = ["refill", "repair", "none"];

// A FormData entry as a string, or null for absent / file entries.
export function formString(entry: unknown): string | null {
  return typeof entry === "string" ? entry : null;
}

// A valid `mode` wins. Otherwise the legacy `refill` field decides: "no" means
// "none", anything else (including absent) means "refill".
export function parseDropMode(modeField: string | null, refillField: string | null): DropMode {
  const mode = MODES.find((m) => m === modeField);
  if (mode) return mode;
  return refillField === "no" ? "none" : "refill";
}
