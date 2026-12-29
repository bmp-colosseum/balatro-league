// Where each player finished in one season, and how many of their division move.
// Pure. Positions are ROW ORDER in the official standings (the rows /standings
// and season end use), never a shared tie rank: two players tied on a line must
// not both cross it, or neither.

export interface FinishRow {
  playerId: string;
  rank: number; // shared display rank
  wins: number;
  draws: number;
  losses: number;
  points: number;
  played: number;
}

export interface FinishDivision {
  divisionId: string;
  promoteCount: number;
  relegateCount: number;
  activePlayerIds: ReadonlyArray<string>;
  rows: ReadonlyArray<FinishRow>;
}

export interface SeasonFinish {
  divisionId: string;
  standingRank: number; // position in the division, 1 = top
  divSize: number;
  promoteCount: number;
  relegateCount: number;
  standing: { rank: number; record: string; points: number } | null;
}

// `divisions` is the WHOLE season in ladder order, so its first division never
// promotes and its last never relegates, whatever next season's ladder looks like.
export function seasonFinishes(divisions: ReadonlyArray<FinishDivision>): Map<string, SeasonFinish> {
  const out = new Map<string, SeasonFinish>();
  divisions.forEach((d, i) => {
    const active = new Set(d.activePlayerIds);
    const rows = d.rows.filter((r) => active.has(r.playerId));
    const divSize = active.size;
    const promoteCount = i === 0 ? 0 : Math.max(0, d.promoteCount);
    const relegateCount = i === divisions.length - 1 ? 0 : Math.max(0, d.relegateCount);
    rows.forEach((r, idx) => {
      if (r.played === 0) return;
      out.set(r.playerId, {
        divisionId: d.divisionId,
        standingRank: idx + 1,
        divSize,
        promoteCount,
        relegateCount,
        standing: { rank: r.rank, record: `${r.wins}-${r.draws}-${r.losses}`, points: r.points },
      });
    });
    // No games played: they keep their division, so nothing can move them.
    for (const playerId of active) {
      if (out.has(playerId)) continue;
      out.set(playerId, {
        divisionId: d.divisionId,
        standingRank: Math.max(1, Math.ceil(divSize / 2)),
        divSize,
        promoteCount: 0,
        relegateCount: 0,
        standing: null,
      });
    }
  });
  return out;
}
