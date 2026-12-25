# Admin guide

Task by task, as clicks on the current admin UI. Labels are quoted as
rendered, minus leading emoji. Admin pages require the ADMIN tier or above
(`web/lib/admin.ts`); the HELPER tier exists but is redirected away from every
admin page today.

Navigation (`web/lib/nav-links.ts`):

The menu is two rows with no dropdowns. The top row is the sections; the second
row is the pages of the section you are in. On a phone each row scrolls
sideways.

- "Home" = `/admin`: "Do this next" (the current step for this season and for
  next season), "Needs attention" (disputed matches in the current season,
  unread messages, divisions built with nobody in them, signups still open
  after building), and a player/division finder.
- "Season": Checklist (`/admin/season-tools`), Signups, Seasons, Divisions,
  Standings preview.
- "Matches": All matches, Schedule check, Participation, At stake.
- "Messages" = `/admin/messages`, with tabs including Inbox (player DMs),
  Sent, Failed, Transcripts.
- "Settings": Site settings (devops only), Config, Traits, Deck Bans, Avoided
  Pairs, Bans, MMR.
- "System": Activity, Play times, Ops (devops only), Host, Role check, Admin
  log, Season check.

Division admin tools are on the public division page `/divisions/{id}` under
"Admin tools", visible to admins only. Roster tools are on `/seasons/{id}`
under "Roster tools". Neither is in the nav.

## Drop a player

1. Open `/divisions/{id}`, "Admin tools", Members table, and press "Drop..."
   on the player's row. (The same "Drop..." link is in the Admin card on
   `/profile/{id}`.) Both open the drop preview at
   `/admin/divisions/{id}/drop/{playerId}`. Nothing is changed yet.
2. Read the one-sentence summary at the top: it says whether everyone can
   keep a full schedule and what that takes. Under best-N scoring a line also
   says how many results per player count after the drop.
3. Compare the option cards, each showing exactly what it would do:
   - Replace: allowed only while no result is recorded for the player; the
     card links to the season's roster tools, where the replace form lives.
   - Drop and refill: their unplayed matches are removed and replacements are
     drawn (the whole division is redrawn if nothing has been played yet).
   - Drop and re-pair: shown only when it does better than a refill. It also
     removes some unplayed matches between the remaining players ("A vs B is
     removed") so that everyone can reach a full schedule.
   - Drop with no new matches: opponents end one match short.
   The recommended card is marked. An option that cannot be used is greyed
   out with the reason.
4. Optionally type a reason, press the option's button and confirm the dialog.
5. Result: unplayed matches against them are removed, played ones stand,
   affected players are DM'd, standings recompute. Their division Discord
   role (and channel access) is removed; the season League Player role stays
   since they still took part this season.

Details in
[scheduling-and-roster-changes.md](scheduling-and-roster-changes.md).

## Add a player mid-season

1. `/divisions/{id}`, "Admin tools", card "Add player by Discord ID".
2. Enter the Discord ID (optional display name) and press "Add to division".
3. The division is patched or redrawn (only redrawn if nothing has been
   played and the slate would be uneven). Affected players are DM'd.

To replace a departing player one-for-one before any result exists, use
"Replace" (same page or `/seasons/{id}`) and enter the newcomer's Discord ID;
the newcomer inherits the schedule and is DM'd it.

## Reinstate a dropped player

1. `/profile/{id}`, press "Reinstate", or `/divisions/{id}`, "Admin tools",
   press "Reactivate" -- both buttons now do the same thing.
2. The player becomes ACTIVE, the schedule is re-synced so they get matches
   again (DMs go out to anyone whose matchups change), and their division
   Discord role is restored.

## Fix a result

1. `/admin/matches` opens on matches that still need something. For a finished
   one, use the "Recorded" tab. Filter by division or search a name.
2. Open the match row, pick the correct result in the dropdown and press "Set".
3. To remove a result entirely press "Undo" and confirm ("Standings fall back
   to the next tiebreaker."). There is no undo of Undo.
4. A reported result counts immediately now -- there's no Confirm/Dispute
   step for a new report. A player who thinks a result is wrong presses
   "Report a problem" on the result post (or runs `/support`), which opens a
   support ticket for staff, not a dispute. The "Recorded" vs "Disputer
   says" picker ("Accept proposed", "Keep original", or enter a result and
   "Apply") still shows for matches disputed before this change and still
   works the same way; nothing new can reach that state.

A forfeit or void for one player: `/divisions/{id}`, "Admin tools", "DQ
(forfeit)" gives their opponents 2-0 and keeps the player active; "Void
player" cancels all their games and drops them. Many at once: Matches page,
"Select all shown", pick Void or a forfeit, "Preview", "Apply to N
match(es)".

## Resolve a tie

Check the season's tiebreak mode first (`/admin/standings-preview`, the
`tiebreak` control). Rules in [standings-and-tiebreaks.md](standings-and-tiebreaks.md).

- Lives mode: most ties resolve themselves. A two-way tie on a promotion or
  relegation line with no separating lives can be settled by a shootout; the
  bot DMs both players when the division completes. To record one by hand:
  `/divisions/{id}`, "Admin tools", "Shootouts", pick the two players and
  the winner, "Record shootout".
- Chain mode: `/divisions/{id}`, "Admin tools", "Resolve a tie (any size)",
  type a placement number per tied player (1 = winner), press "Resolve
  tie". Under lives this form is replaced by a note pointing to the
  standings preview.
- After switching a season to lives, run "Shootout clean-up" on
  `/admin/standings-preview` to delete admin-recorded showdowns that lives
  now decides the same way.

## End a season

1. `/admin/season-tools`, "This season", "Check for problems": clear every finding
   (open matches, unresolved ties, missing champions).
2. "Season winners" (under "End the season"): set each division's champion on
   `/admin/seasons/{id}/winners`. Award champion roles from `/seasons/{id}`,
   "Award champion roles".
3. "End the season": review the movement preview on
   `/admin/seasons/{id}/end`, press "End season + apply ratings", confirm.
4. Afterwards, from "Also useful": "Hall of Fame" to check the page and "Role
   check".

Effects and order in [season-lifecycle.md](season-lifecycle.md#5-ending-a-season).
Division channels and roles are deleted by this step.

## Open and close signups

- Open: `/admin/seasons`, season card, "Open signups for this season", then
  "Open signups". Or let the auto-open tick do it N days before the planned
  end (`signups_auto_open_days`, default 7).
- Close: same card, "Close signups". "Reopen" reverses. Nothing closes
  signups on its own.

## Build and start a season

1. Season checklist, "Next season", "Build divisions". Choose how many Rare,
   Uncommon and Common divisions you want (or press "Use last season's numbers") and press "Update preview". The preview shows the real
   size of every division. Press "Build the draft".
2. Arrange players on the same page. Tick several (or "Select all" on a
   division), pick a division in the bar at the bottom and press "Move". Or
   use one row's "move" list, or drag with a mouse. "Undo" reverses the last
   move. Everything saves by itself.
3. Wrong number of divisions? Open "How many divisions? Lay the draft out
   again", choose, "Preview", then "Redo this draft". Hand moves are lost;
   players you added by hand stay.
4. Adjust opponents per player or promote/relegate counts on
   `/admin/divisions` if needed.
5. End the running season first. "Start season" warns when one is still
   running, because starting closes it without saving final placements.
6. "Start season". This locks schedules, creates channels and roles, and once
   bootstrap finishes DMs every player their matchups and posts the start
   announcement.

## Send the welcome guide

1. `/admin/season-tools`, "New players" card.
2. "Preview: DM the guide to me" to read the three DMs yourself.
3. "Send to all N new players", confirm. Players already sent it are skipped.

## Reply to a player's DM

1. `/admin/messages`, Inbox tab. Unread count shows on the nav badge.
2. Expand the conversation, type in the reply box, press Send. The reply
   quotes their latest unanswered message and marks the backlog replied.
3. "Mark all read", "Archive" and "Unarchive" per conversation. "New DM"
   sends an ad-hoc message from the bot.

## Change a setting

Two places:

- `/admin/config` (any admin): key-value `LeagueConfig` rows grouped as
  Categories, Channels and external, Mode (`signups_only_mode`,
  `division_channels_disabled`), Season (`season_length_days` default 14,
  `signups_auto_open_days` default 7), Community channels, Public/join, BMP
  (`bmp_current_season`, `dm_panels_enabled`, `tiebreak_buffer_days` default
  2). "Save" per row; "clear" asks "Clear this config value?". Role bindings
  (Discord role to tier) are at the bottom, owner only.
- `/admin/settings` (owner or devops): rules templates with
  `matchInviteExpiryMinutes` (5), `reportAutoConfirmSeconds` (120) and
  `firstPickMode` (LOSER_CHOOSES or ALTERNATE). "Save changes".

Both apply live. The bot caches settings for 30 seconds
(`web/lib/league-settings.ts`, `TTL_MS`). No restart.

Scoring points and the ban/pick counts are constants in code, not settings.

## Refresh the bot's posts

From Discord as an admin: `/league refresh-messages` re-renders the pinned
posts (`#league-info`, queue, "Start a match", challenges how-to, bot status,
quick-roll bar, division welcomes). See [messages-and-dms.md](messages-and-dms.md).

## Things to know that are not obvious

- Player DMs are the Inbox tab inside Messages.
- Roster tools are on `/seasons/{id}`, not in the nav.
- "Remove" on the division page hard-deletes a membership and all its
  matches; it asks for confirmation first, same as Drop.
