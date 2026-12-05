import * as stylex from "@stylexjs/stylex"

// The concierge's button. Its own styles, so the Trips layout chunk that
// shows it does not carry the panel's (chat.stylex.ts).

const ring = "0 0 0 2px var(--trips-canvas), 0 0 0 4px var(--brand-ring)"

export const launcher = stylex.create({
  fab: {
    position: "fixed",
    right: "1.125rem",
    bottom: "calc(1.125rem + env(safe-area-inset-bottom, 0px))",
    zIndex: 40,
    display: "grid",
    placeItems: "center",
    width: "3.5rem",
    height: "3.5rem",
    borderRadius: "999px",
    backgroundColor: "var(--trips-ink)",
    color: "var(--trips-canvas)",
    boxShadow: "var(--trips-shadow-3)",
    cursor: "pointer",
    outline: "none",
    ":focus-visible": { boxShadow: `var(--trips-shadow-3), ${ring}` },
    // On phones and tablets the trip page has a docked bottom bar; the button
    // sits inside it rather than floating over the itinerary.
    "@media (max-width: 1023.98px)": {
      right: "0.75rem",
      bottom: "calc(0.5rem + env(safe-area-inset-bottom, 0px))",
      width: "3rem",
      height: "3rem",
      boxShadow: "none",
    },
  },
  hidden: { pointerEvents: "none", opacity: 0 },
  icon: { width: "1.375rem", height: "1.375rem", flexShrink: 0 },
})
