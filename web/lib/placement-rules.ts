import "server-only";

// Configurable structure rules for placement, stored in LeagueConfig as one JSON
// blob. How many players move up or down is NOT here: that lives on each division
// (Division.promoteCount / relegateCount) and nowhere else. Old blobs may still
// carry retired swap keys; they are ignored.

import { prisma } from "@/lib/prisma";

export interface PlacementRules {
  topFixedSize: number; // Legendary's hard cap (0 = no cap)
  defaultOpponentsPerPlayer: number; // opponents/player a division schedules when it sets no override (clamped to size-1)
}

export const DEFAULT_PLACEMENT_RULES: PlacementRules = {
  topFixedSize: 6,
  // Divisions schedule 4 opponents/player by default; a division plays everyone
  // (round-robin) whenever this meets or exceeds its size-1 (so a 5-player division
  // is round-robin at 4). Admins override any division on /admin/divisions.
  defaultOpponentsPerPlayer: 4,
};

const KEY = "placement_rules";

export async function getPlacementRules(): Promise<PlacementRules> {
  const row = await prisma.leagueConfig.findUnique({ where: { key: KEY }, select: { value: true } });
  if (!row?.value) return DEFAULT_PLACEMENT_RULES;
  try {
    const p = JSON.parse(row.value) as Partial<PlacementRules>;
    return {
      topFixedSize: Number.isFinite(p.topFixedSize) ? Math.max(0, Math.floor(p.topFixedSize as number)) : DEFAULT_PLACEMENT_RULES.topFixedSize,
      defaultOpponentsPerPlayer: Number.isFinite(p.defaultOpponentsPerPlayer) ? Math.max(1, Math.floor(p.defaultOpponentsPerPlayer as number)) : DEFAULT_PLACEMENT_RULES.defaultOpponentsPerPlayer,
    };
  } catch {
    return DEFAULT_PLACEMENT_RULES;
  }
}

export async function setPlacementRules(rules: PlacementRules, updatedBy: string): Promise<void> {
  const value = JSON.stringify(rules);
  await prisma.leagueConfig.upsert({
    where: { key: KEY },
    create: { key: KEY, value, updatedBy },
    update: { value, updatedBy },
  });
}
