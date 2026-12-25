"use client";

// A search-box-looking button for admin Home. It does not search itself: it
// opens the existing command palette (CommandPalette listens for the
// "command:toggle" window event) so there is one finder, not two.

import { Button } from "@/components/ui/button";

export function AdminFinder() {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => window.dispatchEvent(new Event("command:toggle"))}
      className="h-11 w-full justify-start px-3 text-sm font-normal text-[var(--muted)]"
    >
      Type a player or division name...
    </Button>
  );
}
