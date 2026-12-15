import * as stylex from "@stylexjs/stylex"

// Bookings: the editor's fields, the read view's lines, the night line in
// the day header, and the "Paste a confirmation" sheet.

const PHONE = "@media (max-width: 639.98px)"
const fieldRing = "inset 0 0 0 2px var(--brand-ring)"

export const bk = stylex.create({
  // ── Editor ────────────────────────────────────────────
  // Spans the card editor's grid and keeps its own two columns, so it lays
  // out the same in the day list and in the paste sheet.
  fields: {
    gridColumn: "1 / -1",
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "1.25rem 0.75rem",
    minWidth: 0,
    margin: 0,
    padding: 0,
    borderWidth: 0,
  },
  wide: { gridColumn: "1 / -1" },
  start: { gridColumnStart: "1" },
  end: { gridColumnStart: "2" },
  rule: {
    borderWidth: "0 0 1px",
    borderColor: "color-mix(in srgb, var(--trips-ink-secondary) 75%, var(--trips-canvas))",
    borderRadius: 0,
    backgroundColor: "transparent",
    paddingInlineStart: "0.375rem",
    paddingInlineEnd: "0.375rem",
    "::placeholder": { color: "var(--trips-ink-secondary)" },
    // Override the field halo and the select trigger's keyboard ring.
    ":focus": { boxShadow: fieldRing },
    ":focus-within": { boxShadow: fieldRing },
    ":focus-visible": { boxShadow: fieldRing },
  },
  code: { fontFamily: "var(--trips-mono)", fontVariantNumeric: "tabular-nums" },
  zones: { display: "flex", flexWrap: "wrap", gap: "0.375rem", marginTop: "0.5rem" },
  zone: { minWidth: "2.75rem", paddingInline: "0.5rem", overflowWrap: "anywhere" },

  // ── Read view ─────────────────────────────────────────
  summary: { display: "flex", flexDirection: "column", gap: "0.5rem", minWidth: 0 },
  lines: { display: "flex", flexDirection: "column", gap: "0.25rem", minWidth: 0, margin: 0 },
  line: {
    margin: 0,
    fontSize: "0.8125rem",
    lineHeight: 1.45,
    color: "var(--trips-ink-secondary)",
    fontVariantNumeric: "tabular-nums",
    overflowWrap: "anywhere",
  },
  lineLead: { color: "var(--trips-ink)", fontFamily: "var(--trips-mono)" },
  unconfirmed: { color: "var(--brand)", fontWeight: 600 },
  facts: {
    display: "grid",
    gridTemplateColumns: { default: "7rem minmax(0, 1fr)", [PHONE]: "minmax(0, 1fr)" },
    alignItems: "center",
    columnGap: "0.75rem",
    borderTopWidth: "1px",
    borderTopColor: "var(--trips-line)",
    paddingTop: { default: "0.25rem", [PHONE]: "0.75rem" },
    margin: 0,
  },
  factLabel: {
    fontFamily: "var(--trips-mono)",
    fontSize: "0.6875rem",
    letterSpacing: "0.1em",
    textTransform: "uppercase",
    color: "var(--trips-ink-secondary)",
  },
  factValue: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: "0.25rem", minWidth: 0, minHeight: "2.75rem", margin: 0, fontSize: "0.875rem", color: "var(--trips-ink)" },
  factLink: { display: "inline-block", alignContent: "center", minHeight: "2.75rem", minWidth: "2.75rem" },
  copied: { fontFamily: "var(--trips-mono)", fontSize: "0.6875rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--brand)" },

  // ── Night line (day header) ───────────────────────────
  tonight: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    minWidth: 0,
    margin: 0,
    fontSize: "0.875rem",
    lineHeight: 1.4,
    color: "var(--trips-ink-secondary)",
  },
  tonightIcon: { flexShrink: 0, color: "var(--trips-ink-tertiary)" },
  tonightName: { color: "var(--trips-ink)", fontWeight: 500 },

  // ── Paste sheet ───────────────────────────────────────
  paste: { minHeight: { default: "12rem", [PHONE]: "9rem" }, fontSize: { default: "0.875rem", [PHONE]: "1rem" }, lineHeight: 1.5 },
  count: { fontFamily: "var(--trips-mono)", fontSize: "0.6875rem", letterSpacing: "0.04em", color: "var(--trips-ink-tertiary)", fontVariantNumeric: "tabular-nums" },
  found: { listStyle: "none", margin: 0, padding: 0 },
  card: { borderTopWidth: "1px", borderTopColor: "var(--trips-line)" },
  picked: { backgroundColor: "var(--brand-soft)" },
  cardHead: {
    display: "grid",
    gridTemplateColumns: "2.75rem minmax(0, 1fr) auto",
    alignItems: "start",
    columnGap: "0.25rem",
    paddingBlock: "0.75rem",
  },
  cardCheck: { marginLeft: 0 },
  cardText: { display: "flex", flexDirection: "column", gap: "0.1875rem", minWidth: 0, paddingTop: "0.375rem" },
  cardTitle: { fontSize: "1rem", fontWeight: 600, lineHeight: 1.35, color: "var(--trips-ink)" },
  cardOutside: { fontSize: "0.8125rem", lineHeight: 1.45, color: "var(--trips-ink)", fontWeight: 500 },
  cardBody: { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "1.25rem", paddingBlock: "1.25rem" },
  status: { minHeight: "1.5rem", display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem", color: "var(--trips-ink-secondary)" },

  // ── Overview list ─────────────────────────────────────
  rowText: { display: "flex", flexDirection: "column", gap: "0.1875rem", minWidth: 0 },
  rowWhen: { fontFamily: "var(--trips-mono)", fontSize: "0.75rem", letterSpacing: "0.02em", color: "var(--trips-ink-secondary)", fontVariantNumeric: "tabular-nums" },
  empty: { paddingBlock: "0.75rem", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "var(--trips-line)" },
})
