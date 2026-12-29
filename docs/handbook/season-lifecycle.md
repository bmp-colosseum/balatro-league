# Season lifecycle

End to end: signups open, divisions get built, the season starts, play happens,
the season ends. The Season checklist page (`/admin/season-tools`) walks the same
order as this page, so the two should always agree.

Sources: [src/auto-signups.ts](../../src/auto-signups.ts),
[src/auto-signups-core.ts](../../src/auto-signups-core.ts),
[web/lib/open-signups.ts](../../web/lib/open-signups.ts),
[web/lib/build-season.ts](../../web/lib/build-season.ts),
[web/lib/build-season-continuity.ts](../../web/lib/build-season-continuity.ts),
[web/lib/owen-placement.ts](../../web/lib/owen-placement.ts),
[web/lib/placement-rules.ts](../../web/lib/placement-rules.ts),
[web/lib/season-activation.ts](../../web/lib/season-activation.ts),
[web/lib/lock-schedule.ts](../../web/lib/lock-schedule.ts),
[web/lib/season-discord-bootstrap.ts](../../web/lib/season-discord-bootstrap.ts),
[web/lib/end-season.ts](../../web/lib/end-season.ts),
[web/app/admin/season-tools/page.tsx](../../web/app/admin/season-tools/page.tsx).

## 1. Signups

### Automatic opening

- The bot runs an hourly job, `signup.auto-open-tick`, in
  `src/auto-signups.ts`. The decision is a pure function, `decideAutoSignups`,
  in `src/auto-signups-core.ts` (copied into `web/lib/` by the sync script; see
  [standings-and-tiebreaks.md](standings-and-tiebreaks.md#mirrored-files)).
- Setting: `signups_auto_open_days` (Config page). Default 7. Zero or negative
  turns the feature off.
- Due date: if the active season has a planned end (`scheduledEndAt`), signups
  open that many days before it. If no end date is set, the fallback is
  that many days AFTER the season started. Set the planned end date or the
  fallback will open signups a week into the season.
- What it does when due: creates Season N+1 if it does not exist (copying
  group sizes, scoring mode and tiebreak from the active season), then posts
  the signup embed with buttons to `signups_channel_id`, falling back to the
  channel of the last round.
- Guards: skipped if any signup round is already OPEN or the next season
  already had a round. Any stale OPEN round is closed before a new one is made.

### The one-week-left announcement

- Same due instant as auto-open, independent of whether signups were opened
  by hand. Posted to the announcements channel, pinging the League Player
  role when one exists.
- Wording (in `src/auto-signups.ts`): "One week left in {season}! The season
  ends <date> (<relative>). Get your remaining matches played before then --
  press Who do I play? in your division channel to see who is left."
- The words "One week" are fixed. If `signups_auto_open_days` is changed to
  14, the message still says one week. Change the text if you change the days.
- Sent once per season. The `week_left_reminder_season` config row is claimed
  before sending, then filled in with the posted message. It holds JSON:
  season, the end date the text shows, channel id and message id.
- It follows end-date changes. The hourly tick compares the stored end date
  with the season's current one. If the date changed and the reminder is still
  due, the posted message is edited in place (no new notification). If the end
  date was cleared, or moved so far out the reminder is not due yet, the
  message is deleted and the row removed, so it posts again when it is due.
  A season that has already ended is left alone, unless its end date is
  cleared (then the message is deleted). If Discord cannot be reached, the
  row is kept and the next hourly tick retries.
- Rows from before this change hold just the season number. They count as
  already posted, but there is no message to edit, so they never change.

### Opening by hand

`/admin/seasons`, on the season card, open "Open signups for this season" and
press "Open signups". The button is disabled until a channel is configured.
Both the button and the automatic path run `openSignupsCore` in
`web/lib/open-signups.ts`: close any stale round, create the round, post the
embed, write an audit row, enqueue the "Are you in?" DM kickoff and a
`#league-info` refresh.

While the round is open, the website also names the season: the home page
banner/hero and the admin lifecycle strip all read "Season N sign-ups are
open" (plus the live signed-up count), derived once in
`web/lib/signup-season-label-core.ts`.

### Closing (always by hand)

`/admin/seasons`, season card, "Close signups". This flips the round from
OPEN to CLOSED, edits the Discord post to its closed state and queues MMR
snapshots. "Reopen" reverses it. Nothing closes signups automatically.

A built round shows "Finalize signups" instead; it only stamps `closedAt`,
because a built round keeps accepting late sign-ups.

### Late sign-ups

A late joiner is added on `/admin/signups/{roundId}` (`addSignupToRound`). An
unbuilt draft absorbs them automatically (`absorbSignupsIntoDraft` in
`build-season-continuity.ts`), into the draft's own divisions, including any
added by hand. A season that is live, ended, locked or already has matches is
never touched; use
the roster tools in [scheduling-and-roster-changes.md](scheduling-and-roster-changes.md).

## 2. Building divisions

Season checklist, "Next season", "Build divisions" opens
`/admin/signups/{id}/preview`. Choose the number of Rare, Uncommon and Common
divisions, "Update preview", then "Build the draft". A first season with no
history uses `/admin/signups/{id}/build` instead.

- `buildSeasonFromContinuity` (`web/lib/build-season-continuity.ts`) does the
  whole build in one transaction, so a failure changes nothing. "Build the
  draft" refuses when the draft already has players.
- "Redo this draft" replaces an existing draft with a new shape. It places
  everyone again from last season's results. Hand moves are lost and
  per-division settings go back to defaults; players added by hand and the
  subtitle stay. It refuses if the season is live, ended, locked or has any
  match (`canRelay` in `web/lib/season-shape-core.ts`), which covers a
  reopened season. The previous layout is kept in the audit log.
- Both buttons stay off while the numbers differ from the preview.
- Moving players (`web/lib/move-division-members.ts`) works only on a draft
  with no matches. A move updates the membership row, so the player's starting
  seed is kept.

- `buildSeasonFromRound` (`web/lib/build-season.ts`) either creates the season
  with its tiers and divisions, or populates an existing empty one. Banned
  players are dropped. The season is left inactive.
- Default ladder shape, used when no numbers are chosen (`owenLadder` in
  `web/lib/season-plan.ts`): Legendary is one
  division; Rare, Uncommon and Common each get 5 divisions when there are 96
  or more sign-ups, 4 at 78 or more, otherwise 3.
- Placement with history (`build-season-continuity.ts` and
  `owen-placement.ts`): returning players keep the division they finished in,
  except those promoted or relegated by finishing position. New players are
  slotted by MMR against each division's average. If a division overflows,
  only new players are moved.
- How many players move up and down is stored on each division
  (`Division.promoteCount`, `Division.relegateCount`) and nowhere else. The
  build sets 2 up / 2 down for a division with more than 8 active players and
  1 up / 1 down for everyone else, Legendary included
  (`web/lib/movement-counts.ts`). It runs once, at build. Moving players or
  late sign-ups afterwards does not change it.
- Standings, "At stake", season end and the next season's build all read
  those stored counts. The next build uses the counts of the division a player
  finished in; someone back from a gap uses the last division they played in.
  The top division never promotes and the bottom one never relegates.
- Who moves comes from the official standings order (scoring mode, tiebreak and
  shootouts included), so the build moves the players season end named. Two
  players tied on a line do not both cross it; the higher row wins, as on the
  standings. One exception: a player with no games keeps their division, even
  if their row sits in the up or down zone (`web/lib/season-finish-core.ts`).
- Legendary's soft size (6) is `topFixedSize` in the `placement_rules` config
  JSON, edited under "League-wide defaults" on the preview page.
- The organiser can change the counts per division on `/admin/divisions`
  (for example 1 up / 1 down in a small division), and those manual values
  are the source of truth. Each division's channel welcome and standings
  show its own stored counts, so players always see the real number. Do not
  "correct" stored counts to a size rule without asking the organiser.
- Building creates nothing in Discord. Channels and roles appear at
  activation.
- While the season is still a draft, the public season page `/seasons/{id}`
  lets an admin add an empty division to a tier or delete an empty one
  (`addDivisionToTier` / `deleteDivision` in `web/app/admin/seasons/actions.ts`).
  A new division takes the lowest free number in its tier, so deleting
  "Common 3" and adding again gives "Common 3" back, never "Common 5".
  Deleting refuses while the division has members or match rows.

## 3. Starting a season

`/admin/seasons`, "Start season", or set `Season.scheduledStartAt` and let the
bot's 60-second sweep activate it (`src/match-sweep.ts`). The button is the
same everywhere (`web/components/StartSeasonForm.tsx`) and warns when another
season is still running: step 1 below closes that season without final
placements. A scheduled start does the same with no warning, so end the old
season first.

`performSeasonActivation` (`web/lib/season-activation.ts`) does, in order:

1. Marks the previous active season ended and this one active; clears the
   scheduled start so the sweep cannot fire twice.
2. `lockDivisionSchedules` (`web/lib/lock-schedule.ts`): draws each
   division's opponent graph with `generateSchedule` and writes one PENDING
   0-0 `Match` row per pairing. Sets `Season.scheduleLocked`. Re-running never
   touches a row that already exists. This step sends no messages.
3. Unless `division_channels_disabled` is set, enqueues the Discord bootstrap
   (`season-discord-bootstrap.ts`): a season category, one channel and one
   role per division, and a "League Player - {season}" role. With channels
   disabled it posts the start announcement immediately instead.

When the last division's bootstrap job finishes, the bot
(`announceSeasonStartIfComplete` in `src/queue.ts`) claims
`startAnnouncedAt`, DMs every player their division and opponent list read
from the Match rows (`queueSeasonOnboardingDms`), pins the division welcome
in each channel, and posts to the announcements channel: "{season} is live!
Your matchups are in your DMs; if you need a reminder, click Who do I play?
under the quick actions in your division channel. Good luck."

So "matchups are DM'd" is true, but it is the bootstrap completion that sends
them, not the schedule lock.

## 4. During the season

Season checklist, "This season": "Set an end date", "Play matches" (opens
`/admin/matches?status=unplayed`), "Clear unfinished matches" (opens
`/admin/matches`), "Check for problems", "End the season". "Standings preview"
(best-N preview, tiebreak switch, shootout clean-up) and "Play times" are under
"Also useful".

Background work the bot does on its own: the match sweep every 60 seconds,
the standings channel refresh every 15 minutes, the shootout check whenever a
division completes all its matches (`src/shootout.ts`), the "still playing?"
roster check-in when an admin enqueues it, and the auto-open tick above.
Details in [matches-and-results.md](matches-and-results.md) and
[messages-and-dms.md](messages-and-dms.md).

## 5. Ending a season

Season checklist, "This season": "Check for problems", then "End the season",
with "Season winners" linked inside it. Afterwards, "Hall of Fame" and "Role
check" under "Also useful".

### Winners first

`/admin/seasons/{id}/winners` records each division's champion
(`Division.championPlayerId`). Champion Discord roles are a separate action,
"Award champion roles", on the public season page `/seasons/{id}`
(`awardSeasonChampionRoles` in `web/app/admin/seasons/bootstrap-actions.ts`).

### End season

`/admin/seasons/{id}/end` shows every division's old rank, new rank and
movement, warns about unplayed matches, and lists the three effects. The
button is "End season + apply ratings" with the confirm "End this season and
apply new ratings to every player? This rewrites all ratings and can't be
cleanly undone."

`endSeasonCore` (`web/lib/end-season.ts`) then:

1. Returns `already-ended` and does nothing if the season has an `endedAt`.
2. Loads standings through `loadDivisionStandingsFresh`, the same engine the
   public standings use, forced to recompute. Season 8 ranked from match rows
   alone, re-broke shootout ties alphabetically and told the wrong players
   they moved; the forced fresh read is the fix.
3. `computeRatingDeltas`: ranks everyone by tier, division and finish, then
   swaps the top `promoteCount` of each lower division with the bottom
   `relegateCount` of the division above. Produces a strict 1..N rating used
   to seed next season and a display rank that allows ties. Dropped players
   keep their old rating.
4. In one transaction writes `Player.rating`,
   `DivisionMember.finalGlobalRank`, and `Season.isActive=false, endedAt=now`.
5. `teardownSeasonDiscord`: deletes every division channel and role and the
   season category. Champion roles are kept. The shared League Player role is
   removed from members but not deleted. Failure here does not roll back the
   ratings.
6. Writes a `season.end` audit row and refreshes `#league-info`.
7. DMs every promoted or relegated player, plus the winner of the top
   division ("You won {division}!"), with a note that next season's divisions
   may be redrawn.

The same core backs `POST /api/admin/end-season` (bearer `ADMIN_TOKEN`).

End season does not build or open the next season. The auto-open tick and
the build steps above do that.

## Season checklist page, in full

`/admin/season-tools`. Two tracks. Each shows finished steps as one "done"
line, the current step as a card with its button, and later steps as links.
Home shows only the current step of each track. The rules are in
`web/lib/season-steps-core.ts`.

| Track | Step | Opens |
|---|---|---|
| This season | Set an end date | the season's settings |
| This season | Play matches | `/admin/matches?status=unplayed` |
| This season | Clear unfinished matches | `/admin/matches` |
| This season | Check for problems | `/admin/season-audit` |
| This season | End the season | `/admin/seasons/{id}/end`, plus "Season winners" |
| Next season | Open signups | `/admin/seasons` |
| Next season | Close signups | `/admin/seasons` |
| Next season | Build divisions | `/admin/signups/{id}/preview` |
| Next season | Arrange players | `/admin/signups/{id}/preview` |
| Next season | Start the season | the "Start season" button |

"This season" appears only while a season is active. "Next season" follows the
newest signup round, and goes back to "Open signups" once that round's season
is live or ended. Below the tracks: the "New players" card and "Also useful".

## Things to know that are not obvious

- Changing a division's up/down counts mid-season moves the lines on the
  standings straight away and changes who moves at season end.
- The fallback "N days after start" for auto-open is a trap for a season
  without a planned end date.
