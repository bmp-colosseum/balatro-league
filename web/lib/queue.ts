// Web-side pg-boss client. ONLY enqueues — the bot service (src/queue.ts)
// owns the workers that actually process jobs. Both sides talk to the same
// Postgres + pgboss schema, so a job sent here is picked up there.
//
// We lazy-start a single PgBoss instance per process so the connection
// survives Next's hot-reload. If the very first send happens before pgboss
// has set up its schema, .start() handles that (idempotent).
//
// Add a new job type? Add an `enqueueX()` here AND a matching `boss.work()`
// in src/queue.ts. The job name is the contract.

import { PgBoss } from "pg-boss";

declare global {
  // eslint-disable-next-line no-var
  var __pgboss: PgBoss | undefined;
  // eslint-disable-next-line no-var
  var __pgbossStart: Promise<void> | undefined;
}

function getBoss(): PgBoss {
  if (!globalThis.__pgboss) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL not set — cannot enqueue jobs");
    globalThis.__pgboss = new PgBoss({ connectionString: url, schema: "pgboss" });
    globalThis.__pgboss.on("error", (err: Error) =>
      console.warn("[pg-boss web] error:", err),
    );
  }
  return globalThis.__pgboss;
}

async function ensureStarted(): Promise<void> {
  if (!globalThis.__pgbossStart) {
    globalThis.__pgbossStart = getBoss()
      .start()
      .then(() => {
        console.log("[pg-boss web] connected");
      })
      .catch((err) => {
        // Reset so the next call tries again — don't cache the failure.
        globalThis.__pgbossStart = undefined;
        throw err;
      });
  }
  return globalThis.__pgbossStart;
}

export async function enqueueDm(job: {
  discordId: string;
  content: string;
  // Optional grouping so the bot's notify.dm worker records delivery
  // (DmDelivery) tagged to this send — e.g. batchKind "reply" for a DM sent from
  // the web DM console.
  batchId?: string;
  batchKind?: string;
  // Richer delivery metadata for the admin DM-thread view (/admin/dms) - the
  // bot's notify.dm worker writes these onto the DmDelivery row verbatim.
  kind?: string;
  senderDiscordId?: string;
  senderName?: string;
  inReplyToInboundDmId?: string;
}): Promise<void> {
  await ensureStarted();
  await getBoss().send("notify.dm", job, {
    retryLimit: 3,
    retryBackoff: true,
  });
}

// Kick off an activity scan (the bot walks league channels for who's posted).
// Web creates the ActivityScan row; the bot's activity.scan worker does the
// Discord reads and updates that row's progress/results.
export async function enqueueActivityScan(scanId: string): Promise<void> {
  await ensureStarted();
  await getBoss().send("activity.scan", { scanId }, { retryLimit: 0 });
}

// Send the "still playing?" check-in DMs to a set of players. The bot's
// roster.checkin worker builds + sends each DM (with buttons) and stamps status.
export async function enqueueRosterCheckin(job: { playerIds: string[]; seasonId: string }): Promise<void> {
  await ensureStarted();
  await getBoss().send("roster.checkin", job, { retryLimit: 0 });
}

// When an admin opens a signup round: kick off the interactive "are you in?"
// ask blast (the bot computes the audience + DMs everyone). Replaces the old
// silent auto-enroll + one-shot notify. Bot owns the worker (signup.ask-kickoff).
export async function enqueueSignupAskKickoff(roundId: string): Promise<void> {
  await ensureStarted();
  await getBoss().send("signup.ask-kickoff", { roundId }, { retryLimit: 3, retryBackoff: true });
}

export async function enqueueBootstrapDivision(job: {
  divisionId: string;
  guildId: string;
}): Promise<void> {
  await ensureStarted();
  // Lower retry count than DMs — a bootstrap failure usually means a
  // missing permission or wrong guild id, not a transient hiccup, so
  // hammering retries just delays the admin seeing the real error.
  await getBoss().send("bootstrap.division", job, {
    retryLimit: 1,
    retryBackoff: true,
  });
}

export async function enqueueMmrSnapshot(job: {
  discordId: string;
  seasonId: string | null;
}): Promise<void> {
  await ensureStarted();
  // Two retries — balatromp.com is occasionally flaky but we still want
  // to capture even if the first attempt fails. Failure beyond that gets
  // recorded in PlayerMmrSnapshot.fetchError so admin can see it.
  await getBoss().send("snapshot.mmr", job, {
    retryLimit: 2,
    retryBackoff: true,
  });
}

// Trigger the bot to rebuild the pinned #league-info message. Mirror
// of the bot-side enqueueLeagueInfoRefresh. Fire from any web action
// that changes the "current state" reflected in the pinned content
// (signup open/close, season activate/end).
export async function enqueueLeagueInfoRefresh(): Promise<void> {
  await ensureStarted();
  await getBoss().send("league-info.refresh", {}, { retryLimit: 2 });
}

// Silently refresh the division welcome messages for a season (roster/format
// updated, no ping). The bot's welcome.refresh worker does the Discord edits.
export async function enqueueWelcomeRefresh(seasonId: string): Promise<void> {
  await ensureStarted();
  await getBoss().send("welcome.refresh", { seasonId }, { retryLimit: 2 });
}

// Trigger an immediate re-render of the read-only #league-standings post (on top
// of the bot's 15-min schedule) — e.g. right after a roster change recomputes
// the standings cache, so the channel reflects it without waiting.
export async function enqueueStandingsRefresh(): Promise<void> {
  await ensureStarted();
  await getBoss().send("standings.refresh", {}, { retryLimit: 2 });
}

// Enqueue an announce. Caller returns immediately — pg-boss worker on
// the bot side picks it up and runs announceResult() at the queue's
// natural rate (1/sec polling, batchSize 1). Far better than calling
// announceResult inline because:
//   - Caller doesn't block on Discord round-trip
//   - Bursts (e.g. rapid-fire admin edits) drain at a controlled
//     pace instead of hitting rate limits
//   - Failures retry automatically with backoff
export async function enqueueAnnounceResult(pairingId: string): Promise<void> {
  await ensureStarted();
  await getBoss().send("notify.announce-result", { pairingId }, { retryLimit: 2, retryBackoff: true });
}

export async function enqueueReportAutoConfirm(pairingId: string): Promise<void> {
  await ensureStarted();
  const { getLeagueSettings } = await import("@/lib/league-settings");
  const settings = await getLeagueSettings();
  await getBoss().send(
    "report.auto-confirm",
    { pairingId },
    { startAfter: settings.reportAutoConfirmSeconds, retryLimit: 2 },
  );
}

// End-of-season role cleanup — one job per (member, role) so a season
// with 100 members fans out cleanly through the existing pg-boss
// rate-limited worker rather than hammering Discord serially. Idempotent
// per-job: if the player no longer has the role, the call is a no-op.
export async function enqueueStripDivisionRole(job: {
  guildId: string;
  discordId: string;
  roleId: string;
}): Promise<void> {
  await ensureStarted();
  await getBoss().send("cleanup.strip-role", job, { retryLimit: 2, retryBackoff: true });
}

// Award the per-division champion role to one winner. Bot worker creates
// the role on demand (storing the id on Division.championRoleId for
// idempotent re-runs) + assigns to the winner.
// DM the people affected by a schedule change their updated schedule. One job
// per recipient so a single bad DM doesn't re-DM the rest on retry.
// "new" / "opponent" — roster replacement (new player's welcome + the
// departed's former opponents), departedName/newName required.
// "regenerated" — the division's schedule was rebuilt and this player's
// opponents changed; departedName/newName aren't applicable.
export async function enqueueScheduleChange(job: {
  recipients: Array<{ playerId: string; role: "new" | "opponent" | "regenerated" | "changed" | "notice"; removed?: string[]; added?: string[]; moved?: string[] }>;
  divisionName: string;
  departedName?: string;
  newName?: string;
  countBest?: number;
}): Promise<void> {
  await ensureStarted();
  const boss = getBoss();
  for (const r of job.recipients) {
    await boss.send(
      "notify.schedule-change",
      { playerId: r.playerId, role: r.role, divisionName: job.divisionName, departedName: job.departedName, newName: job.newName, removed: r.removed, added: r.added, moved: r.moved, countBest: job.countBest },
      { retryLimit: 3, retryBackoff: true },
    );
  }
}

export async function enqueueAwardChampionRole(job: {
  guildId: string;
  divisionId: string;
  winnerDiscordId: string;
  roleName: string;
}): Promise<void> {
  await ensureStarted();
  await getBoss().send("award.champion-role", job, { retryLimit: 2, retryBackoff: true });
}

// Fan out the first-timer onboarding guide DM -- one job per playerId. Same
// idempotent skip-if-already-sent behavior as every other DM worker (see
// src/onboarding-dm.ts), so this is safe to call again for anyone who already
// got it. Used by both the "Preview: DM the guide to me" button (one
// playerId, the signed-in admin's own) and "Send to all N new players"
// (every newcomer's playerId) on /admin/season-tools.
export async function enqueueOnboardingGuide(job: { playerIds: string[]; force?: boolean }): Promise<void> {
  await ensureStarted();
  const boss = getBoss();
  for (const playerId of job.playerIds) {
    await boss.send("notify.onboarding-guide", { playerId, force: job.force === true }, { retryLimit: 3, retryBackoff: true });
  }
}

// Manual DM-attachment recovery: the bot's dm-attachments.backfill worker
// re-fetches older InboundDm messages from Discord to re-download expired
// attachment urls. Triggered by the /admin/ops "Recover DM attachments"
// button; never run on a schedule. Low retry -- a failed sweep is re-run by
// clicking the button again, not worth hammering.
export async function enqueueDmAttachmentBackfill(limit?: number): Promise<void> {
  await ensureStarted();
  await getBoss().send("dm-attachments.backfill", { limit }, { retryLimit: 1 });
}

// One row of a finalized season's placement -- mirrors
// src/dm-panel.ts's SeasonFinalStanding shape (the job payload contract
// between this enqueue and the bot's dm-panel.finalize worker).
export interface SeasonFinalStanding {
  playerId: string;
  discordId: string;
  divisionName: string;
  rank: number;
  totalInDivision: number;
}

// Finalize every player's DM panel for a season end-season.ts just ended --
// the bot owns the live Discord edit (dm-panel.ts), this just hands off the
// standings end-season.ts already computed for the rating math + the
// promoted/relegated DMs, so the panel never just freezes on stale
// "Finish all your games by <date> (N days ago)" text (B13).
export async function enqueueDmPanelFinalize(job: { seasonLabel: string; standings: SeasonFinalStanding[] }): Promise<void> {
  await ensureStarted();
  await getBoss().send("dm-panel.finalize", job, { retryLimit: 3, retryBackoff: true });
}
