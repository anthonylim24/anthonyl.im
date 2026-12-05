# anthonyl.im — Design Context

Read the section for the route you are changing before any UI work. Always-on engineering rules live in [`AGENTS.md`](AGENTS.md); this file is the only copy of the design context.

Each surface has its own visual identity; all share the craft principles below.

**Register:** landing + chatbot = brand surfaces; BreathFlow / Trips = product UIs. Infer the register from the route before applying craft rules.

---

## House style (every route)

How to design here, step by step, is the [`design-craft`](.agents/skills/design-craft/SKILL.md) skill. The short version:

1. **One living thing, and quiet around it.** Each surface has one centrepiece that responds (Lim, the droplet, the cat, the map) and chrome that stays out of its way. Never two vivid moments in one viewport.
2. **Worlds do not mix.** Each app owns its material, type pair, single accent and motion character. Nothing is shared between them except the standards below.
3. **Type carries the hierarchy.** One display face with character, one text face that disappears; contrast in big steps of size, weight and tracking.
4. **One accent, many tinted neutrals.** The accent means one thing. Dark mode is designed, not inverted.
5. **Motion is physics with a reason.** Springs for anything touched; every animation orients, reveals or confirms. Decorative-only motion is cut.
6. **Every state is designed:** empty, loading, error, long content, phone, dark, reduced motion.

### Boot screens

Each app's first paint is a small scene in its own world, drawn in `index.html` and held until the app can take over (engineering rules in `AGENTS.md`, Routing). It says what is really loading in the app's voice and hands off without a seam. Each scene is described beside its template in `frontend/index.html`; the lab's hands off to the hero's painted still, Trips' to the index or workspace skeletons, sign-in's to Clerk's form.

### Standards

- **Contrast:** WCAG AA. 4.5:1 for text, 3:1 for control edges and focus rings, in both themes.
- **Reduced motion:** every transform, pulse and camera move honours `prefers-reduced-motion`, keeping the information and dropping the travel.
- **Touch targets:** at least 44 × 44 px.
- **Focus:** a visible ring on every interactive element, in the route's accent.
- **ARIA:** live regions, proper roles and explicit labels on every dynamic surface (the breathing cat, 3D stop pins, status banners).
- **Long strings:** no layout breaks on long Korean / hangul text; user strings use `overflow-wrap: anywhere`.

### The worlds at a glance

| Route | Material | Display / text | Accent | Motion |
|-------|----------|----------------|--------|--------|
| `/` Lim | Sorbet studio: cream, night indigo | Fredoka / Inter | Coral | Squash, stretch and bounce |
| `/lab` | Bone card, ink | Archivo / Fragment Mono | Ultramarine | Taut springs, ink dissolve |
| `/breathwork` | Cotton paper, ink-blue at night | Fraunces / Geist | The technique's pigment | Wet paint spreading at the pace of a breath |
| `/trips` | Chart paper | Instrument Serif / Inter, Fragment Mono for data | Signal orange for chrome, the trip's own accent for identity | Camera flights, springy pins |

---

## Design Context: `/lab` — anthonyl.im Lab Landing

Code: `frontend/src/pages/Landing/`.

- **License:** the footer carries the `three-blocks` Required Notice — keep it. Commercial use needs a three-blocks license.

---

## Design Context: `/` — Lim, the jelly companion

Code: `frontend/src/chat/` (page shell `frontend/src/App.tsx`). Engineering notes: [`docs/lim.md`](docs/lim.md).

### Users
Visitors who open `/` (from the landing page or a shared link). Recruiters, prospective collaborators, friends, curious engineers. They're trying to get a feel for who Anthony is — fast. They scan, they pivot, they leave if it doesn't earn attention.

### Brand Personality
**Playful, Warm, Crafted.** Lim is a Pixar-soft coral gumdrop of jelly who answers for Anthony. The craft shows in how Lim moves; the chat itself stays calm and readable.

**Emotional goal:** Delight in the first second (Lim pops in, bounces, shakes it off, looks at you), then a reassuring "this person ships" feeling. The mascot is the demo.

### Aesthetic Direction
- **Behaviours:** a gentle drag carries Lim as a teardrop.
- **Easter eggs:** keep them discoverable, never required.
- **Anti-references:** no purple "AI" gradients, no glowing borders, no rainbow typing indicators. Do not reuse the landing's ultramarine, BreathFlow's watercolour or the Trips atlas.

### Per-route Tokens
`--chat-*` in `frontend/src/chat/chat.css`.

---

## Design Context: `/breathwork/*` — BreathFlow ("Watercolor breath")

Code: `frontend/src/breathflow/`.

### Users
Wellness enthusiasts and people seeking anxiety / stress relief. They open BreathFlow when they need to decompress, build a daily breathing habit, or access structured breathwork techniques backed by science. The context is often evening wind-down, pre-performance calm, or mid-day stress breaks — moments that demand a UI that feels immediately calming upon launch.

### Brand Personality
**Calm, Scientific, Hand-made.** A precision instrument painted by hand: evidence-based protocols, delivered as a living watercolour. Gamification (XP, levels, wax-seal badges) exists to sustain habit, not to entertain.

**Emotional goals:** Immediate calm (wet paint spreading slowly on paper) and quiet confidence (the bloom fills exactly as long as the breath).

### What it does
- **Journeys:** built only from published, non-gated protocols (no new technique or claim). Journey ids are persisted: never rename them.

### Aesthetic Direction
- **Cat:** lit by a warm key from the upper left, with warm floor bounce in the shadows.
- **Chrome:** matte paper. Celebration is a paint-splash burst, not confetti.
- **Anti-references:** ultramarine/SaaS blue-purple, glossy glass chrome, cartoon wellness, cluttered dashboards.

### Per-route Tokens

The `.breathwork` block in `frontend/src/index.css`; technique pigments in `frontend/src/breathflow/pigments.ts`.

### BreathFlow-specific Principles

1. **Serenity first.** Every design decision should reduce visual noise. White space (paper) is a feature.
2. **Scientific credibility.** Protocols, evidence labels, and safety gating stay first-class; the paint never hides the instructions.
3. **The breath is sacred.** The cat's swell and expressions must track the engine phase exactly (`breathDrive.ts`). Under `prefers-reduced-motion`, pacing stays legible through the phase word, count, the cat's pose and face, and the brush stroke.
4. **Habit > novelty.** Gamification exists to drive return visits. Never let the motivational layer overpower the breathwork itself.
5. **WebGPU is progressive.** The scene must stay a lazy chunk.

---

The March 2025 audit is historical: BreathFlow was rebuilt in `frontend/src/breathflow/`. Do not search for deleted files (`FluidOrb.tsx`, `BreathingSession.tsx`, `pages/Home.tsx`, `components/breathing/`, `sessionStore`).

---

## Design Context: photoreal 3D view — "Fly the day"

Code: `frontend/src/pages/Trips/photoreal/`.

- **Light:** no bloom, god rays or clouds.
- **Rules:** **must unmount** when closed (never React `Activity`).

---

## Design Context: `/trips/*` — Generic Trip Planner

Code: `frontend/src/pages/Trips/`. Visual spec: [`DESIGN.md`](DESIGN.md). Engineering: [`docs/trips.md`](docs/trips.md). Every destination is a trip document, not a new route tree. Shared-site Cormorant / parchment does not apply here.

### Users
Anthony and his partner, planning their trips, plus the people they share a link with. Phone for in-trip lookups; desktop for planning, AI drafts, and concierge chat.

### Brand Personality
**"The atlas": a cartographer's desk.** Map-first planner.

**Emotional goal:** See the trip as a place first, then know what happens next.

### Aesthetic Direction

- **Index:** No stock imagery or photography. The only illustrations are copperplate-style engravings (drawn with ChatGPT Image, [`docs/art.md`](docs/art.md)). **Never "Inbox".**
- **Create:** no step circles.
- **Overview tabs:** booking status chips are mono outline, never a green pill. Days past the 16-day forecast show the weather typical of the date with a "Typical" label, never as a forecast.
- **Wishlist:** a place's details never guess a photo for a business. The day picker has every day usable except a full one or one that already has the place ("Already on this day"), and a Recommended block above it: up to three days.
- **Neighborhoods:** moving a pin inside its area, removing a stop, or adding one inside an area changes nothing; only a stop outside every area groups the trip again, and areas whose stops did not change keep their words. At most 12 areas, each stop in at most one; a lone stop inside another area's shape joins it. An area's photo is never a hotel or a station, and never a photo of a landmark that only shares the area's name. Its one plain sentence is about the place: never the trip, no guidebook adjectives. Show on map draws OpenStreetMap's outline (a hairline) when it holds most of the area's stops, otherwise a soft shape around the stops, never passed off as a boundary.
- **Day:** no leg out of a flight or train booking. A rain line marks the stops the rain meets, set in ink from 70% or a storm. A number alone beside the street is its house number; a part is dropped as a postcode only when it is nothing but a 〒 number, or shaped like a postcode and either last or further from the street than the next part. A stop starting in the small hours after an evening one belongs to that night everywhere (sorting, countdowns, the timeline, calendar export).
- **Money:** a currency that cannot convert is shown as "not in totals", never guessed.
- **Prep:** "Suggest from your plan" never duplicates.
- **Offline and saving:** Enter that confirms a Korean or Japanese word never submits a field.
- **Editing:** in a day's composer, Enter takes the top result only when it is near the trip and named what was typed; Enter never takes a far place, even one named exactly as typed, and results for earlier text are never listed or taken. Every target in the stop editor's foot is 44px. Remove pin offers its Undo in the field itself, since the dock's toast cannot be reached under a sheet. A suggested start time is never past midnight or where the stop would not fit before the next one. Autosave asks Keep mine / Use theirs only on a true clash.
- **Instagram import:** never show pipeline logs or raw errors.
- **AI:** when a hotel is added or changed, the workspace offers to rework the plan around it; the rework is never automatic.
- **Accent:** two, never mixed.
- **Anti-references:** the previous toy / sticker look, glassmorphism stacks, gradient text, stock travel photography, generic SaaS dashboards. The one sanctioned exception is the opt-in Liquid Glass look below.

### The Liquid Glass look (opt-in)

It is Apple's iOS 26 Liquid Glass, not generic glassmorphism: one layer of glass over content, never glass over glass.

- **Colour:** both accents keep their jobs.
- **Where it is off:** no backdrop filter ever sits over the photoreal canvas.

### Per-route Tokens

The `.trips` block in `frontend/src/index.css` ("TRIPS — the atlas").

### Trips-specific Principles

1. **One map per viewport.** Keep the engine a lazy chunk (`maplibre`).
2. **AI-added places must carry structured locations**, never prose only.
3. **Never add destination-specific routes.**
4. **44px targets; draw your own focus ring.** Every new control needs a `--brand-ring` ring (`a.focusable`).
5. **Portals** go through `kit.tsx` `Modal`.
6. **The photoreal 3D view must unmount** when closed (never React `Activity`).
7. **Brand for chrome, trip accent for identity.** Never tint focus rings, AI actions, switches or links with `--ta*`.
8. **One state, one owner.** Model a mode as one union (`status`, `mutation`, `action`), not several booleans.
