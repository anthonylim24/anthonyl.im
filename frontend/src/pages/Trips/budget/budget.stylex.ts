import * as stylex from "@stylexjs/stylex"

// The budget tab: a ledger on chart paper. Spent money is solid ink; money
// planned but not yet spent is hatched, the way a surveyor pencils in a
// boundary that isn't built yet. Figures are mono and right-aligned.

const HOVER = "@media (hover: hover)"
const PHONE = "@media (max-width: 639.98px)"
const REDUCE = "@media (prefers-reduced-motion: reduce)"

const ring = "0 0 0 2px var(--trips-canvas), 0 0 0 4px var(--brand-ring)"
const hatch = "repeating-linear-gradient(-45deg, var(--trips-ink-tertiary) 0 1.5px, transparent 1.5px 5px)"

const enter = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(4px)" },
  to: { opacity: 1, transform: "none" },
})

export const b = stylex.create({
  root: { display: "flex", flexDirection: "column", gap: "2.25rem", minWidth: 0 },
  section: { display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 },
  sectionHead: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", rowGap: "0.5rem", columnGap: "0.75rem" },
  headTitle: { display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: "0.625rem", rowGap: "0.25rem", minWidth: 0 },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", minWidth: 0 },

  // ── Budget head ──────────────────────────────────────
  head: {
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    minWidth: 0,
  },
  figure: {
    margin: 0,
    fontFamily: "var(--trips-mono)",
    fontSize: "clamp(1.75rem, 8vw, 2.5rem)",
    lineHeight: 1.15,
    letterSpacing: "-0.02em",
    color: "var(--trips-ink)",
    fontVariantNumeric: "lining-nums tabular-nums",
    overflowWrap: "anywhere",
  },
  stats: { display: "grid", gap: "0.5rem", margin: 0 },
  stat: { display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" },
  statFigure: {
    margin: "0 0 0 auto",
    fontFamily: "var(--trips-mono)",
    fontSize: "1.25rem",
    color: "var(--trips-ink)",
    fontVariantNumeric: "lining-nums tabular-nums",
    overflowWrap: "anywhere",
  },

  meter: { position: "relative", paddingBlock: "0.375rem" },
  track: {
    display: "flex",
    height: "0.5rem",
    borderRadius: "999px",
    overflow: "hidden",
    backgroundColor: "var(--trips-sunken)",
    boxShadow: "inset 0 0 0 1px var(--trips-line)",
  },
  spentFill: { flexShrink: 0, height: "100%", backgroundColor: "var(--trips-ink)" },
  plannedFill: { flexShrink: 0, height: "100%", backgroundImage: hatch },
  // Where the budget ends, drawn only once the plan runs past it.
  limit: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "2px",
    marginLeft: "-1px",
    borderRadius: "1px",
    backgroundColor: "var(--trips-danger)",
    boxShadow: "0 0 0 2px var(--trips-surface)",
  },
  key: {
    display: "grid",
    gridTemplateColumns: "auto 1fr fit-content(65%)",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "0.875rem",
    color: "var(--trips-ink-secondary)",
  },
  swatch: { width: "0.625rem", height: "0.625rem", borderRadius: "2px", flexShrink: 0 },
  swatchSpent: { backgroundColor: "var(--trips-ink)" },
  swatchPlanned: { backgroundImage: hatch, boxShadow: "inset 0 0 0 1px var(--trips-line-strong)" },
  over: { color: "var(--trips-danger)" },

  // ── Forms ────────────────────────────────────────────
  form: {
    display: "grid",
    gridTemplateColumns: { default: "repeat(2, minmax(0, 1fr))", [PHONE]: "minmax(0, 1fr)" },
    gap: "0.875rem",
    alignItems: "start",
  },
  expenseForm: {
    paddingBlock: "0.75rem",
    rowGap: "1.25rem",
    animationName: enter,
    animationDuration: "200ms",
    animationTimingFunction: "var(--trips-ease-out)",
    [REDUCE]: { animationName: "none" },
  },
  span2: { gridColumn: "1 / -1" },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem", gridColumn: "1 / -1" },
  // The currency is as wide as its code; the amount takes the rest.
  amountRow: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: "0.5rem" },
  amountInput: { fontFamily: "var(--trips-mono)", fontVariantNumeric: "tabular-nums", textAlign: "right" },
  currency: { fontFamily: "var(--trips-mono)", paddingInline: "0.625rem" },
  choices: { display: "flex", flexWrap: "wrap", gap: "0.5rem" },
  categories: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(max(6.5rem, 30%), 1fr))", columnGap: "0.5rem" },
  split: { maxWidth: "100%", whiteSpace: "normal", paddingBlock: "0.375rem" },

  // ── By category ──────────────────────────────────────
  ledgerRow: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) min(65%, 15rem)",
    alignItems: "center",
    columnGap: "0.5rem",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--trips-line)",
  },
  catBody: { display: "flex", flexDirection: "column", gap: "0.5rem", minWidth: 0, paddingBlock: "0.75rem" },
  bar: { position: "relative", height: "0.3125rem", borderRadius: "999px", backgroundColor: "var(--trips-sunken)", overflow: "hidden" },
  barPlanned: { position: "absolute", top: 0, bottom: 0, left: 0, backgroundImage: hatch },
  barSpent: { position: "absolute", top: 0, bottom: 0, left: 0, borderRadius: "999px", backgroundColor: "var(--trips-ink)" },
  figures: {
    display: "grid",
    gridColumn: "2",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    columnGap: "0.5rem",
    textAlign: "right",
    overflowWrap: "anywhere",
    fontFamily: "var(--trips-mono)",
    fontSize: "0.8125rem",
    letterSpacing: "0.02em",
    fontVariantNumeric: "tabular-nums",
    color: "var(--trips-ink)",
  },
  figureHead: { paddingBottom: "0.375rem", fontSize: "0.6875rem", letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--trips-ink-tertiary)" },
  nil: { color: "var(--trips-ink-faint)" },

  // ── Rows (expenses, planned stops, people, transfers) ─
  groupHead: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "0.75rem",
    paddingTop: "0.75rem",
    paddingBottom: "0.375rem",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--trips-line)",
  },
  rowItem: { borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--trips-line)", minWidth: 0 },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) fit-content(60%)",
    alignItems: "center",
    columnGap: "0.75rem",
    width: "100%",
    minHeight: "3.5rem",
    paddingBlock: "0.625rem",
    paddingInline: 0,
    borderRadius: "0.625rem",
    textAlign: "left",
    color: "inherit",
    backgroundColor: "transparent",
    minWidth: 0,
  },
  stopRow: { gridTemplateColumns: "2.25rem minmax(0, 1fr) fit-content(50%)" },
  rowButton: {
    cursor: "pointer",
    outline: "none",
    transitionProperty: "background-color",
    transitionDuration: "160ms",
    ":focus-visible": { boxShadow: ring },
    ":disabled": { cursor: "not-allowed", opacity: 0.6 },
    [HOVER]: { ":hover": { backgroundColor: "var(--trips-sunken)" } },
    [REDUCE]: { transitionDuration: "0ms" },
  },
  rowText: { display: "flex", flexDirection: "column", gap: "0.1875rem", minWidth: 0 },
  rowTitle: { fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3, color: "var(--trips-ink)" },
  money: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "0.1875rem",
    textAlign: "right",
    fontFamily: "var(--trips-mono)",
    fontSize: "0.875rem",
    letterSpacing: "0.02em",
    fontVariantNumeric: "tabular-nums",
    color: "var(--trips-ink)",
    overflowWrap: "anywhere",
  },
  // The original amount under a converted one; may wrap so a phone row keeps room for its title.
  moneySub: { fontSize: "0.6875rem", color: "var(--trips-ink-tertiary)", whiteSpace: "normal", maxWidth: "7.5rem" },
  // On a phone the action drops under the amount, so the stop keeps the width for its name.
  planned: {
    display: "grid",
    gridTemplateColumns: { default: "minmax(0, 1fr) auto", [PHONE]: "minmax(0, 1fr)" },
    alignItems: "center",
    columnGap: "0.25rem",
    paddingBottom: { default: 0, [PHONE]: "0.375rem" },
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--trips-line)",
  },
  trailing: {
    justifySelf: { default: "auto", [PHONE]: "end" },
    paddingRight: "0.25rem",
  },

  // ── People ───────────────────────────────────────────
  person: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
    minHeight: "3.5rem",
    minWidth: 0,
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--trips-line)",
  },
  nameInput: {
    flexGrow: 1,
    minWidth: 0,
    minHeight: "2.75rem",
    paddingInline: "0.5rem",
    marginInline: "-0.5rem",
    borderRadius: "0.5rem",
    fontWeight: 500,
    ":focus": { boxShadow: "0 0 0 2px var(--brand-ring)" },
  },
  addRow: { display: "flex", alignItems: "center", gap: "0.5rem", paddingTop: "0.75rem" },

  // ── Small pieces ─────────────────────────────────────
  note: { display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.8125rem", lineHeight: 1.5, color: "var(--trips-ink-tertiary)" },
  undo: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    minHeight: "3rem",
    paddingLeft: "0.875rem",
    paddingRight: "0.25rem",
    borderRadius: "var(--trips-radius)",
    backgroundColor: "var(--trips-sunken)",
    fontSize: "0.875rem",
    color: "var(--trips-ink)",
    animationName: enter,
    animationDuration: "200ms",
    animationTimingFunction: "var(--trips-ease-out)",
    [REDUCE]: { animationName: "none" },
  },
  empty: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "0.875rem",
  },
  emptyTitle: { fontSize: "clamp(2rem, 6vw, 2.5rem)", lineHeight: 1.02 },
})
