// Owen's season-build placement, as a pure function.
//
// Rules (from his proposal):
//   1. Returners hold their current division, EXCEPT promotion/relegation: the
//      top K of a division move up one, the bottom K move down one. K is the
//      division's OWN stored promoteCount / relegateCount: the same numbers the
//      standings show and season end uses. This file never decides a count.
//   2. Rookies (no league history) drop into the division whose AVERAGE MMR is
//      the greatest value ≤ their MMR (greatest-lower-bound); if none qualify,
//      the lowest division.
//   3. Overflow: no division may exceed the target size (ceil(total / #divs)).
//      An over-full division sheds toward open space, cascading until balanced.
//      THE FLOOR (Owen's "minimal rank"): downward overflow can only move
//      ROOKIES — a returner is never dropped below their division by the
//      balancer, only by relegation. Upward overflow can move anyone.
//
// Crucially, returner PLACEMENT is by division + standing, NOT by raw MMR — so a
// strong league player with a weak BMP number keeps their spot. MMR is only used
// for rookie slotting + overflow tie-breaks, and every player is on ONE scale.

export interface PlacementMember {
  discordId: string;
  displayName: string;
  mmr: number;
  isRookie: boolean;
  standing: { rank: number; record: string; points: number } | null;
  // Returner's ORIGINAL division index (on this ladder) before promotion/
  // relegation/overflow — lets the UI show "↑ from Rare 1". Null for rookies.
  fromIndex: number | null;
  // BMP ranked MMR, carried purely for display/sanity-check (not used by the
  // algorithm). Null if no BMP data.
  bmp: number | null;
}
export interface PlacementDivision {
  tierName: string;
  tierPosition: number;
  name: string;
  members: PlacementMember[];
}

export interface ReturnerInput {
  discordId: string;
  displayName: string;
  mmr: number;
  divIndex: number; // index in `divisions`, 0 = top (Legendary)
  standingRank: number; // 1 = top of their current division
  divSize: number; // how many are in their current division
  promoteCount: number; // how many of that division's top finishers move up
  relegateCount: number; // how many of its bottom finishers move down
  standing: { rank: number; record: string; points: number } | null;
  bmp?: number | null;
}
export interface RookieInput {
  discordId: string;
  displayName: string;
  mmr: number;
  bmp?: number | null;
}

// Overflow moves ONLY rookies — returners are locked to their finish division
// (+ promotion/relegation), never shuffled by the size-balancer. `preferHigh` =
// moving up (take the strongest rookie) vs down (the weakest). Null if the
// division has no rookie to spare.
function popRookie(members: PlacementMember[], preferHigh: boolean): PlacementMember | null {
  const rookies = members.filter((m) => m.isRookie);
  if (!rookies.length) return null;
  let best = rookies[0]!;
  for (const m of rookies) if (preferHigh ? m.mmr > best.mmr : m.mmr < best.mmr) best = m;
  members.splice(members.indexOf(best), 1);
  return best;
}

export interface PlacementOpts {
  // Top division (Legendary) soft size: overflow never packs division 0 past it.
  topTarget?: number;
}

export function buildOwenPlacement(
  divisions: { tierName: string; tierPosition: number; name: string }[],
  returners: ReturnerInput[],
  rookies: RookieInput[],
  targetSize: number,
  opts: PlacementOpts = {},
): PlacementDivision[] {
  const { topTarget } = opts;
  const n = divisions.length;
  const divs: PlacementDivision[] = divisions.map((d) => ({ tierName: d.tierName, tierPosition: d.tierPosition, name: d.name, members: [] }));

  // 1. Returners start in their finish division, then promotion/relegation keyed
  //    to ACTUAL finish position (Owen's rule):
  //    - You PROMOTE only if you finished in the top promoteCount of your real
  //      division, and RELEGATE only if you finished in its bottom relegateCount.
  //    - Nobody promotes out of the top slot or relegates out of the bottom one.
  //    Crucially "top/bottom" is measured against the FULL division you played in
  //    (standingRank out of divSize), NOT against the subset that signed up again.
  //    So if the people who finished below you didn't return, you are NOT the new
  //    bottom — you HOLD. Only a genuine bottom-K finisher ever drops; gaps left
  //    by no-shows are filled by hand, never by auto-relegating someone who
  //    didn't earn it.
  const targetOf = new Map<string, number>();
  for (const r of returners) {
    const i = Math.max(0, Math.min(n - 1, r.divIndex));
    let target = i; // hold finish division
    if (i > 0 && r.standingRank <= r.promoteCount) target = i - 1;
    else if (i < n - 1 && r.divSize > 1 && r.standingRank > r.divSize - r.relegateCount) target = i + 1;
    targetOf.set(r.discordId, target);
  }

  for (const r of returners) {
    const target = targetOf.get(r.discordId) ?? Math.max(0, Math.min(n - 1, r.divIndex));
    divs[target]!.members.push({
      discordId: r.discordId,
      displayName: r.displayName,
      mmr: r.mmr,
      isRookie: false,
      standing: r.standing,
      fromIndex: r.divIndex,
      bmp: r.bmp ?? null,
    });
  }

  // 2. Rookies: greatest-lower-bound on the returner averages (fixed snapshot).
  //    EMPTY divisions are null (skipped) — otherwise their avg-of-0 would suck
  //    weak rookies up into an empty top division. A rookie below every populated
  //    division's average falls to the bottom.
  const returnerAvg = divs.map((d) => (d.members.length ? d.members.reduce((a, m) => a + m.mmr, 0) / d.members.length : null));
  for (const rk of rookies) {
    let bestIdx = n - 1;
    let bestAvg = -Infinity;
    for (let i = 0; i < n; i++) {
      const avg = returnerAvg[i];
      if (avg != null && avg <= rk.mmr && avg > bestAvg) {
        bestAvg = avg;
        bestIdx = i;
      }
    }
    divs[bestIdx]!.members.push({
      discordId: rk.discordId,
      displayName: rk.displayName,
      mmr: rk.mmr,
      isRookie: true,
      standing: null,
      fromIndex: null,
      bmp: rk.bmp ?? null,
    });
  }

  // 3. Overflow: balance sizes by moving ONLY ROOKIES into open neighbours
  //    (strongest up, weakest down). Returners stay put — a division over-full
  //    with only returners is left bigger rather than shuffling earned spots.
  const targetAt = (i: number) => (i === 0 && topTarget != null ? topTarget : targetSize);
  const hasSpace = (i: number) => i >= 0 && i < n && divs[i]!.members.length < targetAt(i);
  const spaceBelowSomewhere = (i: number) => {
    for (let j = i + 1; j < n; j++) if (divs[j]!.members.length < targetAt(j)) return true;
    return false;
  };
  let guard = 0;
  while (guard++ < 10000) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      if (divs[i]!.members.length <= targetAt(i)) continue;
      if (!divs[i]!.members.some((m) => m.isRookie)) continue; // only returners → leave it
      let m: PlacementMember | null = null;
      if (hasSpace(i - 1)) m = popRookie(divs[i]!.members, true); // strongest rookie up
      else if ((hasSpace(i + 1) || spaceBelowSomewhere(i)) && i < n - 1) {
        const r = popRookie(divs[i]!.members, false); // weakest rookie down
        if (r) { divs[i + 1]!.members.push(r); moved = true; break; }
      } else if (i > 0) m = popRookie(divs[i]!.members, true);
      if (m) { divs[i - 1]!.members.push(m); moved = true; break; }
    }
    if (!moved) break;
  }

  // NO hard-cap on Legendary. `topTarget` still SOFTLY bounds it (step 3 won't
  // pack rookies above it, step 1 promotes only Rare 1's own promoteCount), but nobody is
  // ever DROPPED out of Legendary to hit a size — players only leave via the
  // normal relegation. So if Legendary finishes over-size it's left
  // over-size; trimming it is a manual call in the editor, never automatic.

  return divs;
}
