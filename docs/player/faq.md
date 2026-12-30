# FAQ

Quick answers. See [rules.md](rules.md) and [standings.md](standings.md) for the
full versions.

### How do I join?
When a season's signups are open, click **Sign Up** in `#league-signups`, or go to
`/join` on the site. Between seasons, open your profile and turn on **🔔 Notify**
(get a DM when signups open) or **🔁 Auto-sign-up** (get entered automatically).

### What happens when I sign in on the site?
Clicking a gated link while logged out (Report a match, Players) sends you to Discord
login, then brings you back to that exact page afterward. Landing on `/auth/signin`
directly (not via a gated link) takes you to your profile instead. If a sign-in doesn't
go through, you return to the sign-in page with a message; try again and you'll still
end up on the page you wanted.

### How am I placed into a division?
The admins seed you, weighing — **in order** — your **previous-season finish** (if
any), your **Balatro ranked MMR**, and their **judgment**. So returning players are
anchored by last season's result, brand-new players start from BMP MMR, and the
admins reconcile the rest. It's a judgment call, not an automatic formula.

### What does my rank mean?
Inside a division you're ranked `1, 2, 3…` by **points** (then tiebreakers). Across
the whole league you also have a **global rank** that updates at season end and
decides next season's placement.

### How does scoring work?
A best-of-2 set: **2-0 = 3 points**, **1-1 = 1 point each**, **0-2 = 0**.

### We're tied on points — who's ahead?
In order: **more wins** → **head-to-head** (if one of you swept the other **2-0**) →
a **BO1 showdown** between you. For a **3+-way** tie it's **lives** instead of a
showdown. If nothing separates you, it's a **real tie** and you **share the rank**
(`#2 #2`). Full detail in [standings.md](standings.md).

### What's a showdown?
A single **BO1** to break a tie between **two** players still level after points,
wins, and head-to-head. Winner ranks higher; it doesn't change anyone's points.
(These often decide the promotion/relegation boundary.)

### What about a 3-way (or bigger) tie?
A showdown is only between two players, so a **3+-way tie is broken by lives** — each
player's net life differential (lives you kept winning, minus opponents' lives kept
beating you). An admin applies it.

### How do I play a match?
`/start-match @opponent` for the guided ban/pick flow (recommended), or play in BMP
and `/report @opponent result:2-0`. Manual reports count right away, no confirmation
needed.

### How does the deck ban/pick work?
From a pool of 9: first player bans 1, second bans 3, first bans 3 more, then the
second player picks 1 of the final 2. That's the deck/stake you play. Game 2's
ban-first is chosen by game 1's loser.

### What are "lives"?
Games are played with 4 lives. The winner of each game records how many they had
left — it's used as a **tiebreaker reference** for close ties.

### My opponent disconnected / the score is wrong / they won't schedule — what do I do?
Use the **DC** button mid-game, press **Report a problem** on the result post if a
score is wrong (or open a ticket), and message a **helper** (`/helper`) for
scheduling problems — ideally before the deadline. See [reporting.md](reporting.md).

### How do promotions work?
At season end, the top finishers in each division move **up** a tier and the bottom
finishers move **down**. The exact counts are set per season and shown on the season
page.

### Where do I see my stats?
Your profile (click your name, or `/me`): match history, win rates, most-played and
most-banned decks/stakes, traits, and your season-by-season record. League-wide
stats live at `/stats`.

### What are traits?
Fun cosmetic badges earned automatically from how you play (your bans/picks/wins).
Browse the catalog at `/traits`.
