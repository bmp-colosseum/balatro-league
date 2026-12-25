"use client";

// "How many divisions?" card for the placement preview. A plain GET form: the
// three numbers go into the URL, so the projection below is shareable. The live
// line under the inputs is only an average; the projection shows real sizes.

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseShapeParams, shapeSummary, type ShapeInputs } from "@/lib/season-shape-core";

type Field = keyof ShapeInputs;

const FIELDS: { key: Field; label: string }[] = [
  { key: "rare", label: "Rare" },
  { key: "uncommon", label: "Uncommon" },
  { key: "common", label: "Common" },
];

export function SeasonShapePicker({
  initial,
  lastSeason,
  sameAsLastHref,
  playerCount,
  topFixedSize,
  submitLabel = "Update preview",
  children,
}: {
  initial: ShapeInputs;
  lastSeason: ShapeInputs | null;
  sameAsLastHref: string | null;
  playerCount: number;
  topFixedSize: number;
  submitLabel?: string;
  // Rendered beside the form (outside it), e.g. the "Re-lay this draft" button.
  children?: ReactNode;
}) {
  const [values, setValues] = useState<Record<Field, string>>({
    rare: String(initial.rare),
    uncommon: String(initial.uncommon),
    common: String(initial.common),
  });
  const shape = parseShapeParams(values);
  const summary = shape ? shapeSummary(shape, playerCount, topFixedSize) : null;

  return (
    <div className="card" style={{ display: "grid", gap: 10 }}>
      <strong>How many divisions?</strong>
      <form method="get" style={{ display: "grid", gap: 10 }}>
        <input type="hidden" name="basis" value="current" />
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="muted" style={{ fontSize: 12, display: "grid", gap: 2 }}>
            Legendary
            <span style={{ minHeight: 32, display: "flex", alignItems: "center", color: "var(--text)", fontSize: 14 }}>1 (fixed)</span>
          </div>
          {FIELDS.map((f) => (
            <label key={f.key} className="muted" style={{ fontSize: 12, display: "grid", gap: 2 }}>
              {f.label}
              <Input
                type="number"
                name={f.key}
                min={1}
                max={8}
                inputMode="numeric"
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                style={{ width: 80 }}
              />
              {lastSeason && <span style={{ fontSize: 11 }}>Last season: {lastSeason[f.key]}</span>}
            </label>
          ))}
          <Button type="submit">{submitLabel}</Button>
        </div>
        <div style={{ fontSize: 13 }}>
          {summary ? (
            <>
              {summary.divisions} divisions, about {Math.round(summary.average)} players each on average.
            </>
          ) : (
            <span className="muted">Enter a whole number from 1 to 8 for each tier.</span>
          )}
          {sameAsLastHref && (
            <>
              {" "}
              <Link href={sameAsLastHref}>Same as last season</Link>
            </>
          )}
        </div>
      </form>
      {children}
    </div>
  );
}
