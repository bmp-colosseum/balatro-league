// Server component: the editable draft, rendered inline wherever we need it (the
// preview page after build, or the standalone arrange URL). Loads the draft
// season + per-member context and drops the shared drag-and-drop divisions
// editor on it — drag a player into any division, it autosaves — plus an
// Activate button. No "use client": this is server-rendered; the editor inside
// is the client part.

import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { DraggableDivisionsEditor, type EditorMember, type EditorTier } from "@/components/DraggableDivisionsEditor";
import { ConfirmButton } from "@/components/ConfirmButton";
import { loadAdminSeasonDetail } from "@/lib/loaders/admin";
import { loadContinuityPlacement } from "@/lib/loaders/continuity";
import { getPlacementRules } from "@/lib/placement-rules";
import { slotsFromDivisions } from "@/lib/season-shape-core";
import { tierColors } from "@/lib/tier-colors";
import { activateSeason } from "@/app/admin/seasons/actions";

export async function DraftArranger({ seasonId, roundId }: { seasonId: string; roundId?: string }) {
  const adminData = await loadAdminSeasonDetail(seasonId, {
    listGuildTextChannels: async () => [],
    guildId: undefined,
  });
  if (!adminData) return <div className="card">Couldn&apos;t load the draft season.</div>;
  const { season, memberContext } = adminData;
  const rules = await getPlacementRules();
  const activated = season.isActive || season.endedAt != null;

  if (activated) {
    return (
      <div className="card">
        This season is already live — editing is closed. <Link href={`/seasons/${season.id}`}>View season →</Link>
      </div>
    );
  }

  const allPlayers = await prisma.player.findMany({
    select: { id: true, displayName: true, discordId: true, username: true },
    orderBy: { displayName: "asc" },
  });

  // Reuse the continuity library for the promotion/relegation context: each
  // signup's LAST-season division (as a ladder index) + standing. Keyed by
  // discordId. Rookies come back with fromIndex null → shown as NEW.
  const priorByDiscord = new Map<
    string,
    {
      idx: number | null;
      name: string | null;
      record: string | null;
      points: number | null;
      rank: number | null;
      floor: number | null;
      floorName: string | null;
      outcome: "promoted" | "relegated" | "same" | null;
      // The division the AUTO-placement dropped/raised them into - i.e. what they
      // were SUPPOSED to be relegated to (or promoted into) before any dragging.
      placedName: string | null;
    }
  >();
  if (roundId) {
    // Project onto THIS draft's own divisions (hand-added ones included), so
    // fromIndex lines up with the editor's globalIndex below.
    const cont = await loadContinuityPlacement(
      roundId,
      slotsFromDivisions(
        season.divisions.map((d) => ({
          tierName: d.tier.name,
          tierPosition: d.tier.position,
          groupNumber: d.groupNumber,
          name: d.name,
        })),
      ),
    );
    if (cont && cont !== "NO_ROUND" && cont !== "NO_SEASON") {
      cont.divisions.forEach((dv, placedIdx) => {
        for (const mm of dv.members) {
          // Floor = worst division they're entitled to: their last-season
          // division, or the relegated spot (placedIdx) if that's lower. null
          // for rookies (no earned division).
          const floor = mm.fromIndex != null ? Math.max(placedIdx, mm.fromIndex) : null;
          // STATIC outcome: compares the AUTO-placement (placedIdx, from this
          // continuity build) against last season's division (mm.fromIndex).
          // Derived once here, from data that never changes as the TO drags
          // players around afterward -- unlike the live MovementMark (which
          // compares against the CURRENT/dragged division), this stays pinned
          // to what actually happened last season.
          const outcome: "promoted" | "relegated" | "same" | null =
            mm.fromIndex == null ? null : placedIdx > mm.fromIndex ? "relegated" : placedIdx < mm.fromIndex ? "promoted" : "same";
          priorByDiscord.set(mm.discordId, {
            idx: mm.fromIndex,
            name: mm.fromIndex != null ? cont.divisions[mm.fromIndex]?.name ?? null : null,
            record: mm.standing ? mm.standing.record : null, // W-L-D
            points: mm.standing?.points ?? null,
            rank: null, // overall finish, filled below
            floor,
            floorName: floor != null ? cont.divisions[floor]?.name ?? null : null,
            outcome,
            placedName: dv.name,
          });
        }
      });
      // OVERALL finish: order everyone who played by their finish division, then
      // their place within it — so "#5" means 5th across the whole league, not
      // 5th-in-division (benbop finished 5th in Legendary → ~5th overall).
      const finishers: { id: string; fi: number; r: number }[] = [];
      for (const dv of cont.divisions) {
        for (const mm of dv.members) {
          if (!mm.isRookie && mm.standing && mm.fromIndex != null) {
            finishers.push({ id: mm.discordId, fi: mm.fromIndex, r: mm.standing.rank });
          }
        }
      }
      finishers.sort((a, b) => a.fi - b.fi || a.r - b.r);
      finishers.forEach((f, i) => {
        const e = priorByDiscord.get(f.id);
        if (e) e.rank = i + 1;
      });
    }
  }

  const editorTiers: EditorTier[] = season.tiers.map((t) => ({
    id: t.id,
    name: t.name,
    position: t.position,
    color: tierColors(t.position),
  }));
  // globalIndex = position in the draft ladder (divisions come back ordered by
  // tier position then group number), so it matches the continuity fromIndex.
  const editorDivisions = season.divisions.map((d, i) => ({
    id: d.id,
    name: d.name,
    tierId: d.tierId,
    globalIndex: i,
    opponentsPerPlayer: d.opponentsPerPlayer,
  }));
  const editorMembers: EditorMember[] = season.divisions.flatMap((d) =>
    d.members.map((m) => {
      const ctx = memberContext.get(m.player.id);
      const prior = roundId ? priorByDiscord.get(m.player.discordId) : undefined;
      return {
        id: m.id,
        playerId: m.player.id,
        playerName: m.player.displayName,
        discordId: m.player.discordId,
        divisionId: d.id,
        draftOrder: m.draftOrder,
        leagueRating: ctx?.leagueRating ?? m.player.rating,
        hiddenMmr: m.player.hiddenMmr ?? null,
        bmpMmr: ctx?.bmpMmr ?? null,
        bmpPeak: ctx?.bmpPeak ?? null,
        bmpPeakSeason: ctx?.bmpPeakSeason ?? null,
        bmpTier: ctx?.bmpTier ?? null,
        priorFinalGlobalRank: ctx?.priorFinalGlobalRank ?? null,
        // undefined (no roundId) → no marker; null → NEW; number → ↑/↓/=.
        priorDivisionGlobalIndex: roundId ? prior?.idx ?? null : undefined,
        priorDivisionName: prior?.name ?? null,
        priorStanding: prior?.record ?? null,
        priorPoints: prior?.points ?? null,
        priorRank: prior?.rank ?? null,
        floorGlobalIndex: prior?.floor ?? null,
        floorDivisionName: prior?.floorName ?? null,
        priorOutcome: prior?.outcome ?? null,
        priorAutoPlacedName: prior?.placedName ?? null,
      };
    }),
  );
  const remountKey = editorMembers.map((m) => `${m.playerId}@${m.divisionId}#${m.draftOrder}`).join("|");

  return (
    <div>
      <div className="card card-accent" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <strong style={{ color: "var(--accent)" }}>Draft — not live</strong>
        <span className="muted" style={{ fontSize: 12 }}>
          Drag any player into any division — it saves automatically. Nothing goes live until you activate.
        </span>
        <form action={activateSeason} style={{ marginLeft: "auto" }}>
          <input type="hidden" name="id" value={season.id} />
          <ConfirmButton
            message="Activate this season? It goes LIVE — divisions lock in, Discord roles/channels get set up, and the season starts."
            style={{ padding: "5px 14px", fontWeight: 600 }}
          >
            Activate season →
          </ConfirmButton>
        </form>
      </div>
      <DraggableDivisionsEditor
        key={remountKey}
        seasonId={season.id}
        tiers={editorTiers}
        divisions={editorDivisions}
        initialMembers={editorMembers}
        allPlayers={allPlayers}
        defaultOpponentsPerPlayer={rules.defaultOpponentsPerPlayer}
      />
    </div>
  );
}
