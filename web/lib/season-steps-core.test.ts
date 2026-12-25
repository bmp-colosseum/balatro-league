import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  seasonSteps,
  currentStep,
  pickNextSeasonRound,
  needsAttention,
  type ActiveSeasonInput,
  type NextRoundInput,
  type NextDraftInput,
  type SeasonStepsInput,
  type Track,
} from "./season-steps-core.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0); // Thu 10 Dec 2026

function active(over: Partial<ActiveSeasonInput> = {}): ActiveSeasonInput {
  return {
    id: "s1",
    name: "Season 9",
    startedAtMs: NOW - 30 * DAY,
    scheduledEndAtMs: NOW + 20 * DAY,
    matchesDone: 142,
    matchesTotal: 198,
    unfinished: 56,
    auditErrors: 0,
    ...over,
  };
}

function round(over: Partial<NextRoundInput> = {}): NextRoundInput {
  return { id: "r1", status: "OPEN", signedUp: 71, closesAtMs: Date.UTC(2026, 11, 12), signupsClosed: false, ...over };
}

function input(over: Partial<SeasonStepsInput> = {}): SeasonStepsInput {
  return { nowMs: NOW, active: active(), round: null, draft: null, ...over };
}

function statuses(t: Track): Record<string, string> {
  return Object.fromEntries(t.steps.map((s) => [s.key, s.status]));
}

describe("this season: the current step", () => {
  it.each<{ name: string; a: Partial<ActiveSeasonInput>; key: string }>([
    { name: "no end date -> set an end date", a: { scheduledEndAtMs: null }, key: "end-date" },
    { name: "no end date wins even when everything else is done", a: { scheduledEndAtMs: null, unfinished: 0 }, key: "end-date" },
    { name: "end more than 3 days away -> play matches", a: { scheduledEndAtMs: NOW + 4 * DAY }, key: "play" },
    { name: "end exactly 3 days away, matches left -> clear", a: { scheduledEndAtMs: NOW + 3 * DAY }, key: "clear" },
    { name: "end tomorrow, matches left -> clear", a: { scheduledEndAtMs: NOW + DAY }, key: "clear" },
    { name: "end date passed, matches left -> clear", a: { scheduledEndAtMs: NOW - 2 * DAY }, key: "clear" },
    { name: "all played, audit errors -> check", a: { scheduledEndAtMs: NOW + DAY, unfinished: 0, auditErrors: 2 }, key: "check" },
    { name: "all played, clean audit -> end", a: { scheduledEndAtMs: NOW + DAY, unfinished: 0, auditErrors: 0 }, key: "end" },
    { name: "all played, audit unknown -> end", a: { scheduledEndAtMs: NOW + DAY, unfinished: 0, auditErrors: null }, key: "end" },
    { name: "all played early, far from the end, errors -> check", a: { scheduledEndAtMs: NOW + 20 * DAY, unfinished: 0, auditErrors: 1 }, key: "check" },
    { name: "all played early, far from the end, clean -> end", a: { scheduledEndAtMs: NOW + 20 * DAY, unfinished: 0 }, key: "end" },
    { name: "no matches at all and far from the end -> play", a: { matchesTotal: 0, matchesDone: 0, unfinished: 0 }, key: "play" },
  ])("$name", ({ a, key }) => {
    const r = seasonSteps(input({ active: active(a) }));
    expect(r.thisSeason.currentKey).toBe(key);
    expect(currentStep(r.thisSeason)?.key).toBe(key);
    expect(r.thisSeason.steps.filter((s) => s.status === "current")).toHaveLength(1);
  });

  it("lists the five steps in order with the real detail text", () => {
    const t = seasonSteps(input()).thisSeason;
    expect(t.steps.map((s) => s.key)).toEqual(["end-date", "play", "clear", "check", "end"]);
    expect(t.steps[1]?.detail).toBe("142 of 198 done");
    expect(t.steps[0]?.detail).toBe("Ends in 20 days");
  });

  it("Play links to the unplayed tab and Clear to the Open tab, both for this season", () => {
    const t = seasonSteps(input()).thisSeason;
    expect(t.steps.find((s) => s.key === "play")?.href).toBe("/admin/matches?status=unplayed&season=s1");
    expect(t.steps.find((s) => s.key === "clear")?.href).toBe("/admin/matches?season=s1");
  });

  it("puts Season winners inside the End step and nowhere else", () => {
    const t = seasonSteps(input()).thisSeason;
    const withLinks = t.steps.filter((s) => (s.extraLinks ?? []).length > 0);
    expect(withLinks.map((s) => s.key)).toEqual(["end"]);
    expect(withLinks[0]?.extraLinks?.[0]?.href).toBe("/admin/seasons/s1/winners");
    expect(t.steps[4]?.href).toBe("/admin/seasons/s1/end");
  });

  it("marks done only what the data proves", () => {
    const r = seasonSteps(input({ active: active({ unfinished: 0, auditErrors: 0, scheduledEndAtMs: NOW + DAY }) }));
    expect(statuses(r.thisSeason)).toEqual({
      "end-date": "done",
      play: "done",
      clear: "done",
      check: "done",
      end: "current",
    });
  });

  it("does not claim the audit is done when it is unknown", () => {
    const r = seasonSteps(input({ active: active({ unfinished: 0, auditErrors: null, scheduledEndAtMs: NOW + DAY }) }));
    expect(statuses(r.thisSeason).check).toBe("todo");
  });
});

describe("no active season", () => {
  it("has no steps for this season", () => {
    const r = seasonSteps(input({ active: null }));
    expect(r.thisSeason).toEqual({ steps: [], currentKey: null });
    expect(currentStep(r.thisSeason)).toBeNull();
  });

  it("no seasons and no rounds at all: next season starts at Open signups", () => {
    const r = seasonSteps({ nowMs: NOW, active: null, round: null, draft: null });
    expect(r.nextSeason.currentKey).toBe("open");
    expect(statuses(r.nextSeason)).toEqual({
      open: "current",
      close: "todo",
      build: "todo",
      arrange: "todo",
      start: "blocked",
    });
    expect(r.nextSeason.steps[4]?.detail).toBe("Build the divisions first.");
  });
});

describe("next season: the current step", () => {
  it.each<{ name: string; round: NextRoundInput | null; draft: NextDraftInput | null; key: string }>([
    { name: "no round -> open signups", round: null, draft: null, key: "open" },
    { name: "open round -> close signups", round: round(), draft: null, key: "close" },
    { name: "closed round, no draft -> build divisions", round: round({ status: "CLOSED", signupsClosed: true }), draft: null, key: "build" },
    {
      name: "built round with an empty draft -> build divisions again",
      round: round({ status: "BUILT", signupsClosed: true }),
      draft: { memberCount: 0 },
      key: "build",
    },
    {
      name: "built round with players -> arrange players",
      round: round({ status: "BUILT", signupsClosed: true }),
      draft: { memberCount: 40 },
      key: "arrange",
    },
    {
      name: "built round still taking signups -> arrange players",
      round: round({ status: "BUILT", signupsClosed: false }),
      draft: { memberCount: 40 },
      key: "arrange",
    },
  ])("$name", ({ round: r, draft, key }) => {
    const res = seasonSteps(input({ active: null, round: r, draft }));
    expect(res.nextSeason.currentKey).toBe(key);
    expect(res.nextSeason.steps.filter((s) => s.status === "current")).toHaveLength(1);
  });

  it("close detail names the count and the weekday", () => {
    const t = seasonSteps(input({ round: round({ closesAtMs: Date.UTC(2026, 11, 12, 18) }) })).nextSeason;
    expect(t.steps[1]?.detail).toBe("71 signed up, closes Sat, Dec 12 (UTC)");
  });

  it("the date is the UTC day even late in the evening", () => {
    const t = seasonSteps(input({ round: round({ closesAtMs: Date.UTC(2026, 11, 12, 23, 59) }) })).nextSeason;
    expect(t.steps[1]?.detail).toBe("71 signed up, closes Sat, Dec 12 (UTC)");
  });

  it("close detail says closed once signups are closed", () => {
    const t = seasonSteps(input({ round: round({ status: "CLOSED", signupsClosed: true }) })).nextSeason;
    expect(t.steps[1]?.detail).toBe("71 signed up, closed");
    expect(t.steps[1]?.status).toBe("done");
  });

  it("between seasons (nothing active, draft ready) arranges, and Start is a plain todo", () => {
    const t = seasonSteps(
      input({ active: null, round: round({ status: "BUILT", signupsClosed: true }), draft: { memberCount: 30 } }),
    ).nextSeason;
    expect(statuses(t)).toEqual({ open: "done", close: "done", build: "done", arrange: "current", start: "todo" });
    expect(t.steps[4]?.detail).toBe("Starts the new season and sets up every match.");
  });

  it("tells the truth about starting while a season is running: it is not blocked", () => {
    const t = seasonSteps(
      input({ round: round({ status: "BUILT", signupsClosed: true }), draft: { memberCount: 30 } }),
    ).nextSeason;
    expect(t.steps[4]?.status).toBe("todo");
    expect(t.steps[4]?.detail).toContain("ends the running season without final placements");
  });

  it("never claims Arrange or Start are done", () => {
    const t = seasonSteps(
      input({ round: round({ status: "BUILT", signupsClosed: true }), draft: { memberCount: 30 } }),
    ).nextSeason;
    expect(t.steps.find((s) => s.key === "arrange")?.status).not.toBe("done");
    expect(t.steps.find((s) => s.key === "start")?.status).not.toBe("done");
  });
});

describe("pickNextSeasonRound", () => {
  it.each([
    { name: "none", rounds: [], idx: null },
    { name: "newest round that is still a draft", rounds: [{ seasonLiveOrEnded: false }], idx: 0 },
    { name: "newest round whose season is live", rounds: [{ seasonLiveOrEnded: true }], idx: null },
    {
      name: "never falls through to an older abandoned round",
      rounds: [{ seasonLiveOrEnded: true }, { seasonLiveOrEnded: false }],
      idx: null,
    },
    {
      name: "looks only at the newest even when an older one is also a draft",
      rounds: [{ seasonLiveOrEnded: false }, { seasonLiveOrEnded: false }],
      idx: 0,
    },
  ])("$name", ({ rounds, idx }) => {
    expect(pickNextSeasonRound(rounds)).toBe(idx === null ? null : rounds[idx]);
  });

  it("newest round CLOSED but its season is live: the next-season step is open signups", () => {
    const closedLive = { ...round({ status: "CLOSED", signupsClosed: true }), seasonLiveOrEnded: true };
    const picked = pickNextSeasonRound([closedLive]);
    const res = seasonSteps(input({ round: picked, draft: picked ? { memberCount: 40 } : null }));
    expect(picked).toBeNull();
    expect(res.nextSeason.currentKey).toBe("open");
  });
});

describe("needsAttention", () => {
  const none = { disputedMatches: 0, unreadDms: 0, round: null, draft: null };
  it("is empty when nothing is waiting", () => {
    expect(needsAttention(none)).toEqual([]);
  });
  it("lists disputes then messages, singular and plural", () => {
    const items = needsAttention({ ...none, disputedMatches: 1, unreadDms: 3 });
    expect(items.map((i) => i.text)).toEqual(["1 disputed match", "3 unread messages"]);
    expect(items[0]?.href).toBe("/admin/matches?status=disputed");
  });
  it("flags a built draft with nobody in it", () => {
    const items = needsAttention({ ...none, round: round({ status: "BUILT", signupsClosed: true }), draft: { memberCount: 0 } });
    expect(items.map((i) => i.key)).toEqual(["empty-draft"]);
  });
  it("flags signups still open after the divisions were built", () => {
    const items = needsAttention({ ...none, round: round({ status: "BUILT", signupsClosed: false }), draft: { memberCount: 9 } });
    expect(items.map((i) => i.key)).toEqual(["signups-open-after-build"]);
  });
  it("says nothing about a healthy built draft or an open round", () => {
    expect(needsAttention({ ...none, round: round({ status: "BUILT", signupsClosed: true }), draft: { memberCount: 9 } })).toEqual([]);
    expect(needsAttention({ ...none, round: round(), draft: null })).toEqual([]);
  });
});

describe("properties", () => {
  const activeArb = fc.record({
    id: fc.constant("s1"),
    name: fc.constant("Season"),
    startedAtMs: fc.constant(NOW - 30 * DAY),
    scheduledEndAtMs: fc.option(fc.integer({ min: -10, max: 40 }).map((d) => NOW + d * DAY), { nil: null }),
    matchesDone: fc.nat(300),
    matchesTotal: fc.nat(300),
    unfinished: fc.nat(300),
    auditErrors: fc.option(fc.nat(10), { nil: null }),
  });
  const roundArb = fc.option(
    fc.record({
      id: fc.constant("r1"),
      status: fc.constantFrom("OPEN" as const, "CLOSED" as const, "BUILT" as const),
      signedUp: fc.nat(500),
      closesAtMs: fc.option(fc.integer({ min: 0, max: 30 }).map((d) => NOW + d * DAY), { nil: null }),
      signupsClosed: fc.boolean(),
    }),
    { nil: null },
  );
  const draftArb = fc.option(fc.record({ memberCount: fc.nat(80) }), { nil: null });
  const inputArb = fc.record({
    nowMs: fc.constant(NOW),
    active: fc.option(activeArb, { nil: null }),
    round: roundArb,
    draft: draftArb,
  });

  it("each track has at most one current step, and it matches currentKey", () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const r = seasonSteps(i);
        for (const t of [r.thisSeason, r.nextSeason]) {
          const cur = t.steps.filter((s) => s.status === "current");
          expect(cur.length).toBeLessThanOrEqual(1);
          expect(cur[0]?.key ?? null).toBe(t.currentKey);
        }
      }),
    );
  });

  it("this season always has exactly one current step when a season is active, none otherwise", () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const r = seasonSteps(i);
        expect(r.thisSeason.steps.filter((s) => s.status === "current")).toHaveLength(i.active ? 1 : 0);
      }),
    );
  });

  it("a step is only done when the data says so", () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const r = seasonSteps(i);
        const s = statuses(r.thisSeason);
        const a = i.active;
        if (a) {
          if (s["end-date"] === "done") expect(a.scheduledEndAtMs).not.toBeNull();
          if (s.play === "done" || s.clear === "done") {
            expect(a.unfinished).toBe(0);
            expect(a.matchesTotal).toBeGreaterThan(0);
          }
          if (s.check === "done") {
            expect(a.unfinished).toBe(0);
            expect(a.auditErrors).toBe(0);
          }
          expect(s.end).not.toBe("done");
        }
        const n = statuses(r.nextSeason);
        const built = !!i.round && !!i.draft && i.draft.memberCount > 0;
        if (n.open === "done") expect(i.round).not.toBeNull();
        if (n.close === "done") expect(i.round?.signupsClosed).toBe(true);
        if (n.build === "done") expect(built).toBe(true);
        expect(n.arrange).not.toBe("done");
        expect(n.start).not.toBe("done");
        expect(n.start === "blocked").toBe(!built);
      }),
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        expect(seasonSteps(i)).toEqual(seasonSteps(i));
      }),
    );
  });
});
