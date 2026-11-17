// The transaction body of a repair-mode drop, split out of schedule-sync.ts so
// the safety guard is unit-testable with a fake transaction. No server-only, no
// prisma: `tx` is typed against the two calls it needs.

import type { RepairPlan } from "./drop-preview-core";

// A pre-created, untouched league match: the only kind a repair may delete.
export const PRECREATED = { format: "LEAGUE_BO2", status: "PENDING", gamesWonA: 0, gamesWonB: 0 } as const;

// Thrown inside the interactive transaction so it rolls back; the caller
// catches it and falls back to the add-only path.
export class MoveGuardError extends Error {
  constructor(detail: string) {
    super(`repair rolled back: ${detail}`);
    this.name = "MoveGuardError";
  }
}

// Exactly the rows the repair may delete as "moved": in this division, still
// untouched. A played or reported match can never satisfy it.
export function moveGuardWhere(divisionId: string, moveIds: readonly string[]) {
  return { id: { in: [...moveIds] }, divisionId, ...PRECREATED };
}

export function pairRows(divisionId: string, pairs: ReadonlyArray<readonly [string, string]>) {
  return pairs.map(([a, b]) => ({ divisionId, playerAId: a, playerBId: b, ...PRECREATED }));
}

export interface RepairTx {
  match: {
    deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
    createMany(args: {
      data: ReturnType<typeof pairRows>;
      skipDuplicates: boolean;
    }): Promise<{ count: number }>;
  };
}

// Prune, delete the moved rows under the guard, create the replacement pairs.
// Throws MoveGuardError (rolling the caller's transaction back) when the guarded
// delete count or the created count differs from the plan.
export async function applyRepair(
  tx: RepairTx,
  divisionId: string,
  repair: Pick<RepairPlan, "pruneIds" | "moveIds" | "createPairs">,
): Promise<void> {
  if (repair.pruneIds.length) {
    await tx.match.deleteMany({ where: { id: { in: repair.pruneIds } } });
  }
  const del = await tx.match.deleteMany({ where: moveGuardWhere(divisionId, repair.moveIds) });
  if (del.count !== repair.moveIds.length) {
    throw new MoveGuardError(`deleted ${del.count} of ${repair.moveIds.length} moved matches`);
  }
  if (repair.createPairs.length) {
    const made = await tx.match.createMany({ data: pairRows(divisionId, repair.createPairs), skipDuplicates: true });
    if (made.count !== repair.createPairs.length) {
      throw new MoveGuardError(`created ${made.count} of ${repair.createPairs.length} replacement pairs`);
    }
  }
}
