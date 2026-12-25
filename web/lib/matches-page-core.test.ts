import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  toPageStatus,
  matchesStatusFilter,
  parseStatusFilter,
  parseOlderThanDays,
  parsePlayerFilter,
  matchesPlayerFilter,
  involvesDroppedPlayer,
  filterMatchRows,
  groupMatchRows,
  resolveSeasonId,
  statusTabCounts,
  buildFilterQuery,
  isActionableSuggestion,
  STATUS_TABS,
  type FilterParams,
  type StatusFilter,
  type MatchPageRow,
  type MatchPageFilters,
  type MatchPageStatus,
  type PlayerHandleInfo,
  type PlayerStanding,
  type Suggestion,
  type SeasonOption,
} from "./matches-page-core.js";
import type { RowStatus } from "./bulk-resolve-core.js";

const NOW = new Date("2026-06-15T00:00:00Z");

function standing(overrides: Partial<PlayerStanding> = {}): PlayerStanding {
  return {
    playerId: "p1",
    displayName: "Alice",
    memberStatus: "ACTIVE",
    droppedAt: null,
    checkinStatus: null,
    checkinAt: null,
    checkinIssue: null,
    ...overrides,
  };
}

const LEAVE: Suggestion = { action: "leave", reason: "leave -- both active and recent" };

function row(overrides: Partial<MatchPageRow> = {}): MatchPageRow {
  return {
    matchId: "m1",
    divisionId: "d1",
    divisionName: "Division 1",
    tierName: "Rare",
    tierPosition: 2,
    format: "LEAGUE_BO2",
    pageStatus: "PENDING",
    playerA: standing({ playerId: "p1", displayName: "Alice" }),
    playerB: standing({ playerId: "p2", displayName: "Bob" }),
    gamesWonA: 0,
    gamesWonB: 0,
    forfeit: false,
    lastTouchedAt: NOW,
    daysSinceTouch: 0,
    suggestion: LEAVE,
    dispute: null,
    ...overrides,
  };
}

describe("toPageStatus", () => {
  it.each<{ status: RowStatus; expected: MatchPageStatus }>([
    { status: "PENDING", expected: "PENDING" },
    { status: "DISPUTED", expected: "DISPUTED" },
    { status: "UNPLAYED_SCHEDULED", expected: "UNPLAYED_SCHEDULED" },
    { status: "OTHER", expected: "RECORDED" },
  ])("$status -> $expected", ({ status, expected }) => {
    expect(toPageStatus(status)).toBe(expected);
  });
});

describe("parseStatusFilter / parseOlderThanDays", () => {
  it.each<{ raw: string | undefined; expected: string }>([
    { raw: undefined, expected: "open" },
    { raw: "", expected: "open" },
    { raw: "bogus", expected: "open" },
    { raw: "open", expected: "open" },
    { raw: "pending", expected: "pending" },
    { raw: "disputed", expected: "disputed" },
    { raw: "unplayed", expected: "unplayed" },
    { raw: "recorded", expected: "recorded" },
    { raw: "all", expected: "all" },
  ])("parseStatusFilter($raw) -> $expected", ({ raw, expected }) => {
    expect(parseStatusFilter(raw)).toBe(expected);
  });

  it.each<{ raw: string | undefined; expected: number | undefined }>([
    { raw: undefined, expected: undefined },
    { raw: "", expected: undefined },
    { raw: "abc", expected: undefined },
    { raw: "-5", expected: undefined },
    { raw: "0", expected: 0 },
    { raw: "7", expected: 7 },
    { raw: "7.9", expected: 7 },
  ])("parseOlderThanDays($raw) -> $expected", ({ raw, expected }) => {
    expect(parseOlderThanDays(raw)).toBe(expected);
  });
});

describe("parsePlayerFilter", () => {
  it.each<{ raw: string | undefined; expected: string | undefined }>([
    { raw: undefined, expected: undefined },
    { raw: "", expected: undefined },
    { raw: "   ", expected: undefined },
    { raw: "Alice", expected: "Alice" },
    { raw: "  Alice  ", expected: "Alice" },
  ])("parsePlayerFilter($raw) -> $expected", ({ raw, expected }) => {
    expect(parsePlayerFilter(raw)).toBe(expected);
  });
});

describe("matchesPlayerFilter", () => {
  const handles = new Map<string, PlayerHandleInfo>([
    ["p1", { discordId: "111", username: "alice_handle" }],
    ["p2", { discordId: "222", username: null }],
  ]);
  const testRow = row({
    playerA: standing({ playerId: "p1", displayName: "Alice" }),
    playerB: standing({ playerId: "p2", displayName: "Bob" }),
  });

  it.each<{ name: string; query: string | undefined; expected: boolean }>([
    { name: "undefined query -- no filter, matches", query: undefined, expected: true },
    { name: "empty query -- no filter, matches", query: "", expected: true },
    { name: "matches player A's name", query: "ali", expected: true },
    { name: "matches player A's name, case-insensitive", query: "ALICE", expected: true },
    { name: "matches player B's name", query: "bob", expected: true },
    { name: "matches player A's handle", query: "handle", expected: true },
    { name: "matches player A's handle, case-insensitive", query: "ALICE_HANDLE", expected: true },
    { name: "no match on name or handle", query: "charlie", expected: false },
    { name: "player with no username -- name still matches", query: "bob", expected: true },
  ])("$name", ({ query, expected }) => {
    expect(matchesPlayerFilter(testRow, handles, query)).toBe(expected);
  });

  it("unknown playerId (no handle entry) still matches on name", () => {
    const noHandles = new Map<string, PlayerHandleInfo>();
    expect(matchesPlayerFilter(testRow, noHandles, "alice")).toBe(true);
  });

  it("unknown playerId with a non-matching query misses", () => {
    const noHandles = new Map<string, PlayerHandleInfo>();
    expect(matchesPlayerFilter(testRow, noHandles, "handle")).toBe(false);
  });
});

describe("matchesStatusFilter", () => {
  it.each<{ pageStatus: MatchPageStatus; filter: ReturnType<typeof parseStatusFilter>; expected: boolean }>([
    { pageStatus: "PENDING", filter: "all", expected: true },
    { pageStatus: "PENDING", filter: "pending", expected: true },
    { pageStatus: "PENDING", filter: "disputed", expected: false },
    { pageStatus: "DISPUTED", filter: "disputed", expected: true },
    { pageStatus: "UNPLAYED_SCHEDULED", filter: "unplayed", expected: true },
    { pageStatus: "RECORDED", filter: "recorded", expected: true },
    { pageStatus: "RECORDED", filter: "pending", expected: false },
    { pageStatus: "PENDING", filter: "open", expected: true },
    { pageStatus: "DISPUTED", filter: "open", expected: true },
    { pageStatus: "UNPLAYED_SCHEDULED", filter: "open", expected: true },
    { pageStatus: "RECORDED", filter: "open", expected: false },
    { pageStatus: "RECORDED", filter: "all", expected: true },
  ])("$pageStatus vs $filter -> $expected", ({ pageStatus, filter, expected }) => {
    expect(matchesStatusFilter(pageStatus, filter)).toBe(expected);
  });
});

describe("open default and tab counts", () => {
  const rows = [
    row({ matchId: "disputed-1", divisionId: "d1", pageStatus: "DISPUTED" }),
    row({ matchId: "pending-1", divisionId: "d1", pageStatus: "PENDING", daysSinceTouch: 9 }),
    row({ matchId: "pending-2", divisionId: "d2", pageStatus: "PENDING" }),
    row({ matchId: "unplayed-1", divisionId: "d2", pageStatus: "UNPLAYED_SCHEDULED" }),
    row({ matchId: "recorded-1", divisionId: "d1", pageStatus: "RECORDED" }),
    row({ matchId: "recorded-2", divisionId: "d2", pageStatus: "RECORDED" }),
  ];
  const base: MatchPageFilters = { status: "open", droppedOnly: false };

  it("no status in the URL filters to open matches only", () => {
    const filters = { ...base, status: parseStatusFilter(undefined) };
    expect(filterMatchRows(rows, filters).map((r) => r.matchId)).toEqual([
      "disputed-1",
      "pending-1",
      "pending-2",
      "unplayed-1",
    ]);
  });

  it("an explicit all still shows recorded matches", () => {
    const filters = { ...base, status: parseStatusFilter("all") };
    expect(filterMatchRows(rows, filters)).toHaveLength(6);
  });

  it("counts every tab with no other filter", () => {
    expect(statusTabCounts(rows, base)).toEqual({
      open: 4,
      disputed: 1,
      pending: 2,
      unplayed: 1,
      recorded: 2,
      all: 6,
    });
  });

  it("counts respect an active division filter", () => {
    expect(statusTabCounts(rows, { ...base, divisionId: "d1" })).toEqual({
      open: 2,
      disputed: 1,
      pending: 1,
      unplayed: 0,
      recorded: 1,
      all: 3,
    });
  });

  it("counts respect the older-than filter and ignore the status passed in", () => {
    const counts = statusTabCounts(rows, { ...base, status: "recorded", olderThanDays: 5 });
    expect(counts.open).toBe(1);
    expect(counts.recorded).toBe(0);
    expect(counts.all).toBe(1);
  });

  it("each tab count equals the length of the list that tab shows", () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATUS_TABS), fc.constantFrom<string | undefined>(undefined, "d1", "d2"), (tab, divisionId) => {
        const filters: MatchPageFilters = { ...base, divisionId };
        expect(statusTabCounts(rows, filters)[tab]).toBe(filterMatchRows(rows, { ...filters, status: tab }).length);
      }),
    );
  });
});

describe("buildFilterQuery", () => {
  it.each<{ name: string; params: FilterParams; override?: StatusFilter; expected: string }>([
    { name: "nothing set", params: {}, expected: "" },
    { name: "default status is left out", params: { status: "open" }, expected: "" },
    { name: "junk status collapses to the default", params: { status: "bogus" }, expected: "" },
    { name: "explicit all is kept", params: { status: "all" }, expected: "status=all" },
    { name: "old pending link keeps working", params: { status: "pending" }, expected: "status=pending" },
    {
      name: "all filters survive",
      params: { season: "s1", division: "d1", status: "recorded", olderThan: "7", dropped: "1", player: "bob" },
      expected: "season=s1&division=d1&status=recorded&olderThan=7&dropped=1&player=bob",
    },
    { name: "dropped other than 1 is ignored", params: { dropped: "0" }, expected: "" },
    { name: "tab override beats the current status", params: { status: "all", division: "d1" }, override: "open", expected: "division=d1" },
    { name: "tab override to all", params: { division: "d1" }, override: "all", expected: "division=d1&status=all" },
  ])("$name", ({ params, override, expected }) => {
    expect(buildFilterQuery(params, override)).toBe(expected);
  });

  it("round-trips every status through the parser", () => {
    for (const tab of STATUS_TABS) {
      const qs = new URLSearchParams(buildFilterQuery({}, tab));
      expect(parseStatusFilter(qs.get("status") ?? undefined)).toBe(tab);
    }
  });
});

describe("isActionableSuggestion", () => {
  it.each<{ action: Suggestion["action"]; expected: boolean }>([
    { action: "leave", expected: false },
    { action: "void", expected: true },
    { action: "forfeit-a", expected: true },
    { action: "forfeit-b", expected: true },
    { action: "needs-human", expected: true },
  ])("$action -> $expected", ({ action, expected }) => {
    expect(isActionableSuggestion({ action })).toBe(expected);
  });
});

describe("involvesDroppedPlayer", () => {
  it("false when both active", () => {
    expect(involvesDroppedPlayer(row())).toBe(false);
  });
  it("true when player A dropped", () => {
    expect(involvesDroppedPlayer(row({ playerA: standing({ memberStatus: "DROPPED" }) }))).toBe(true);
  });
  it("true when player B dropped", () => {
    expect(involvesDroppedPlayer(row({ playerB: standing({ memberStatus: "DROPPED" }) }))).toBe(true);
  });
});

describe("filterMatchRows -- table scenarios", () => {
  const rows = [
    row({ matchId: "disputed-1", divisionId: "d1", pageStatus: "DISPUTED", daysSinceTouch: 2 }),
    row({ matchId: "pending-1", divisionId: "d1", pageStatus: "PENDING", daysSinceTouch: 10 }),
    row({ matchId: "unplayed-1", divisionId: "d2", pageStatus: "UNPLAYED_SCHEDULED", daysSinceTouch: 1 }),
    row({
      matchId: "recorded-1",
      divisionId: "d2",
      pageStatus: "RECORDED",
      daysSinceTouch: 0,
      playerB: standing({ playerId: "p2", displayName: "Bob", memberStatus: "DROPPED" }),
    }),
  ];

  it.each<{ name: string; filters: MatchPageFilters; expectedIds: string[] }>([
    {
      name: "all, no extra filters -- everything",
      filters: { status: "all", droppedOnly: false },
      expectedIds: ["disputed-1", "pending-1", "unplayed-1", "recorded-1"],
    },
    {
      name: "status=disputed",
      filters: { status: "disputed", droppedOnly: false },
      expectedIds: ["disputed-1"],
    },
    {
      name: "status=recorded",
      filters: { status: "recorded", droppedOnly: false },
      expectedIds: ["recorded-1"],
    },
    {
      name: "division=d1",
      filters: { status: "all", droppedOnly: false, divisionId: "d1" },
      expectedIds: ["disputed-1", "pending-1"],
    },
    {
      name: "olderThanDays=2 keeps >= 2 only",
      filters: { status: "all", droppedOnly: false, olderThanDays: 2 },
      expectedIds: ["disputed-1", "pending-1"],
    },
    {
      name: "droppedOnly keeps only rows with a dropped player",
      filters: { status: "all", droppedOnly: true },
      expectedIds: ["recorded-1"],
    },
    {
      name: "combined division + status",
      filters: { status: "unplayed", droppedOnly: false, divisionId: "d2" },
      expectedIds: ["unplayed-1"],
    },
  ])("$name", ({ filters, expectedIds }) => {
    const result = filterMatchRows(rows, filters).map((r) => r.matchId);
    expect(result).toEqual(expectedIds);
  });

  it("filtering is idempotent -- filtering the result again changes nothing", () => {
    const filters: MatchPageFilters = { status: "all", droppedOnly: false, olderThanDays: 1 };
    const once = filterMatchRows(rows, filters);
    const twice = filterMatchRows(once, filters);
    expect(twice).toEqual(once);
  });

  it("order-independence -- shuffling the input rows doesn't change the filtered set", () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([...rows], { minLength: rows.length, maxLength: rows.length }), (shuffled) => {
        const filters: MatchPageFilters = { status: "all", droppedOnly: false };
        const ids = (rs: typeof rows) => new Set(filterMatchRows(rs, filters).map((r) => r.matchId));
        expect(ids(shuffled)).toEqual(ids(rows));
      }),
    );
  });
});

describe("filterMatchRows -- player text filter", () => {
  const handleRows = [
    row({
      matchId: "alice-vs-bob",
      playerA: standing({ playerId: "p1", displayName: "Alice" }),
      playerB: standing({ playerId: "p2", displayName: "Bob" }),
    }),
    row({
      matchId: "charlie-vs-dana",
      playerA: standing({ playerId: "p3", displayName: "Charlie" }),
      playerB: standing({ playerId: "p4", displayName: "Dana" }),
    }),
  ];
  const handles = new Map<string, PlayerHandleInfo>([
    ["p1", { discordId: "111", username: "al_handle" }],
    ["p4", { discordId: "444", username: null }],
  ]);
  const baseFilters: MatchPageFilters = { status: "all", droppedOnly: false };

  it.each<{ name: string; player: string | undefined; expectedIds: string[] }>([
    { name: "no player filter -- everything", player: undefined, expectedIds: ["alice-vs-bob", "charlie-vs-dana"] },
    { name: "matches by name", player: "dana", expectedIds: ["charlie-vs-dana"] },
    { name: "matches by handle", player: "al_handle", expectedIds: ["alice-vs-bob"] },
    { name: "case-insensitive", player: "CHARLIE", expectedIds: ["charlie-vs-dana"] },
    { name: "no match", player: "zzz", expectedIds: [] },
  ])("$name", ({ player, expectedIds }) => {
    const result = filterMatchRows(handleRows, { ...baseFilters, player }, handles).map((r) => r.matchId);
    expect(result).toEqual(expectedIds);
  });
});

describe("groupMatchRows", () => {
  it("every row appears in exactly one group (partition / conservation)", () => {
    const rows = [
      row({ matchId: "a", pageStatus: "RECORDED", daysSinceTouch: 3 }),
      row({ matchId: "b", pageStatus: "DISPUTED", daysSinceTouch: 1 }),
      row({ matchId: "c", pageStatus: "PENDING", daysSinceTouch: 5 }),
      row({ matchId: "d", pageStatus: "UNPLAYED_SCHEDULED", daysSinceTouch: 0 }),
      row({ matchId: "e", pageStatus: "RECORDED", daysSinceTouch: 1 }),
    ];
    const groups = groupMatchRows(rows);
    const total = groups.reduce((sum, g) => sum + g.rows.length, 0);
    expect(total).toBe(rows.length);
    const seen = new Set(groups.flatMap((g) => g.rows.map((r) => r.matchId)));
    expect(seen.size).toBe(rows.length);
  });

  it("groups appear in priority order: Disputed, Pending, Unplayed, Recorded", () => {
    const rows = [
      row({ matchId: "r1", pageStatus: "RECORDED" }),
      row({ matchId: "u1", pageStatus: "UNPLAYED_SCHEDULED" }),
      row({ matchId: "p1", pageStatus: "PENDING" }),
      row({ matchId: "d1", pageStatus: "DISPUTED" }),
    ];
    const groups = groupMatchRows(rows);
    expect(groups.map((g) => g.status)).toEqual(["DISPUTED", "PENDING", "UNPLAYED_SCHEDULED", "RECORDED"]);
  });

  it("omits empty groups", () => {
    const groups = groupMatchRows([row({ pageStatus: "RECORDED" })]);
    expect(groups).toEqual([{ status: "RECORDED", rows: [groups[0]!.rows[0]!] }]);
  });

  it("sorts unresolved groups stalest-first, Recorded most-recent-first", () => {
    const rows = [
      row({ matchId: "p-stale", pageStatus: "PENDING", daysSinceTouch: 10 }),
      row({ matchId: "p-fresh", pageStatus: "PENDING", daysSinceTouch: 1 }),
      row({ matchId: "r-old", pageStatus: "RECORDED", daysSinceTouch: 10 }),
      row({ matchId: "r-new", pageStatus: "RECORDED", daysSinceTouch: 1 }),
    ];
    const groups = groupMatchRows(rows);
    const pending = groups.find((g) => g.status === "PENDING")!;
    expect(pending.rows.map((r) => r.matchId)).toEqual(["p-stale", "p-fresh"]);
    const recorded = groups.find((g) => g.status === "RECORDED")!;
    expect(recorded.rows.map((r) => r.matchId)).toEqual(["r-new", "r-old"]);
  });

  it("order-independence -- shuffling input rows doesn't change any group's row-id set", () => {
    const rows = [
      row({ matchId: "a", pageStatus: "RECORDED", daysSinceTouch: 3 }),
      row({ matchId: "b", pageStatus: "DISPUTED", daysSinceTouch: 1 }),
      row({ matchId: "c", pageStatus: "PENDING", daysSinceTouch: 5 }),
      row({ matchId: "d", pageStatus: "UNPLAYED_SCHEDULED", daysSinceTouch: 0 }),
      row({ matchId: "e", pageStatus: "RECORDED", daysSinceTouch: 1 }),
    ];
    fc.assert(
      fc.property(fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length }), (shuffled) => {
        const byStatus = (rs: typeof rows) =>
          groupMatchRows(rs).map((g) => ({ status: g.status, ids: g.rows.map((r) => r.matchId) }));
        expect(byStatus(shuffled)).toEqual(byStatus(rows));
      }),
    );
  });
});

describe("resolveSeasonId", () => {
  const seasons: SeasonOption[] = [
    { id: "s1", number: 1, isActive: false },
    { id: "s2", number: 2, isActive: false },
    { id: "s3", number: 3, isActive: true },
  ];

  it.each<{ name: string; seasons: SeasonOption[]; requested: string | undefined; expected: string | null }>([
    { name: "requested id exists -- use it even if not active", seasons, requested: "s1", expected: "s1" },
    { name: "no request -- falls back to the active season", seasons, requested: undefined, expected: "s3" },
    {
      name: "requested id doesn't exist -- falls back to active",
      seasons,
      requested: "nope",
      expected: "s3",
    },
    {
      name: "no active season -- falls back to the highest season number",
      seasons: [
        { id: "s1", number: 1, isActive: false },
        { id: "s2", number: 2, isActive: false },
      ],
      requested: undefined,
      expected: "s2",
    },
    { name: "empty season list -- null", seasons: [], requested: undefined, expected: null },
  ])("$name", ({ seasons, requested, expected }) => {
    expect(resolveSeasonId(seasons, requested)).toBe(expected);
  });

  it("order-independence -- shuffling the season list never changes the fallback pick", () => {
    fc.assert(
      fc.property(fc.shuffledSubarray(seasons, { minLength: seasons.length, maxLength: seasons.length }), (shuffled) => {
        expect(resolveSeasonId(shuffled, undefined)).toBe("s3");
      }),
    );
  });
});
