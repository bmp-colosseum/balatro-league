// Pure planning for "move several players to one division". No Prisma, no clock.

export const MAX_BULK_MOVE = 100;

export interface PlanMember {
  playerId: string;
  divisionId: string;
  draftOrder: number;
  joinedAt: number; // epoch ms, tiebreak only
}

export interface PlannedMove {
  playerId: string;
  fromDivisionId: string;
  draftOrder: number; // new position in the target division
}

export interface BulkMovePlan {
  moves: PlannedMove[];
  // Players already in the target whose draftOrder must change so the target is 0..n-1.
  reorders: Array<{ playerId: string; draftOrder: number }>;
  skippedPlayerIds: string[]; // already in the target
  unknownPlayerIds: string[]; // not a member of this season
}

export function byOrder(a: PlanMember, b: PlanMember): number {
  return a.draftOrder - b.draftOrder || a.joinedAt - b.joinedAt || (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0);
}

// `members` = every member of the season (or at least the selected players plus
// the target's members). `divisionOrder` ranks source divisions (earlier first);
// unknown divisions sort last, then by id.
export function planBulkMove(
  members: PlanMember[],
  playerIds: string[],
  targetDivisionId: string,
  divisionOrder: string[] = [],
): BulkMovePlan {
  const wanted = new Set(playerIds);
  const byPlayer = new Map(members.map((m) => [m.playerId, m]));
  const unknownPlayerIds: string[] = [];
  const skippedPlayerIds: string[] = [];
  const toMove: PlanMember[] = [];
  for (const id of wanted) {
    const m = byPlayer.get(id);
    if (!m) unknownPlayerIds.push(id);
    else if (m.divisionId === targetDivisionId) skippedPlayerIds.push(id);
    else toMove.push(m);
  }
  const rank = (id: string): number => {
    const i = divisionOrder.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  toMove.sort((a, b) => {
    const ra = rank(a.divisionId);
    const rb = rank(b.divisionId);
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (a.divisionId !== b.divisionId) return a.divisionId < b.divisionId ? -1 : 1;
    return byOrder(a, b);
  });

  const existing = members.filter((m) => m.divisionId === targetDivisionId).sort(byOrder);
  const reorders: BulkMovePlan["reorders"] = [];
  existing.forEach((m, i) => {
    if (m.draftOrder !== i) reorders.push({ playerId: m.playerId, draftOrder: i });
  });
  const moves = toMove.map((m, i): PlannedMove => ({
    playerId: m.playerId,
    fromDivisionId: m.divisionId,
    draftOrder: existing.length + i,
  }));
  return { moves, reorders, skippedPlayerIds, unknownPlayerIds };
}

// New target order for one player dropped at `index` (clamped). `others` are the
// target's current members without the mover; returns player ids in final order.
export function planPositionMove(others: PlanMember[], playerId: string, index: number): string[] {
  const ids = [...others].filter((m) => m.playerId !== playerId).sort(byOrder).map((m) => m.playerId);
  const at = Math.max(0, Math.min(index, ids.length));
  return [...ids.slice(0, at), playerId, ...ids.slice(at)];
}

export function describeMove(count: number, targetName: string): string {
  return `Moved ${count} player${count === 1 ? "" : "s"} to ${targetName}`;
}
