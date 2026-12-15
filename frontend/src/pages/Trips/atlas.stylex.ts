import * as stylex from "@stylexjs/stylex"

// Trips design-system primitives ("the atlas"). Tokens live on `.trips` in
// index.css; this file is the shared vocabulary every Trips surface composes:
// type, buttons, fields, chips, cards, menus, dialogs.

const HOVER = "@media (hover: hover)"
const REDUCE = "@media (prefers-reduced-motion: reduce)"
const PHONE = "@media (max-width: 639.98px)"

const ring = "0 0 0 2px var(--trips-canvas), 0 0 0 4px var(--brand-ring)"

// A ::after's inset counts from the padding box, so a fixed -4px band on a
// 36px button with a 1px border reached only 42px. This one is 44px tall
// whatever the border.
const band44 = "calc((100% - 2.75rem) / 2)"

const shimmer = stylex.keyframes({
  "0%": { backgroundPosition: "200% 0" },
  "100%": { backgroundPosition: "-200% 0" },
})

const rise = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(8px) scale(0.98)" },
  to: { opacity: 1, transform: "none" },
})

const fade = stylex.keyframes({
  from: { opacity: 0 },
  to: { opacity: 1 },
})

const sheetUp = stylex.keyframes({
  from: { transform: "translateY(100%)" },
  to: { transform: "none" },
})

const spin = stylex.keyframes({
  to: { transform: "rotate(360deg)" },
})

export const a = stylex.create({
  // ── Type ──────────────────────────────────────────────
  display: {
    fontFamily: "var(--trips-display)",
    fontWeight: "var(--trips-heading-weight, 400)",
    letterSpacing: "var(--trips-heading-spacing, -0.015em)",
    lineHeight: 1,
    color: "var(--trips-ink)",
    margin: 0,
    textWrap: "balance",
  },
  italic: { fontStyle: "var(--trips-em, italic)" },
  eyebrow: {
    fontFamily: "var(--trips-mono)",
    fontSize: "0.6875rem",
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    color: "var(--trips-ink-tertiary)",
    margin: 0,
    lineHeight: 1.4,
  },
  mono: {
    fontFamily: "var(--trips-mono)",
    fontSize: "0.75rem",
    letterSpacing: "0.02em",
    fontVariantNumeric: "tabular-nums",
  },
  body: { fontSize: "0.9375rem", lineHeight: 1.55, color: "var(--trips-ink-secondary)", margin: 0 },
  small: { fontSize: "0.8125rem", lineHeight: 1.5, color: "var(--trips-ink-tertiary)", margin: 0 },
  ink: { color: "var(--trips-ink)" },
  muted: { color: "var(--trips-ink-tertiary)" },
  accentText: { color: "var(--brand)" },
  wrap: { overflowWrap: "anywhere", wordBreak: "break-word", minWidth: 0 },
  /** `wrap` for a name shown as a title: Hangul breaks between words, not
   *  syllables; an unspaced run still breaks rather than overflow. Not for
   *  running text, where it would hold a Japanese or Chinese run together. */
  wrapName: { overflowWrap: "anywhere", wordBreak: "keep-all", minWidth: 0 },
  truncate: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 },
  srOnly: {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: 0,
    margin: "-1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },

  // ── Buttons ───────────────────────────────────────────
  btn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5rem",
    minHeight: "2.75rem",
    paddingInline: "1.125rem",
    borderRadius: "var(--trips-control-radius, 999px)",
    fontSize: "0.9375rem",
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: "nowrap",
    cursor: "pointer",
    userSelect: "none",
    textDecoration: "none",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    transitionProperty: "transform, background-color, box-shadow, border-color, color, opacity",
    transitionDuration: "180ms",
    transitionTimingFunction: "var(--trips-ease-out)",
    outline: "none",
    ":focus-visible": { boxShadow: ring },
    ":active": { transform: "scale(0.97)" },
    ":disabled": { opacity: 0.45, cursor: "not-allowed", transform: "none" },
    [REDUCE]: { transitionDuration: "0ms" },
  },
  btnPrimary: {
    backgroundColor: "var(--trips-action, var(--trips-ink))",
    color: "var(--trips-on-action, var(--trips-canvas))",
    [HOVER]: {
      ":hover": { transform: "translateY(-1px)", boxShadow: "var(--trips-shadow-2)" },
    },
  },
  btnAccent: {
    backgroundColor: "var(--brand-fill)",
    color: "var(--trips-on-accent, var(--ta-on))",
    [HOVER]: {
      ":hover": { transform: "translateY(-1px)", boxShadow: "var(--trips-shadow-2)" },
    },
  },
  btnSecondary: {
    backgroundColor: "var(--trips-raised)",
    color: "var(--trips-ink)",
    borderColor: "var(--trips-line-strong)",
    [HOVER]: { ":hover": { borderColor: "var(--trips-ink)" } },
  },
  btnGhost: {
    backgroundColor: "transparent",
    color: "var(--trips-ink-secondary)",
    [HOVER]: { ":hover": { backgroundColor: "var(--trips-sunken)", color: "var(--trips-ink)" } },
  },
  btnSoft: {
    backgroundColor: "var(--brand-soft)",
    color: "var(--brand)",
    [HOVER]: { ":hover": { backgroundColor: "color-mix(in srgb, var(--brand-fill) 18%, transparent)" } },
  },
  btnDanger: {
    backgroundColor: "var(--trips-danger)",
    color: "var(--trips-on-danger)",
  },
  // A delete that is one of several actions: red words, no fill. With btnGhost.
  btnDangerGhost: {
    color: "var(--trips-danger)",
    [HOVER]: { ":hover": { backgroundColor: "var(--trips-danger-soft)", color: "var(--trips-danger)" } },
  },
  // Looks 36px tall; the ::after band makes the target 44px (WCAG 2.5.5).
  btnSm: {
    minHeight: "2.25rem",
    paddingInline: "0.875rem",
    fontSize: "0.8125rem",
    position: "relative",
    "::after": { content: '""', position: "absolute", inset: `${band44} 0` },
  },
  iconBtn: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    width: "2.75rem",
    height: "2.75rem",
    borderRadius: "var(--trips-control-radius, 999px)",
    color: "var(--trips-ink-secondary)",
    backgroundColor: "transparent",
    cursor: "pointer",
    transitionProperty: "background-color, color, transform",
    transitionDuration: "160ms",
    outline: "none",
    ":focus-visible": { boxShadow: ring },
    ":active": { transform: "scale(0.94)" },
    ":disabled": { opacity: 0.4, cursor: "not-allowed" },
    [HOVER]: { ":hover": { backgroundColor: "var(--trips-sunken)", color: "var(--trips-ink)" } },
  },
  iconBtnSm: {
    width: "2.25rem",
    height: "2.25rem",
    position: "relative",
    "::after": { content: '""', position: "absolute", inset: "-4px" },
  },
  link: {
    color: "var(--brand)",
    fontWeight: 600,
    textDecoration: "underline",
    textDecorationColor: "color-mix(in srgb, var(--brand) 35%, transparent)",
    textUnderlineOffset: "3px",
    cursor: "pointer",
    borderRadius: "4px",
    outline: "none",
    ":focus-visible": { boxShadow: ring },
    [HOVER]: { ":hover": { textDecorationColor: "var(--brand)" } },
  },
  focusable: {
    outline: "none",
    ":focus-visible": { boxShadow: ring },
  },
  spinner: {
    width: "1rem",
    height: "1rem",
    borderRadius: "var(--trips-control-radius, 999px)",
    borderWidth: "2px",
    borderStyle: "solid",
    borderColor: "currentColor",
    borderTopColor: "transparent",
    animationName: spin,
    animationDuration: "700ms",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
    flexShrink: 0,
  },

  // ── Fields ────────────────────────────────────────────
  label: {
    display: "block",
    fontSize: "0.8125rem",
    fontWeight: 600,
    color: "var(--trips-ink)",
    marginBottom: "0.375rem",
  },
  field: {
    width: "100%",
    minHeight: "2.75rem",
    paddingInline: "0.875rem",
    paddingBlock: "0.625rem",
    borderRadius: "var(--trips-field-radius)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--trips-line-strong)",
    backgroundColor: "var(--trips-raised)",
    color: "var(--trips-ink)",
    fontSize: "1rem",
    lineHeight: 1.4,
    outline: "none",
    transitionProperty: "border-color, box-shadow",
    transitionDuration: "140ms",
    "::placeholder": { color: "var(--trips-ink-faint)" },
    ":focus": { borderColor: "var(--brand-fill)", boxShadow: "0 0 0 3px var(--brand-soft)" },
    ":focus-within": { borderColor: "var(--brand-fill)", boxShadow: "0 0 0 3px var(--brand-soft)" },
    ":disabled": { opacity: 0.55 },
    "@media (min-width: 640px)": { fontSize: "0.9375rem" },
  },
  fieldBare: {
    width: "100%",
    backgroundColor: "transparent",
    color: "var(--trips-ink)",
    borderWidth: 0,
    padding: 0,
    outline: "none",
    fontSize: "1rem",
    "::placeholder": { color: "var(--trips-ink-faint)" },
    "@media (min-width: 640px)": { fontSize: "0.9375rem" },
  },
  textarea: { resize: "none", minHeight: "5rem", fontFamily: "inherit", fieldSizing: "content" },
  hint: { fontSize: "0.8125rem", color: "var(--trips-ink-tertiary)", marginTop: "0.375rem" },
  errorText: { fontSize: "0.8125rem", color: "var(--trips-danger)", marginTop: "0.375rem" },

  // ── Chips ─────────────────────────────────────────────
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    minHeight: "1.625rem",
    paddingInline: "0.625rem",
    borderRadius: "var(--trips-control-radius, 999px)",
    fontSize: "0.75rem",
    fontWeight: 500,
    lineHeight: 1,
    whiteSpace: "nowrap",
    backgroundColor: "var(--trips-sunken)",
    color: "var(--trips-ink-secondary)",
  },
  chipAccent: { backgroundColor: "var(--brand-soft)", color: "var(--brand)" },
  chipOk: { backgroundColor: "color-mix(in srgb, var(--trips-ok) 12%, transparent)", color: "var(--trips-ok)" },
  chipOutline: {
    backgroundColor: "transparent",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--trips-line-strong)",
  },
  chipMono: { fontFamily: "var(--trips-mono)", fontSize: "0.6875rem", letterSpacing: "0.06em", textTransform: "uppercase" },
  // Selectable pill (filters, vibes, segmented choices).
  pill: {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    minHeight: "2.5rem",
    paddingInline: "0.9375rem",
    borderRadius: "var(--trips-control-radius, 999px)",
    fontSize: "0.875rem",
    fontWeight: 500,
    whiteSpace: "nowrap",
    cursor: "pointer",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--trips-line-strong)",
    backgroundColor: "transparent",
    color: "var(--trips-ink-secondary)",
    transitionProperty: "background-color, border-color, color, transform",
    transitionDuration: "160ms",
    outline: "none",
    position: "relative",
    "::after": { content: '""', position: "absolute", inset: `${band44} -2px` },
    ":focus-visible": { boxShadow: ring },
    ":active": { transform: "scale(0.96)" },
    [HOVER]: { ":hover": { borderColor: "var(--trips-ink)", color: "var(--trips-ink)" } },
  },
  pillOn: {
    backgroundColor: "var(--trips-ink)",
    borderColor: "var(--trips-ink)",
    color: "var(--trips-canvas)",
    [HOVER]: { ":hover": { color: "var(--trips-canvas)" } },
  },

  // ── Surfaces ──────────────────────────────────────────
  skeleton: {
    borderRadius: "var(--trips-radius-sm)",
    backgroundColor: "var(--trips-sunken)",
    backgroundImage:
      "linear-gradient(100deg, transparent 30%, color-mix(in srgb, var(--trips-raised) 70%, transparent) 50%, transparent 70%)",
    backgroundSize: "200% 100%",
    animationName: shimmer,
    animationDuration: "1.6s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
    [REDUCE]: { animationName: "none" },
  },
  alert: {
    display: "flex",
    alignItems: "flex-start",
    gap: "0.625rem",
    padding: "0.875rem 1rem",
    borderRadius: "var(--trips-radius)",
    backgroundColor: "var(--trips-danger-soft)",
    color: "var(--trips-danger)",
    fontSize: "0.875rem",
    lineHeight: 1.5,
  },
  notice: {
    display: "flex",
    alignItems: "flex-start",
    gap: "0.625rem",
    padding: "0.875rem 1rem",
    borderRadius: "var(--trips-radius)",
    backgroundColor: "var(--brand-soft)",
    color: "var(--trips-ink)",
    fontSize: "0.875rem",
    lineHeight: 1.5,
  },

  // ── Menu (popover) ────────────────────────────────────
  menuWrap: { position: "relative", display: "inline-flex" },
  menu: {
    position: "absolute",
    top: "calc(100% + 0.375rem)",
    right: 0,
    zIndex: 40,
    minWidth: "13rem",
    padding: "0.375rem",
    borderRadius: "var(--trips-radius)",
    backgroundColor: "var(--trips-raised)",
    boxShadow: "var(--trips-shadow-3)",
    animationName: rise,
    animationDuration: "160ms",
    animationTimingFunction: "var(--trips-ease-out)",
    transformOrigin: "top right",
    [REDUCE]: { animationName: "none" },
  },
  menuItem: {
    display: "flex",
    alignItems: "center",
    gap: "0.625rem",
    width: "100%",
    minHeight: "2.75rem",
    paddingInline: "0.625rem",
    borderRadius: "0.5rem",
    fontSize: "0.875rem",
    fontWeight: 500,
    textAlign: "left",
    color: "var(--trips-ink)",
    backgroundColor: "transparent",
    cursor: "pointer",
    textDecoration: "none",
    outline: "none",
    // Inset, so the ring never paints over the item above or below it.
    ":focus-visible": { backgroundColor: "var(--trips-wash)", boxShadow: "inset 0 0 0 2px var(--brand-ring)" },
    ":disabled": { opacity: 0.45, cursor: "not-allowed" },
    [HOVER]: { ":hover": { backgroundColor: "var(--trips-wash)" } },
  },
  menuItemDanger: { color: "var(--trips-danger)" },
  menuRule: { height: "1px", marginBlock: "0.375rem", marginInline: "0.25rem", backgroundColor: "var(--trips-line)" },

  // ── Dialog ────────────────────────────────────────────
  scrim: {
    position: "fixed",
    inset: 0,
    zIndex: 80,
    backgroundColor: "var(--trips-scrim)",
    backdropFilter: "blur(3px)",
    animationName: fade,
    animationDuration: "200ms",
    [REDUCE]: { animationName: "none" },
  },
  dialog: {
    position: "fixed",
    zIndex: 81,
    display: "flex",
    flexDirection: "column",
    backgroundColor: "var(--trips-surface)",
    color: "var(--trips-ink)",
    boxShadow: "var(--trips-shadow-3)",
    outline: "none",
    overflow: "hidden",
    [PHONE]: {
      insetInline: 0,
      bottom: 0,
      maxHeight: "92dvh",
      borderTopLeftRadius: "1.5rem",
      borderTopRightRadius: "1.5rem",
      paddingBottom: "env(safe-area-inset-bottom)",
      animationName: sheetUp,
      animationDuration: "320ms",
      animationTimingFunction: "var(--trips-ease-out)",
    },
    "@media (min-width: 640px)": {
      top: "50%",
      left: "50%",
      translate: "-50% -50%",
      width: "min(30rem, calc(100vw - 2rem))",
      maxHeight: "min(44rem, calc(100dvh - 2rem))",
      borderRadius: "1.5rem",
      animationName: rise,
      animationDuration: "220ms",
      animationTimingFunction: "var(--trips-ease-out)",
    },
    [REDUCE]: { animationName: "none" },
  },
  dialogWide: { "@media (min-width: 640px)": { width: "min(36rem, calc(100vw - 2rem))" } },
  dialogHead: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "1rem",
    paddingInline: "1.5rem",
    paddingTop: "1.375rem",
    paddingBottom: "0.5rem",
  },
  // Once the body scrolls under it, as the foot's rule already marks the bottom.
  dialogHeadRuled: { boxShadow: "inset 0 -1px 0 var(--trips-line)" },
  dialogTitle: {
    fontFamily: "var(--trips-display)",
    fontSize: "1.875rem",
    lineHeight: 1.05,
    letterSpacing: "-0.01em",
    fontWeight: 400,
    margin: 0,
  },
  dialogBody: {
    paddingInline: "1.5rem",
    paddingBottom: "1.5rem",
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: "1.125rem",
  },
  dialogFoot: {
    display: "flex",
    justifyContent: "flex-end",
    gap: "0.625rem",
    paddingInline: "1.5rem",
    paddingBlock: "1rem",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "var(--trips-line)",
    // Phones: side by side in thumb reach (the buttons share the row, in
    // index.css), wrapping the primary under Cancel when its label is long.
    [PHONE]: { flexWrap: "wrap", paddingBlock: "0.75rem" },
  },

  // ── Layout helpers ────────────────────────────────────
  row: { display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 },
  rowWrap: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" },
  between: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", minWidth: 0 },
  stack: { display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 },
  grow: { flexGrow: 1, minWidth: 0 },
  noShrink: { flexShrink: 0 },
  engraving: {
    display: "block",
    width: "min(17rem, 68vw)",
    aspectRatio: "1",
    marginBlock: "-1rem -0.5rem",
    backgroundColor: "var(--trips-ink-secondary)",
    maskSize: "contain",
    maskRepeat: "no-repeat",
    maskPosition: "center",
  },
})
