import * as stylex from "@stylexjs/stylex"

// Trips' shared focus ring. A box-shadow, not an outline: the unlayered
// `.trips :focus-visible { outline: none }` in index.css beats any outline set here.
const ring = "0 0 0 2px var(--trips-canvas), 0 0 0 4px var(--brand-ring)"
const SHORT = "@media (max-height: 420px)"

const pulse = stylex.keyframes({
  "0%": { opacity: 0.45 },
  "50%": { opacity: 0.9 },
  "100%": { opacity: 0.45 },
})

export const mapStyles = stylex.create({
  root: {
    position: "relative",
    width: "100%",
    height: "100%",
    overflow: "hidden",
    backgroundColor: "var(--trips-sunken)",
    isolation: "isolate",
  },
  rootAmbient: { backgroundColor: "transparent", overflow: "visible" },
  // The fallback chart has no zoom buttons, so Wishlist sits on the same
  // line as the day chip until the interactive map is ready.
  legendAtTop: { "--map-rail-space": "12rem" },
  leftOverlay: {
    maxWidth: {
      default: "calc(100% - var(--map-rail-space, 5rem))",
      [SHORT]: "calc(100% - var(--map-rail-space, 7.75rem))",
    },
  },
  // Limb shading over the globe (the map draws a flat disc in light mode):
  // a soft terminator bottom-right and a contact shadow underneath.
  shade: {
    position: "absolute",
    inset: "5%",
    borderRadius: "999px",
    pointerEvents: "none",
    backgroundImage:
      "radial-gradient(circle at 34% 28%, rgb(255 255 255 / 0.22), transparent 42%), radial-gradient(circle at 50% 50%, transparent 58%, rgb(20 23 26 / 0.16) 100%)",
    boxShadow: "0 2.5rem 3.5rem -2rem rgb(20 23 26 / 0.35)",
  },
  canvas: {
    position: "absolute",
    inset: 0,
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: { default: "700ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    transitionTimingFunction: "var(--trips-ease-out)",
  },
  // A working map replaces its chart the moment it is ready, so a long fade
  // reads as a washed-out map with a disabled-looking pin. The globe keeps its entrance.
  canvasQuick: { transitionDuration: { default: "160ms", "@media (prefers-reduced-motion: reduce)": "0ms" } },
  canvasReady: { opacity: 1 },
  chart: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    pointerEvents: "none",
  },
  chartLoading: {
    animationName: pulse,
    animationDuration: "2.4s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
    "@media (prefers-reduced-motion: reduce)": { animationName: "none" },
  },
  chartRule: { stroke: "var(--trips-line)", strokeWidth: 1, vectorEffect: "non-scaling-stroke" },
  chartRoute: {
    fill: "none",
    stroke: "var(--ta-fill)",
    strokeWidth: 1.5,
    strokeDasharray: "1 5",
    strokeLinecap: "round",
    vectorEffect: "non-scaling-stroke",
  },
  chartDot: { fill: "var(--ta-fill)", stroke: "var(--trips-raised)", strokeWidth: 1.5 },
  // Where the traveler sleeps: the map pin's ink-ringed paper tile.
  chartHotel: { fill: "var(--trips-canvas)", stroke: "var(--trips-ink)", strokeWidth: 1.75 },
  // A wishlist place on the chart: the map pin's hollow disc and heart, as a button.
  chartIdea: {
    color: "var(--trips-wish)",
    cursor: "pointer",
    pointerEvents: "auto",
    outline: "none",
  },
  // The hit area: 22 units, 44 px and up at the sizes a workspace map is drawn.
  chartIdeaHit: { fill: "transparent" },
  chartIdeaFocus: {
    fill: "none",
    stroke: "var(--brand-ring)",
    strokeWidth: 2,
    vectorEffect: "non-scaling-stroke",
    opacity: { default: 0, [stylex.when.ancestor(":focus-visible")]: 1 },
  },
  chartIdeaRing: {
    fill: "var(--trips-canvas)",
    stroke: "currentColor",
    strokeWidth: 2,
    vectorEffect: "non-scaling-stroke",
  },
  // Top right: the map's controls, then the wishlist's key under them.
  rail: {
    position: "absolute",
    top: "0.75rem",
    right: "0.75rem",
    zIndex: 4,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "0.5rem",
    pointerEvents: "none",
  },
  controls: {
    position: "relative",
    pointerEvents: "auto",
    display: "flex",
    flexDirection: "column",
    padding: "0.25rem",
    borderRadius: "0.875rem",
    backgroundColor: "color-mix(in srgb, var(--trips-raised) 92%, transparent)",
    boxShadow: "var(--trips-shadow-2)",
    backdropFilter: "blur(10px)",
    [SHORT]: { display: "grid", gridTemplateColumns: "repeat(2, 2.75rem)" },
  },
  control: {
    display: "grid",
    placeItems: "center",
    width: "2.75rem",
    height: "2.75rem",
    borderRadius: "0.625rem",
    color: "var(--trips-ink-secondary)",
    backgroundColor: { default: "transparent", ":hover": "var(--trips-sunken)" },
    cursor: "pointer",
    position: "relative",
    transitionProperty: "background-color, color",
    transitionDuration: { default: "140ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    outline: "none",
    boxShadow: { default: "none", ":focus-visible": ring },
  },
  controlOn: { color: "var(--brand)" },
  controlRule: {
    height: "1px",
    marginBlock: "0.25rem",
    marginInline: "0.375rem",
    backgroundColor: "var(--trips-line)",
    [SHORT]: { display: "none" },
  },
  // The wishlist's key, set like the map chip opposite it.
  legend: {
    position: "relative",
    pointerEvents: "auto",
    borderRadius: "999px",
    backgroundColor: "color-mix(in srgb, var(--trips-raised) 92%, transparent)",
    boxShadow: "var(--trips-shadow-2)",
    backdropFilter: "blur(10px)",
  },
  legendBtn: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4375rem",
    minHeight: "2.75rem",
    paddingInlineStart: "0.75rem",
    paddingInlineEnd: "0.875rem",
    borderRadius: "999px",
    fontFamily: "var(--trips-mono)",
    fontSize: "0.6875rem",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
    color: "var(--trips-ink)",
    backgroundColor: { default: "transparent", ":hover": "var(--trips-sunken)" },
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: { default: "140ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    outline: "none",
    boxShadow: { default: "none", ":focus-visible": ring },
  },
  legendBtnOff: { color: "var(--trips-ink-secondary)" },
  legendMark: { flexShrink: 0, color: "var(--trips-wish)" },
})
