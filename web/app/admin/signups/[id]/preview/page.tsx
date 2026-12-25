import Link from "next/link";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { loadBuildSeasonPage } from "@/lib/loaders/admin";
import {
  loadPreviewRound,
  loadSeasonLifecycle,
  loadDraftMemberCount,
} from "@/lib/loaders/admin-preview";
import { SiteNav } from "@/components/SiteNav";
import { AdminNav } from "@/components/AdminNav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlacementSandbox, type SandboxPlayer } from "@/components/PlacementSandbox";
import { MmrSeedingTable } from "@/components/MmrSeedingTable";
import { ContinuityPreview } from "@/components/ContinuityPreview";
import { DraftArranger } from "@/components/DraftArranger";
import { owenLadder } from "@/lib/season-plan";
import { DEFAULT_SEED } from "@/lib/mmr-recompute";
import {
  loadContinuityPlacement,
  loadDraftDivisions,
  loadHandAddedMembers,
  loadPriorShape,
} from "@/lib/loaders/continuity";
import { DirtyGate, SeasonShapePicker, ShapeDirtyProvider } from "@/components/SeasonShapePicker";
import { ConfirmButton } from "@/components/ConfirmButton";
import { parseShapeParams, shapeQuery, slotsFromShape, standardShapeInputs, tierCounts } from "@/lib/season-shape-core";
import { absorbSignupsIntoDraft } from "@/lib/build-season-continuity";
import { getPlacementRules } from "@/lib/placement-rules";
import { buildContinuitySeason, relayDraft, reopenSignupRound, savePlacementRules } from "./actions";
import { Callout } from "@/components/Callout";

export const dynamic = "force-dynamic";

// Placement preview for a signup round. "Fresh" = sort everyone into Owen's
// ladder by MMR (first season). "Current" = build from the live season. Once a
// current-basis draft is created, THIS page becomes the editable arranger
// (standard drag-and-drop editor) — no separate page, no read-only dead end.
export default async function PlacementPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    basis?: string;
    err?: string;
    ok?: string;
    divs?: string;
    placed?: string;
    kept?: string;
    rare?: string | string[];
    uncommon?: string | string[];
    common?: string | string[];
  }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { basis, err, ok: okFlag, divs, placed, kept, rare, uncommon, common } = await searchParams;
  // Divisions per tier chosen on the card. Null = the default ladder.
  const shape = parseShapeParams({ rare, uncommon, common });
  // Default to the current-season basis (returners keep their finish, new
  // signups slot in by MMR). The old "fresh sort" view was confusing now that
  // the league has history; it's still reachable via ?basis=fresh as an escape
  // hatch (e.g. a literal first season) but isn't surfaced in the UI.
  const mode = basis === "fresh" ? "fresh" : "current";

  const round = await loadPreviewRound(id);
  if (!round) notFound();

  const rules = await getPlacementRules();

  // Result of the last action, shown above everything else.
  const errText =
    err === "no-season"
      ? "No active season to base this on."
      : err === "bad-shape"
        ? "Pick a whole number from 1 to 8 for every tier."
        : err === "cannot-relay"
          ? "This season can't be laid out again. It is live, finished, or already has matches."
          : err === "not-standard"
            ? "This draft has its own set of tiers, so it can't be laid out again here."
            : err === "has-draft"
              ? "A draft already exists, so nothing was changed. Lay it out again from the shape card if you want a new layout."
              : err
              ? "Couldn't build the season. Try again."
              : null;
  const notice: ReactNode = errText ? (
    <Callout type="danger" style={{ fontSize: 13 }}>{errText}</Callout>
  ) : okFlag === "relaid" ? (
    <Callout type="success" style={{ fontSize: 13 }}>
      Laid out again: {Number(divs) || 0} divisions, {Number(placed) || 0} players placed
      {Number(kept) > 0 ? `, ${Number(kept)} added by hand kept` : ""}.
    </Callout>
  ) : null;

  // Resolve the round's resulting season: a DRAFT we can edit, or LIVE/ended.
  let draftSeasonId: string | null = null;
  let seasonLive = false;
  if (round.resultingSeasonId) {
    const s = await loadSeasonLifecycle(round.resultingSeasonId);
    if (s && (s.isActive || s.endedAt)) seasonLive = true;
    else if (s) draftSeasonId = round.resultingSeasonId;
  }
  // Only a genuinely LIVE/ended season sends you away — a built DRAFT stays
  // editable here (BUILT no longer means "done").
  if (seasonLive && round.resultingSeasonId) redirect(`/seasons/${round.resultingSeasonId}`);

  // Current basis + a populated draft → the editor (absorb new sign-ups first).
  let editorSeasonId: string | null = null;
  if (mode === "current" && draftSeasonId) {
    try {
      await absorbSignupsIntoDraft(round.id, draftSeasonId);
    } catch (e) {
      console.warn("[preview] absorb sign-ups failed:", e);
    }
    const memberCount = await loadDraftMemberCount(draftSeasonId);
    if (memberCount > 0) editorSeasonId = draftSeasonId;
  }

  let body: ReactNode;
  let pill: ReactNode;
  let relayPreview = false;

  const previewHref = `/admin/signups/${round.id}/preview?basis=current`;
  const infoPill = (text: string) => (
    <span className="pill" style={{ background: "rgba(118,199,255,0.2)", color: "var(--flash-info-text)" }}>{text}</span>
  );

  if (mode === "current" && editorSeasonId) {
    // A draft exists. With no numbers chosen: the editor, with the shape card
    // folded away above it. With numbers: a read-only preview of a re-lay.
    const draftDivisions = await loadDraftDivisions(editorSeasonId);
    const draftInputs = standardShapeInputs(tierCounts(draftDivisions));
    const draftPlayers = draftDivisions.reduce((s, d) => s + d.memberCount, 0);
    const priorInputs = standardShapeInputs(await loadPriorShape());
    const sameAsLastHref = priorInputs ? `${previewHref}&${shapeQuery(priorInputs)}` : null;

    if (shape && draftInputs) {
      relayPreview = true;
      const slots = slotsFromShape(shape);
      const [continuity, handAdded] = await Promise.all([
        loadContinuityPlacement(round.id, slots),
        loadHandAddedMembers(round.id, editorSeasonId, slots),
      ]);
      const chosen = standardShapeInputs(shape) ?? draftInputs;
      if (continuity === "NO_ROUND" || continuity === "NO_SEASON") {
        pill = infoPill("re-lay preview");
        body = <div className="card">Couldn&apos;t load the projection.</div>;
      } else {
        pill = infoPill("re-lay preview, nothing saved");
        body = (
          <ShapeDirtyProvider>
            <SeasonShapePicker
              key={shapeQuery(chosen)}
              initial={chosen}
              lastSeason={priorInputs}
              sameAsLastHref={sameAsLastHref}
              playerCount={continuity.returnerCount + continuity.rookieCount + handAdded.length}
              topFixedSize={rules.topFixedSize}
            >
              <form action={relayDraft} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                <input type="hidden" name="roundId" value={round.id} />
                <input type="hidden" name="rare" value={chosen.rare} />
                <input type="hidden" name="uncommon" value={chosen.uncommon} />
                <input type="hidden" name="common" value={chosen.common} />
                <DirtyGate>
                  <ConfirmButton
                    message={`Re-lay this draft as ${1 + chosen.rare + chosen.uncommon + chosen.common} divisions (Rare ${chosen.rare}, Uncommon ${chosen.uncommon}, Common ${chosen.common})? Everyone is placed again from last season's results. Moves you made by hand are lost, and per-division settings go back to the defaults. People you added by hand stay in.`}
                  >
                    Re-lay this draft
                  </ConfirmButton>
                </DirtyGate>
                <Link href={previewHref}>Back to the draft</Link>
              </form>
            </SeasonShapePicker>
            <ContinuityPreview
              divisions={continuity.divisions}
              returnerCount={continuity.returnerCount}
              rookieCount={continuity.rookieCount}
              basedOnSeason={continuity.basedOnSeason}
              defaultOpponentsPerPlayer={rules.defaultOpponentsPerPlayer}
              handAdded={handAdded}
            />
          </ShapeDirtyProvider>
        );
      }
    } else {
      pill = <span className="pill" style={{ background: "rgba(46,204,113,0.18)", color: "var(--flash-success-text)" }}>editing draft</span>;
      body = (
        <>
          {draftInputs && (
            <details style={{ marginBottom: 12 }}>
              <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>How many divisions? Lay the draft out again</summary>
              <SeasonShapePicker
                key={shapeQuery(draftInputs)}
                initial={draftInputs}
                lastSeason={priorInputs}
                sameAsLastHref={sameAsLastHref}
                playerCount={draftPlayers}
                topFixedSize={rules.topFixedSize}
                submitLabel="Preview"
              />
            </details>
          )}
          <DraftArranger seasonId={editorSeasonId} roundId={round.id} />
        </>
      );
    }
  } else if (mode === "current") {
    // No draft yet (or an empty one): the read-only projection.
    const [continuity, priorShape] = await Promise.all([
      loadContinuityPlacement(round.id, shape ? slotsFromShape(shape) : undefined),
      loadPriorShape(),
    ]);
    const ok = continuity !== "NO_ROUND" && continuity !== "NO_SEASON" && continuity != null;
    const count = ok ? continuity.returnerCount + continuity.rookieCount : 0;
    pill = infoPill(`${count} signups, dry run`);
    if (continuity === "NO_SEASON") {
      // No active season to carry placement over from: a first season (or a
      // rebuild with no history). Send them to the manual setup, the only place
      // /build is surfaced.
      body = (
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <strong>No previous season to carry placement over from</strong>
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            This looks like a first season. Set the divisions up by hand: rate the players and pick the tier shape.
          </p>
          <Link href={`/admin/signups/${round.id}/build`}>
            <Button type="button"><strong>Set up divisions manually</strong></Button>
          </Link>
        </div>
      );
    } else if (!ok) {
      body = <div className="card">Couldn&apos;t load the round.</div>;
    } else if (count === 0) {
      body = <div className="card">No signups yet. Once people join, their projected placement shows here.</div>;
    } else {
      const chosen =
        (shape ? standardShapeInputs(shape) : standardShapeInputs(tierCounts(continuity.divisions))) ??
        { rare: 3, uncommon: 3, common: 3 };
      const priorInputs = standardShapeInputs(priorShape);
      body = (
        <ShapeDirtyProvider>
          <SeasonShapePicker
            key={shapeQuery(chosen)}
            initial={chosen}
            lastSeason={priorInputs}
            sameAsLastHref={priorInputs ? `${previewHref}&${shapeQuery(priorInputs)}` : null}
            playerCount={count}
            topFixedSize={rules.topFixedSize}
          />
          <ContinuityPreview
            divisions={continuity.divisions}
            returnerCount={continuity.returnerCount}
            rookieCount={continuity.rookieCount}
            basedOnSeason={continuity.basedOnSeason}
            roundId={round.id}
            onBuild={buildContinuitySeason}
            defaultOpponentsPerPlayer={rules.defaultOpponentsPerPlayer}
            shape={shape ? chosen : null}
          />
        </ShapeDirtyProvider>
      );
    }
  } else {
    // Fresh basis — needs the player list.
    const result = await loadBuildSeasonPage(id);
    if (result === "NOT_FOUND") notFound();
    if (result === "BUILT_REDIRECT") {
      pill = <span className="pill" style={{ background: "rgba(118,199,255,0.2)", color: "var(--flash-info-text)" }}>draft exists</span>;
      body = (
        <div className="card">
          This round already has a draft — switch to{" "}
          <Link href={`/admin/signups/${round.id}/preview?basis=current`}>Based on current season</Link> to edit it.
        </div>
      );
    } else {
      const { sortedSignups, playerByDiscordId, snapshotByDiscordId } = result;
      const players: SandboxPlayer[] = sortedSignups.map((s) => {
        const p = playerByDiscordId.get(s.discordId);
        const snap = snapshotByDiscordId.get(s.discordId);
        const peak = snap?.peakMmr ?? snap?.rankedMmr ?? null;
        // Floor unseeded players to the engine's default (300) instead of null,
        // so they get a real "minimum rank" and sort sensibly rather than piling
        // at the bottom as "no MMR".
        const effectiveMmr = p?.hiddenMmr ?? (peak != null ? Math.round(peak * 1.5) : DEFAULT_SEED);
        return { discordId: s.discordId, displayName: s.displayName, rating: p?.rating ?? null, mmr: snap?.rankedMmr ?? null, hiddenMmr: effectiveMmr };
      });
      pill = <span className="pill" style={{ background: "rgba(118,199,255,0.2)", color: "var(--flash-info-text)" }}>{players.length} signups · dry run</span>;
      body =
        players.length === 0 ? (
          <div className="card">No signups yet — once people join, their projected placement shows here.</div>
        ) : (
          <>
            <MmrSeedingTable players={players} />
            <PlacementSandbox players={players} initialTiers={owenLadder(players.length)} initialTargetGroupSize={5} />
          </>
        );
    }
  }

  return (
    <>
      <SiteNav activePath="/admin" />
      <AdminNav activePath="/admin/seasons" />
      <main>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Placement — &ldquo;{round.name}&rdquo;</h2>
          {pill}
          <Link href={`/admin/signups/${round.id}`} className="muted" style={{ marginLeft: "auto" }}>
            ← Back to round
          </Link>
        </div>
        {round.status === "CLOSED" && (
          <div className="card card-accent" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span style={{ color: "var(--accent)", fontSize: 13 }}>
              ⚠ Signups are <strong>closed</strong> for this round — the Discord Sign Up button is off. Reopen to let
              people join again.
            </span>
            <form action={reopenSignupRound} style={{ marginLeft: "auto" }}>
              <input type="hidden" name="roundId" value={round.id} />
              <Button type="submit" style={{ fontSize: 12, padding: "4px 12px", fontWeight: 600 }}>
                Reopen signups
              </Button>
            </form>
          </div>
        )}
        {notice}
        <p className="muted">
          {editorSeasonId && !relayPreview ? (
            <>Drag players between divisions. It saves by itself, and nothing goes live until you start the season.</>
          ) : (
            <>Returners keep their finish and new signups slot in by MMR. Nothing is saved until you build the draft.</>
          )}
        </p>
        {body}
        {mode === "current" && (
          <details className="card" style={{ padding: 12 }}>
            <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>
              ⚙ Promotion &amp; relegation rules
              <span className="muted" style={{ fontWeight: 400, marginLeft: 8, fontSize: 12 }}>
                top {rules.topFixedSize || "—"} · {rules.defaultOpponentsPerPlayer} opponents/player default · swap {rules.baseSwap}/{rules.bigSwap}@≥{rules.swapThreshold}
              </span>
            </summary>
            <form action={savePlacementRules} style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
              <input type="hidden" name="roundId" value={round.id} />
              <label style={{ fontSize: 12, display: "grid", gap: 2 }} className="muted">
                Top division fixed size
                <Input type="number" name="topFixedSize" defaultValue={rules.topFixedSize} min={0} max={50} style={{ width: 80 }} />
              </label>
              <label style={{ fontSize: 12, display: "grid", gap: 2 }} className="muted">
                Default opponents per player
                <Input type="number" name="defaultOpponentsPerPlayer" defaultValue={rules.defaultOpponentsPerPlayer} min={1} max={30} style={{ width: 80 }} />
              </label>
              <label style={{ fontSize: 12, display: "grid", gap: 2 }} className="muted">
                Swap when both divisions ≥
                <Input type="number" name="swapThreshold" defaultValue={rules.swapThreshold} min={1} max={50} style={{ width: 80 }} />
              </label>
              <label style={{ fontSize: 12, display: "grid", gap: 2 }} className="muted">
                Normal swap
                <Input type="number" name="baseSwap" defaultValue={rules.baseSwap} min={0} max={20} style={{ width: 70 }} />
              </label>
              <label style={{ fontSize: 12, display: "grid", gap: 2 }} className="muted">
                Big swap (≥ threshold)
                <Input type="number" name="bigSwap" defaultValue={rules.bigSwap} min={0} max={20} style={{ width: 70 }} />
              </label>
              <Button type="submit" variant="secondary" size="sm">Save rules</Button>
            </form>
            <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
              Saved league-wide. The projection above + the next build + the schedule lock at activation all use these.
              <strong> Legendary is always 1 down / 1 up.</strong> Every other boundary is matched: it swaps
              <strong> {rules.bigSwap}</strong> up/down when both divisions have ≥{rules.swapThreshold} players, else
              <strong> {rules.baseSwap}</strong> — so what relegates down always equals what promotes up.
            </p>
          </details>
        )}
      </main>
    </>
  );
}
