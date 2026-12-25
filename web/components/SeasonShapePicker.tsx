"use client";

// "How many divisions?" card for the placement preview. A plain GET form: the
// three numbers go into the URL, so the projection below is shareable. The live
// line under the inputs is only an average; the projection shows real sizes.

import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { inputsMatchPreview, parseShapeParams, shapeSummary, type ShapeInputs } from "@/lib/season-shape-core";

type Field = keyof ShapeInputs;

// The picker reports whether its inputs differ from the previewed numbers, so
// buttons that act on the PREVIEW (Build, Re-lay) can switch off meanwhile.
const DirtyContext = createContext<{ dirty: boolean; setDirty: (d: boolean) => void }>({
  dirty: false,
  setDirty: () => {},
});

export function ShapeDirtyProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return <DirtyContext.Provider value={{ dirty, setDirty }}>{children}</DirtyContext.Provider>;
}

// Wrap a submit button: disabled, with a visible reason, while the inputs differ
// from what is previewed. A disabled fieldset disables every button inside it.
export function DirtyGate({ children }: { children: ReactNode }) {
  const { dirty } = useContext(DirtyContext);
  return (
    <fieldset
      disabled={dirty}
      style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}
    >
      {children}
      {dirty && <span className="muted" style={{ fontSize: 12 }}>Update the preview first.</span>}
    </fieldset>
  );
}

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
  // Rendered beside the form (outside it), e.g. the "Redo this draft" button.
  children?: ReactNode;
}) {
  const [values, setValues] = useState<Record<Field, string>>({
    rare: String(initial.rare),
    uncommon: String(initial.uncommon),
    common: String(initial.common),
  });
  const shape = parseShapeParams(values);
  const summary = shape ? shapeSummary(shape, playerCount, topFixedSize) : null;
  const { setDirty } = useContext(DirtyContext);
  const dirty = !inputsMatchPreview(values, initial);
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);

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
              <Link href={sameAsLastHref}>Use last season&apos;s numbers</Link>
            </>
          )}
        </div>
      </form>
      {children}
    </div>
  );
}
