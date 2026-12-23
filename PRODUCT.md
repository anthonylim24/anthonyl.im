# anthonyl.im — Design Context

Read the section for the route you are changing before any UI work. Always-on engineering rules live in [`AGENTS.md`](AGENTS.md); this file is the only copy of the design context.

Each surface has its own visual identity; all share the craft principles below.

**Register:** landing + chatbot = brand surfaces; BreathFlow / Trips = product UIs. Infer the register from the route before applying craft rules.

---

## House style (every route)

How to design here, in short:

1. **One living thing, and quiet around it.** Each surface has one centerpiece that responds (Lim, the droplet, the cat, the map) and chrome that stays out of its way. Never two vivid moments in one viewport.
2. **Worlds do not mix.** Each app owns its material, type pair, single accent and motion character. Nothing is shared between them except the standards below.
3. **Type carries the hierarchy.** One display face with character, one text face that disappears; contrast in big steps of size, weight and tracking.
4. **One accent, many tinted neutrals.** The accent means one thing. Dark mode is designed, not inverted.
5. **Motion is physics with a reason.** Springs for anything touched; every animation orients, reveals or confirms. Decorative-only motion is cut.
6. **Every state is designed:** empty, loading, error, long content, phone, dark, reduced motion.

### Boot screens

Each app's first paint is a small scene in its own world, drawn in `index.html` and held until the app can take over (engineering rules in `AGENTS.md`, Routing). It says what is really loading in the app's voice and hands off without a seam. Each scene is described beside its template in `frontend/index.html`; the lab's hands off to the hero's painted still, Trips' to the index or workspace skeletons, sign-in's to Clerk's form.

Page changes use short native view transitions, including Back and Forward. The Lab-to-BreathFlow mark and Trips' day previews connect to their matching detail; unrelated pages simply dissolve. Reduced motion, browsers without the API, and slow route commits navigate without waiting for animation.

### Standards

- **Contrast:** WCAG AA. 4.5:1 for text, 3:1 for control edges and focus rings, in both themes.
- **Reduced motion:** every transform, pulse and camera move honors `prefers-reduced-motion`, keeping the information and dropping the travel.
- **Touch targets:** at least 44 × 44 px.
- **Focus:** a visible ring on every interactive element, in the route's accent.
- **ARIA:** live regions, proper roles and explicit labels on every dynamic surface (the breathing cat, 3D stop pins, status banners).
- **Long strings:** no layout breaks on long Korean / hangul text; user strings use `overflow-wrap: anywhere`.

### The worlds at a glance

| Route | Material | Display / text | Accent | Motion |
|-------|----------|----------------|--------|--------|
| `/` Lim | Sorbet studio: cream, night indigo | Fredoka / Inter | Coral | Squash, stretch and bounce |
| `/lab` | Bone card, ink | Archivo / Fragment Mono | Ultramarine | Taut springs, ink dissolve |
| `/littlebite` | Porcelain, painted blue on ivory | Bricolage Grotesque / DM Sans | Ultramarine | Stickers pressed on, peeled and turned |
| `/breathwork` | Cotton paper, ink-blue at night | Fraunces / Geist | The technique's pigment | Wet paint spreading at the pace of a breath |
| `/trips` | Chart paper | Instrument Serif / Inter, Fragment Mono for data | Signal orange for chrome, the trip's own accent for identity | Camera flights, springy pins |

---

## Design Context: `/lab` — anthonyl.im Lab Landing

Code: `frontend/src/pages/Landing/`.

- **Hero:** if the GPU context is lost, the live droplet is removed and the painted field stays visible for the rest of the visit.
- **License:** commercial use needs a `three-blocks` license.

---

## Design Context: `/littlebite` — Little Bite landing page

Code: `frontend/src/pages/LittleBite/`. The page advertises an iPhone food journal that is not out yet; it says "Coming soon" plainly and makes no claim the app's store listing does not.

- **Material:** Porcelain. A blue floral plate frames the iPhone journal and reappears under earned stickers. Broad waves connect breakfast blue, toasted beige, dinner blue and mist on ivory. At night the header turns ultramarine and the journal sits on navy.
- **Type:** Bricolage Grotesque ExtraBold for the wordmark, display lines and giant figures. DM Sans Medium and Bold for copy and controls.
- **Accent:** ultramarine ink (`#1135AE`) and camera blue (`#103AD5`). The smiling bitten circle identifies the app.
- **Stickers:** food cutouts generated for the page and credited as such in the footer (the croissant and latte are studio shots laid into the sample photo, the croissant on its emptied plate, so the Scan cuts like for like) with a baked white die-cut edge and a separate lift shadow, so lifting is opacity and transform only. Only the phone, stickers, name tags and small stamps lean; type, rules and fields sit level.
- **Words:** one display line a section, at most one line of support, and no eyebrow taglines; a sentence that restates the picture beside it is cut. Level caps are app UI, leaning caps are stamps. Rules are 2px under a head and 1px between rows; fine print is 14px regular.
- **Motion:** nothing on an idle page moves. A sticker is pressed on, peeled, carried, or a page is turned. Each set piece (the hero's sticker heap, the scroll-driven Scan, the playable Stick it on, the page turn) fits alone in one viewport, so what is touched and what answers are on screen together, and may hold one still invitation: a corner resting slightly lifted until first use.
- **Light:** fields are flat; only lifted things show light. The hero's stickers are vinyl drawn in WebGL2 (a lazy chunk; the DOM stickers are the fallback): a quiet sheen that follows the pointer, and a real curl with paper backing when one is peeled.
- **The visitor's day:** what is stuck on in Stick it on is printed back by the widgets and the closing mark (`foundation/visitorDay.ts`).
- **Reduced motion:** every word, figure and sticker stays; travel, scale and scroll-pinning go. The only animation left is a 0.3 s fade.
- **Layout shift:** every sticker's place is printed as a ghost before its image exists, and the giant settings sit in boxes of fixed height. The boot screen and browser chrome follow the hero in both themes.
- **Anti-references:** no WebGL beyond the hero's sticker material, no glow or plastic glare, no tape or torn edges, no hype words. Do not borrow BreathFlow's Fraunces or the Trips atlas.

---

## Design Context: `/` — Lim, the jelly companion

Code: `frontend/src/chat/` (page shell `frontend/src/App.tsx`). Engineering notes: [`docs/lim.md`](docs/lim.md).

### Users
Visitors who open `/` (from the landing page or a shared link). Recruiters, prospective collaborators, friends, curious engineers. They're trying to get a feel for who Anthony is — fast. They scan, they pivot, they leave if it doesn't earn attention.

### Brand Personality
**Playful, Warm, Crafted.** Lim is a Pixar-soft jelly who answers for Anthony. The craft shows in how Lim moves; the chat itself stays calm and readable.

**Emotional goal:** Delight in the first second (Lim pops in, bounces, shakes it off, looks at you), then a reassuring "this person ships" feeling. The mascot is the demo.

### Aesthetic Direction
- **Five jellies, one Lim:** the visitor picks who Lim is from the picture beside its name. Mochi (milky coral, the default, a nursery at golden hour), Soda (a clear fizzy drop by a pool), Flan (custard, caramel and a cherry in a night café), Cub (a melon gummy bear in a blossom glade) and Moon (a floating jellyfish in a lagoon). Name, voice, faces, tricks and toys are the same for all of them.
- **Material:** real jelly, lit like an animated film: light bends, tints and glows through it and colors the floor. The set is soft, warm and out of focus; Lim is the sharpest thing in the picture.
- **Behaviors:** a gentle drag carries Lim as a teardrop. Everything wobbles: pokes ring outward, landings travel up to the crown, ears and curls whip after.
- **Easter eggs:** keep them discoverable, never required.
- **Anti-references:** no purple "AI" gradients, no glowing borders, no rainbow typing indicators. Do not reuse the landing's ultramarine, BreathFlow's watercolor or the Trips atlas.

### Per-route Tokens
`--chat-*` in `frontend/src/chat/chat.css`.

---

## Design Context: `/breathwork/*` — BreathFlow ("Watercolor breath")

Code: `frontend/src/breathflow/`.

### Users
Wellness enthusiasts and people seeking anxiety / stress relief. They open BreathFlow when they need to decompress, build a daily breathing habit, or access structured breathwork techniques backed by science. The context is often evening wind-down, pre-performance calm, or mid-day stress breaks — moments that demand a UI that feels immediately calming upon launch.

### Brand Personality
**Calm, Scientific, Hand-made.** A precision instrument painted by hand: evidence-based protocols, delivered as a living watercolor. Gamification (XP, levels, wax-seal badges) exists to sustain habit, not to entertain.

**Emotional goals:** Immediate calm (wet paint spreading slowly on paper) and quiet confidence (the bloom fills exactly as long as the breath).

### What it does
- **Journeys:** built only from published protocols (no new technique or claim). Journey ids are persisted: never rename them.

### Aesthetic Direction
- **Paint:** pigment on the page's own cotton paper. Washes settle into the paper's tooth, dry with darker edges and back-runs, and glaze (layers deepen; none goes opaque). The breath bloom is wet paint: it spreads with the inhale and dries as the breath goes out. Splatter is flicked off a loaded brush. At night the paper is ink-blue and the pigments glow.
- **Cat:** lit by a warm key from the upper left, with warm floor bounce in the shadows. A dry-brush line, heavier on the shadow side and broken where the brush lifts; pigment pools on the paper under it.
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

## Trips — Atlas

The library is a collection of mapped postcards. Put the next departure and planning actions beside a compact globe. Let each trip’s real stops, dates and name carry the postcard. See [DESIGN.md](DESIGN.md) for the visual system.

Starting a trip follows one reading order from destinations and dates through the optional name, AI draft choice and Create trip. On phones the map sits beside the invitation so the full default form fits at 390 × 844. When several stops are mapped, matching numbers link each pin to its destination. Free-text places stay in the list even without a pin.

Inside a trip, Overview stays beside the scrollable dates. The six Atlas sections wrap to fit on phones. The live plan comes first, followed by trip totals, the day list and bookings. The phone switch pairs List with Map on Overview and Itinerary with Map inside a day.

Map numbers match the dated rows on Overview and the stop order inside a day. A hotel symbol sits above the check-in number. Hearts link saved places to their pins. Budget leads with the balance, Checklist pairs the count with progress and the recap groups memories by day.

During a trip in Atlas or Orbit, Skip on a stop or the live overview asks “What did you do instead?” Choose a place, tap a quick activity or log your own words. The new stop appears as Done in the same time slot, with the skipped plan still visible. Dismissing the question keeps just the skip.

## Trips — Orbit experiment

Atlas is the default. The Orbit switch in the Trips header and the command palette change the entire app on this device. Orbit starts in dark mode. Each design remembers its own light, dark or system preference. The retired Liquid Glass preference has no effect.

Orbit links retain the chapter, tool and selected date for day-specific Go tools. The illustrated book opens into Dream, Plan, Go and Relive. Its globe and maps use real trip coordinates. Plan connects stops in itinerary order and shows estimated travel between adjacent eligible places. In Go → Time travel, turn the dial, choose a stop or use the keyboard range to explore a day without editing it. The hand follows local time through overnight stops. The complete list of timed stops stays available when the dial has room for only a few.

New trips move through Route, Dates and Plan. The cover bookmark follows the current step. Switching between the illustration and the map or revisiting a step keeps the answers. In Plan, today's summary opens into the full briefing with Details. On a phone the day list puts times over stop names and groups Done, Skip and Loved it directly under each stop.

- **Explore.** Scrub through dated trips on the flat-lit globe. Drag or use arrow keys to rotate, then double-click or press Home to recenter. Arcs join trips in date order and do not imply booked routes. An active trip opens on its briefing. Turn the globe or choose a destination tab to see the trip dates and local clock. Pins use the trip center or first located stop. Trips without coordinates stay in the destination tabs and searchable library.
- **Create.** The desktop and phone headers open a three-step builder. Choose destinations, adjust dates, then name the trip and choose an empty plan or an AI draft. Switch between cover and map while planning. Earlier steps retain edits.
- **Dream.** Browse saved places, move ideas between days on Canvas by dragging or selecting, and compare votes in Together. Votes persist privately per member in Supabase. Presence fades after 25 seconds. Save travel style to sync selected preferences to your other devices and include them in Orbit concierge questions. Existing browser-only preferences stay local until saved. Photo discovery reads location locally. Only an explicit request sends a resized image to Gemini for a landmark suggestion to check.
- **Plan.** Start with the full itinerary. Search across days, open a stop or add one directly from its day. Compare pace puts whole matching days on one local-time scale. It uses the timeline’s estimates for travel and stop duration, highlights schedule conflicts, and shows the longest gap of at least 15 minutes.
- **Go.** Check the local briefing and Wallet, or play through a day with Time travel. Add a stop intent and travel cushion in the day editor. For a sunset visit after another timed pin, the day plan flags a late arrival and Briefing previews staying longer. The proposal rounds down to a five-minute arrival at least 20 minutes before sunset when possible. Travel includes a 10-minute cushion by default. Sunset comes from the forecast or a local solar estimate. Moving the visit preserves explicit duration and previews the next stop. Light and walking times are estimates. Check route requests walking or transit times from Google for supported legs. Check hours shows regular hours when available. Weather appears when a forecast is available. Wallet pairs departure and arrival stations with local times. The import drawer opens with the keyboard closed. Drop a file on the envelope or open the file picker to read .eml and UTF-8 .txt files up to 3 MB locally. Review the message text before choosing Extract bookings to send it to AI. Attachments are excluded. Wallet hides booking details after 90 seconds or when the tab is hidden. Calendar reminders omit names and booking credentials. When configured, Gmail sync checks travel subjects every five minutes while Wallet is visible and authorized. Review opens one message locally. Leaving Wallet clears the queue and session. Track flight requests the public flight number from Aviationstack near departure, checking the date and available airport codes on the server. Updates run every two minutes while visible until the flight ends or tracking stops. Flight status search sends the flight number and date to Google when opened. Replan previews delays before applying them and protects reservations. Surprise me checks how much walking and visiting can fit before the next stop.
- **Travel.** Trace route steps through pinned stops across days and skips parked and skipped stops. Use the range control or previous and next buttons. On desktop the schedule sits beside the map. A stop opens in a drawer over the schedule. Use the date strip to change days and Overview to return to the board. Budget, Checklist and Essentials use the full desktop workspace. The mobile dock switches between the list and the map.
- **Relive.** History records movement only after consent while the trip is visible in Orbit. Hiding the page pauses GPS until resumed. Leaving the trip stops recording. Replay and clear the latest 2,000 points per account and trip in this browser. The shared journal entry and loved stops appear before the private daily photo. A daily photo starts on this device. Sync a resized private copy to your account or delete each copy separately. Account photos are removed on loss of trip access or deletion of the day or trip. In supported browsers, export an illustrated movie of all days with optional music. Private photos and journal text stay out of the movie export. Motion respects reduced-motion preferences.
- **Remember.** In the trip menu, Make a postcard saves a local 1800 × 1200 PNG. Pick a trip or day illustration, edit the caption, and optionally include dates. The choice stays in the dialog and leaves the itinerary unchanged. The recap remains a separate summary. Paper exports use a white background.

## Design Context: photoreal 3D view — "Fly the day"

Code: `frontend/src/pages/Trips/photoreal/`.

- **Light:** no bloom, god rays or clouds.
- **Rules:** **must unmount** when closed (never React `Activity`).
