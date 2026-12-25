"use client";

// The "send to Owen" view: next season projected from the current one, with all
// the signal visible — each player's movement (↑ promoted / ↓ relegated / held /
// NEW), where they came from, last-season standing, BMP vs hidden MMR; and an
// optional schedule view (round-robin at the top, 4 opponents below + SoS).
// Returners are locked to their finish; only rookies fill gaps; Legendary is a
// fixed 6, round-robin.
//
// This is a READ-ONLY snapshot. Hand-moving players is done after "Build season
// →" on the draft-season page, which has the shared drag-and-drop editor — so
// there's one editing surface, not two.

import { useMemo, useState } from "react";
import { generateSchedule, scheduleDegree, summariseSchedule } from "@/lib/schedule";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DirtyGate } from "@/components/SeasonShapePicker";
import { CopyId } from "@/components/CopyId";
import type { ContinuityDivision } from "@/lib/loaders/continuity";
import { RarityText } from "@/components/RarityText";
import { sizeExtremes, type CarriedMember, type ShapeInputs } from "@/lib/season-shape-core";

const NO_HAND_ADDED: CarriedMember[] = [];

export function ContinuityPreview({
  divisions,
  returnerCount,
  rookieCount,
  basedOnSeason,
  roundId,
  onBuild,
  defaultOpponentsPerPlayer = 4,
  shape = null,
  handAdded = NO_HAND_ADDED,
}: {
  divisions: ContinuityDivision[];
  returnerCount: number;
  rookieCount: number;
  basedOnSeason: string;
  roundId?: string;
  // Server action: commit this arrangement as a draft season (then drag-edit it).
  onBuild?: (formData: FormData) => void | Promise<void>;
  defaultOpponentsPerPlayer?: number; // season default opponents/player (no per-division override exists pre-build)
  // The three numbers the organiser chose, carried into the build so what is
  // built is what was shown. Null = the default ladder (nothing is sent).
  shape?: ShapeInputs | null;
  // Players kept from a hand-built draft: shown above the projection, counted in sizes.
  handAdded?: CarriedMember[];
}) {
  const buildForm =
    onBuild && roundId ? <BuildForm action={onBuild} roundId={roundId} shape={shape} divisionCount={divisions.length} /> : null;
  const [showSchedules, setShowSchedules] = useState(false);
  const names = useMemo(() => divisions.map((d) => d.name), [divisions]);

  const view = useMemo(() => {
    return divisions.map((d, divIdx) => {
      const members = d.members.slice().sort((a, b) => {
        if (a.isRookie !== b.isRookie) return a.isRookie ? 1 : -1; // returners first
        return b.mmr - a.mmr;
      });
      const backCount = members.filter((m) => !m.isRookie).length;
      const newCount = members.length - backCount;
      const avgMmr = members.length ? Math.round(members.reduce((s, m) => s + m.mmr, 0) / members.length) : 0;
      // No per-division override exists yet (this is a pre-build preview) --
      // every division uses the season default, clamped to size-1.
      const degree = scheduleDegree(null, defaultOpponentsPerPlayer, members.length);
      const isRoundRobin = degree >= members.length - 1;
      let schedule: {
        opponents: Map<string, string[]>;
        sos: Map<string, number>;
        summary: ReturnType<typeof summariseSchedule>;
      } | null = null;
      if (showSchedules && members.length >= 2) {
        const sp = members.map((m) => ({ id: m.discordId, mmr: m.mmr }));
        const r = generateSchedule(sp, { degree, seed: 1 });
        schedule = { opponents: r.opponents, sos: r.sos, summary: summariseSchedule(r, sp, degree) };
      }
      const nameOf = new Map(members.map((m) => [m.discordId, m.displayName]));
      const handCount = handAdded.filter((h) => h.slotIndex === divIdx).length;
      return { name: d.name, tierPosition: d.tierPosition, divIdx, members, backCount, newCount, avgMmr, isRoundRobin, schedule, nameOf, handCount, size: members.length + handCount };
    });
  }, [divisions, showSchedules, defaultOpponentsPerPlayer, handAdded]);
  const extremes = sizeExtremes(view.map((d) => ({ name: d.name, size: d.size })));

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Summary */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <strong>Season built from {basedOnSeason}</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            {returnerCount + rookieCount} players · {returnerCount} returning · {rookieCount} new · {divisions.length} divisions
          </span>
          <label style={{ fontSize: 13, display: "flex", flexDirection: "row", alignItems: "center", gap: 5, marginLeft: "auto" }}>
            <input type="checkbox" checked={showSchedules} onChange={(e) => setShowSchedules(e.target.checked)} />
            Show schedules
          </label>
        </div>
        {extremes && (
          <p style={{ fontSize: 13, margin: "6px 0 0" }}>
            Smallest: <strong>{extremes.smallest.name}</strong> ({extremes.smallest.size}). Largest:{" "}
            <strong>{extremes.largest.name}</strong> ({extremes.largest.size}).
          </p>
        )}
        <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
          Legendary is 6 players, round-robin. Nothing here is saved until you build it.
        </p>
        <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>
          Returners only drop by relegation. Balancing only moves new players.
        </p>
      </div>

      {handAdded.length > 0 && (
        <div className="card" style={{ margin: 0 }}>
          <strong style={{ fontSize: 13 }}>Added by hand, staying in:</strong>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13 }}>
            {handAdded.map((h) => (
              <li key={h.discordId}>
                {h.displayName}: {h.divisionName}
              </li>
            ))}
          </ul>
        </div>
      )}

      {buildForm}

      {/* Divisions */}
      {view.map((d) => (
        <div key={d.name} className="card" style={{ margin: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>
            <RarityText position={d.tierPosition}>{d.name}</RarityText>{" "}
            <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>
              - {d.size} players ({d.backCount} back, {d.newCount} new{d.handCount > 0 ? `, ${d.handCount} by hand` : ""}) | avg MMR {d.avgMmr}
              {d.isRoundRobin ? " · round-robin" : ""}
              {d.schedule ? ` · SoS ${d.schedule.summary.minSos}–${d.schedule.summary.maxSos} (spread ${d.schedule.summary.spread})` : ""}
            </span>
            {!d.isRoundRobin && d.size < 5 && (
              <span style={{ fontWeight: 400, marginLeft: 8, color: "var(--accent)", fontSize: 12 }}>
                ⚠ thin (&lt;5)
              </span>
            )}
          </div>
          <div>
            {d.members.map((m, idx) => {
              const promoted = m.fromIndex != null && d.divIdx < m.fromIndex;
              const relegated = m.fromIndex != null && d.divIdx > m.fromIndex;
              const fromName = (promoted || relegated) && m.fromIndex != null ? names[m.fromIndex] : null;
              return (
                <div
                  key={m.discordId}
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: 8,
                    padding: "3px 4px",
                    fontSize: 13,
                    borderTop: idx === 0 ? undefined : "1px solid rgba(255,255,255,0.05)",
                  }}
                >
                  {/* movement vs last season */}
                  <span style={{ width: 14, textAlign: "center", color: promoted ? "var(--success)" : relegated ? "var(--danger)" : "var(--muted)" }}>
                    {m.isRookie ? "" : promoted ? "↑" : relegated ? "↓" : "="}
                  </span>
                  <span style={{ flex: "1 1 160px", fontWeight: 500 }}>
                    {m.displayName}
                    {!m.isRookie && !relegated && (
                      <span
                        style={{ fontSize: 10, marginLeft: 5, opacity: 0.65 }}
                        title="Held: this player kept their division. A returner only moves down by relegation (finishing in the bottom of their division) — never by size-balancing."
                      >
                        🔒
                      </span>
                    )}
                    {m.isRookie && <span style={{ color: "var(--info)", fontSize: 11, marginLeft: 6 }}>NEW</span>}
                    {fromName && <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>← {fromName}</span>}
                    <CopyId id={m.discordId} style={{ marginLeft: 6, verticalAlign: "middle" }} />
                  </span>
                  <span className="muted" style={{ fontSize: 11, minWidth: 78, textAlign: "right" }} title="Last-season standing">
                    {m.standing ? `#${m.standing.rank} · ${m.standing.record}` : m.isRookie ? "—" : "no games"}
                  </span>
                  {d.schedule ? (
                    <>
                      <span className="muted" style={{ fontSize: 12, flex: "2 1 220px" }}>
                        vs {(d.schedule.opponents.get(m.discordId) ?? []).map((o) => d.nameOf.get(o) ?? o).join(", ")}
                      </span>
                      <span className="muted" style={{ fontSize: 11, minWidth: 64, textAlign: "right" }}>SoS {d.schedule.sos.get(m.discordId)}</span>
                    </>
                  ) : null}
                  <span className="muted" style={{ fontSize: 11, fontVariantNumeric: "tabular-nums", minWidth: 64, textAlign: "right" }} title="BMP ranked MMR">
                    {m.bmp != null ? `BMP ${m.bmp}` : "BMP —"}
                  </span>
                  <span style={{ fontSize: 12, fontVariantNumeric: "tabular-nums", minWidth: 48, textAlign: "right", fontWeight: 600 }} title="Hidden MMR">
                    {m.mmr}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {buildForm}
    </div>
  );
}

// One build form, shown above and below the projection. The shape (when chosen)
// rides along as hidden inputs so the build matches what was previewed.
function BuildForm({
  action,
  roundId,
  shape,
  divisionCount,
}: {
  action: (formData: FormData) => void | Promise<void>;
  roundId: string;
  shape: ShapeInputs | null;
  divisionCount: number;
}) {
  return (
    <form action={action} className="card card-success" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <input type="hidden" name="roundId" value={roundId} />
      <input type="hidden" name="moves" value="{}" />
      {shape && (
        <>
          <input type="hidden" name="rare" value={shape.rare} />
          <input type="hidden" name="uncommon" value={shape.uncommon} />
          <input type="hidden" name="common" value={shape.common} />
        </>
      )}
      <input name="subtitle" placeholder="Subtitle (optional)" style={{ padding: "3px 8px", fontSize: 13, flex: "0 1 220px" }} />
      <DirtyGate>
        <ConfirmButton
          message={`Create next season as a draft with ${divisionCount} divisions? It is not live. You can move players around, then start it.`}
          style={{ padding: "5px 14px", fontWeight: 600 }}
        >
          Build the draft
        </ConfirmButton>
      </DirtyGate>
    </form>
  );
}
