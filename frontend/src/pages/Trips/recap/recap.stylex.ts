import * as stylex from "@stylexjs/stylex"

// The trip recap: an editorial sheet in the atlas's inks. The trip's accent
// lives only in the map; everything else is ink, paper and hairlines.

const WIDE = "@media (min-width: 480px)"

const hairline = {
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: "var(--trips-line)",
} as const

export const r = stylex.create({
  sheet: { display: "flex", flexDirection: "column", gap: "1.25rem", minWidth: 0 },

  map: {
    position: "relative",
    aspectRatio: "3 / 2",
    overflow: "hidden",
    borderRadius: "var(--trips-radius-sm)",
    breakInside: "avoid",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--trips-line)",
    backgroundColor: "var(--trips-sunken)",
  },

  summary: { display: "flex", flexDirection: "column", gap: "0.5rem", breakInside: "avoid" },
  orbitSummary: { padding: "1rem" },
  cities: { fontSize: "1.625rem", lineHeight: 1.15 },
  figures: { margin: 0, lineHeight: 1.6, color: "var(--trips-ink-secondary)", textWrap: "balance" },
  empty: { margin: 0, maxWidth: "34rem", textWrap: "pretty" },

  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" },

  section: { display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0, paddingTop: "1rem", ...hairline },
  sectionTitle: { fontSize: "1.75rem", lineHeight: 1.1, breakAfter: "avoid" },

  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.75rem" },
  entry: {
    margin: 0,
    display: "grid",
    gridTemplateColumns: { default: "minmax(0, 1fr)", [WIDE]: "8rem minmax(0, 1fr)" },
    alignItems: "baseline",
    gap: "0.25rem 1rem",
  },
  when: {
    display: "flex",
    flexDirection: { default: "row", [WIDE]: "column" },
    flexWrap: "wrap",
    columnGap: "0.75rem",
    lineHeight: 1.5,
    color: "var(--trips-ink-secondary)",
  },
  day: { color: { default: "var(--brand)", "@media print": "var(--trips-ink)" } },
  lovedName: { fontSize: "1.375rem", lineHeight: 1.15 },
  excerptText: {
    margin: 0,
    fontFamily: "var(--trips-display)",
    fontStyle: "var(--trips-em, italic)",
    fontSize: "1.25rem",
    lineHeight: 1.35,
    color: "var(--trips-ink)",
    textWrap: "pretty",
  },

  total: { margin: 0, fontSize: "1.5rem", lineHeight: 1.2, breakAfter: "avoid" },
  spendRow: { display: "flex", flexDirection: "column", gap: "0.375rem", minWidth: 0 },
  spendLine: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "1rem", fontSize: "0.9375rem" },
  track: { position: "relative", height: "2px", backgroundColor: "var(--trips-line)", overflow: "hidden" },
  // Its width is the category's share, set inline.
  bar: { position: "absolute", insetBlock: 0, left: 0, backgroundColor: "var(--trips-ink-secondary)" },

  // ── Paper ─────────────────────────────────────────────
  print: { display: "none", fontFamily: '"Inter", system-ui, sans-serif', color: "var(--trips-ink)", backgroundColor: "#ffffff" },
  printHead: { display: "flex", flexDirection: "column", gap: "6pt", breakAfter: "avoid" },
  printTitle: { fontSize: "34pt", lineHeight: 1.05 },
  printDates: { margin: 0, fontSize: "11pt", color: "var(--trips-ink-secondary)" },
})
