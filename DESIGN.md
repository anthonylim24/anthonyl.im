---
name: anthonyl.im
description: Several visual worlds in one SPA; this file is the /trips atlas (map-first trip planner).
---

# Design System: anthonyl.im (Trips, "the atlas")

## Overview

**Creative North Star: "A cartographer's desk"**

This repo hosts **several independent visual worlds** under one Vite SPA. The Trips tokens belong to **Trips** (`/trips`) only. Do not apply them to the landing page, chatbot, or BreathFlow.

Trips is a map-first planner. Cool chart-paper surfaces, hairline rules, soft layered shadows, serif names set like map labels, coordinates and data in mono, and one live 3D map per page. Two accents: a constant brand accent (signal orange, `--brand*`) for chrome, and the trip's own accent (`--ta*`) for trip identity; everything else is ink and paper.

**Key characteristics**
- Display serif with an italic emphasised word ("Where to *next?*"); mono for eyebrows, coordinates and data.
- The brand accent paints chrome (focus rings, AI actions, switches, links, the compass mark); the trip accent paints trip identity (pins, route, date tiles, the status eyebrow, covers).

## Tokens (`frontend/src/index.css`, `.trips` block: "TRIPS — the atlas")

Roles: canvas for the page, surface for panes and cards, raised for menus, dialogs and fields, sunken for wells and rails; ink for text and primary buttons, secondary ink for body copy, tertiary for hints and eyebrows; `--trips-shadow-1/2/3` for card / popover / dialog; `--trips-spring` for pins and buttons, `--trips-ease-out` for reveals and sheets.

### Accent

Two accents, never mixed.

**Wishlist** (`--trips-wish`, Orchid): at least 50° of hue from every trip accent and far from the brand; 4.5:1 or better on canvas, raised and the basemap in both themes. Wishlist places on the map only: never a trip accent, never chrome.

## Map (`frontend/src/pages/Trips/map/`)

- Wishlist hearts are hollow discs with a heart, so colour is never the only difference from a stop. They travel on `AtlasMap`'s `ideaPins`, never `pins`: they never frame the camera, count as stops or join the tour. Each is described from the first paint, so nothing waits for its preview card.

## Pages

- **Index**: the heading is never "Inbox".
- **Covers**: no stock imagery.
- **Create**: no step circles.
- **Overview tabs**: the mono countdown ("in 1 h 20") is the one duration style the planner uses.
- **Day layouts**: the day always opens at the top, never scrolled for you. The day sky is one band at every width, so the engraving holds its place from day to day; it is never tinted with either accent. On dark the engraving is printed in dark ink on paper, since light lines on dark paper read as a negative (a black sun, clouds lit from below). The overview's day rows keep a glyph, not the engraving: engravings do not read below about 3rem. An hour is 60 px, so a long stop stays a card rather than a tall empty box.
- **Print**: no backgrounds or gradients.
- **Stop cards**: "Rework around the showers" lives in the day sky, not on a card. Status chips are never green.
- **Day rail**: the days fade at the start over just the 12 px inset, so no day is ever cut mid-glyph against the rule.
- **Concierge**: the stream caret and every AI affordance use the brand accent, never the trip accent.
- **Icons**: sparkle = AI generation, lightbulb = "Ideas for this day", chat glyph = concierge.

## Styling

- Compose the `a` primitives in `atlas.stylex.ts` before writing new styles: `{...sx(a.btn, a.btnPrimary)}`.
- `components/TimeZoneField.tsx` is the one time zone picker.

## Liquid Glass (opt-in look)

Code: `pages/Trips/glass/`. Design intent and where it is off: `PRODUCT.md`, "The Liquid Glass look". The canvas stays opaque in this look: it is ink buttons' text and every focus ring's gap.

**Cost** (`trips-jank.mjs`, 4× CPU, against the atlas): scrolling, map drag and typing are at parity. The first ⌘K or dialog opened on a page takes about 25 ms more (one long frame, 38 vs 3 ms of long-frame time for the palette): the system face in the mono role (`--trips-mono`) is set up and laid out for the first time. Later opens are under the long-frame threshold in both looks. Selector matching is not the cost: splitting every `:is()` list changed nothing.

## Motion

All motion is gated on `prefers-reduced-motion`.

## Do

- Keep 44px targets.
- Draw a focus ring on every new control with `--brand-ring` (`a.focusable`).
- Use the `trips-title-input` / `trips-day-title-input` classes on editable titles to opt out of the 16px phone input pin.
- Keep `overflow-wrap: anywhere` on user strings (`a.wrap`).
- Give AI-added places structured `TripLocation`s so they can become pins.
- Keep the map engine a lazy chunk (`maplibre` ≈ 1.07 MB / 290 kB gzip).

## Don't

- Bring back the previous toy / sticker look: ink outlines with hard offset shadows, pastel fills.
- Stack glassmorphism, use gradient text, stock travel photography, or generic SaaS dashboard chrome. (The opt-in Liquid Glass look is one layer of glass over content, never glass over glass.)
- Put two maps in one viewport.
- Tint chrome (focus rings, AI actions, switches, links) with the trip accent, or trip identity with the brand.
- Add destination-specific routes.
- Hide the photoreal 3D view with React `Activity`. Unmount it.
