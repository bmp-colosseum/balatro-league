// Season-build default for how many players move up / down out of a division.
// Divisions with MORE than 8 active players move 2 each way; everyone else
// moves 1. Applied once, when a season is built from signups; admins can still
// hand-edit any division afterwards on /admin/divisions.

import { prisma } from "@/lib/prisma";

export const BIG_DIVISION_THRESHOLD = 8;

export interface MovementCounts {
  promoteCount: number;
  relegateCount: number;
}

export function movementCountsForSize(activePlayers: number): MovementCounts {
  const n = activePlayers > BIG_DIVISION_THRESHOLD ? 2 : 1;
  return { promoteCount: n, relegateCount: n };
}

interface MovementCountsDb {
  division: {
    findMany(args: {
      where: { seasonId: string };
      select: { id: true; _count: { select: { members: { where: { status: "ACTIVE" } } } } };
    }): Promise<Array<{ id: string; _count: { members: number } }>>;
    update(args: { where: { id: string }; data: MovementCounts }): Promise<unknown>;
  };
}

// Sets every division of the season from its current active size.
export async function applyMovementCountsBySize(seasonId: string, db: MovementCountsDb = prisma): Promise<void> {
  const divisions = await db.division.findMany({
    where: { seasonId },
    select: { id: true, _count: { select: { members: { where: { status: "ACTIVE" } } } } },
  });
  for (const d of divisions) {
    await db.division.update({ where: { id: d.id }, data: movementCountsForSize(d._count.members) });
  }
}
