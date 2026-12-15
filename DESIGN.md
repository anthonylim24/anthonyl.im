# Trips · Atlas postcards and the Orbit travel book

Atlas is for finding a saved journey or starting one. Keep both choices in the first phone viewport. A split atlas gave the globe more room but narrowed the library. A departure board made dates easy to compare but left maps the size of stamps. Postcards give each journey a recognizable piece of geography, even without a photograph.

## The page

Set the invitation beside the globe. Follow it with the next trip as a text link, then a single solid planning action and a lighter alternative. Search sits with the library. On a phone the first saved trip should fit through its dates at 390 × 844. At 1280 × 800 three destinations and dates should fit side by side.

The chart is the front of the postcard. Frame stops in a 9:4 panorama using the actual route, or draw a graticule while the map loads. Use the map’s boundary ink for major roads and water label ink for waterways. Give pins a paper halo. Put timing on the chart, then the name, destinations, dates and sharing information on the page. Allow the name and destination to take separate lines.

## Starting a trip

Treat the form as the address side of the postcard. Align the destination, dates and name on writing lines. On focus, the line gives way to a single inset ring. Keep each label and its choices 4 px apart, with 20–28 px between groups. The calendar and chevron signal that the date range opens. Underline the selected duration and reserve the solid ink fill for Create trip. Show a repeated day count once, retaining the full count in the accessible date label. Fit the four durations on one row at 390 px and two below 360 px.

The phone globe sits beside the question. Let the selected places supply its labels. Center one name over its pin. For multiple mapped places, print the same stop number on each pin and beside its name, leaving space below for expanded credits. A typed place without coordinates has no marker. On desktop, keep names beside the numbered pins and group the globe, toolbar and credits on one map surface. Show the year beside Dates when the trip leaves the current calendar year.

Keep nearby numbers legible on both the live map and the fallback chart. Spread neighboring badges into a row on the small map. When rows collide, use the nearest free spaces and connect the final badge centers on the chart. The phone map stays 132 px wide. It grows from 132 to 156 px tall at 16 mapped stops to fit a fourth row above the credits. Stack named pins vertically on the desktop map when the labels would overlap.

Keep the AI brief beside its switch in reading order. Underline the single Pace choice like the duration. Use tinted chips for the interests a traveler can combine. Place Create and Cancel after the last answer. During creation and drafting, keep progress and actions in view. Bring the first invalid answer back into focus on submission.

## Inside a trip

Read the itinerary as a working travel folio. Put the name and dates together, with the trip actions in one quiet line. Keep Overview beside the scrolling calendar so the reader can always get back. Ink locates the open day, the trip-colored dot means today and the orange underline marks the active planning section. Wrap Atlas sections on narrow paper so that people can see every choice.

Reserve a single paper surface for the live plan. Set the totals and dated rows directly on the page, keeping dates and forecasts in their own columns. Hover changes the paper tone without shifting a row away from its date. Keep the large map flat and aligned alongside the folio.

Use the map as the key to the page. On Overview, pair each mapped day with its number and keep its calendar date visible, including today. Inside a day, number the stops in route order. Place the lodging symbol above the check-in number. A heart on a saved place matches its map pin. Leave unlocated ideas and days without a route unmarked.

Read down a timetable. Align the first local time with the name and carry one line through the stops, transfers and current time. Set tomorrow’s destination below the current one, next to its directions. In the editor, pair start and end times on the same line. Keep the address and its pin actions together. A booking groups the date, service, confirmation and arrival or checkout time.

Lead the ledger with the balance. Align amounts by the right edge and distinguish planned and spent amounts by pattern. Put checklist progress beside the count. Keep local names and addresses together for the driver. In Concierge, align questions on a single margin and put the location symbol beside the question that uses it. Group the two invitation permissions on one track above the link action.

Open the recap with destinations and a single line of totals. Pair each memory with its day and keep the printed date with the day heading. In Orbit, use the chapter bar for orientation, keep the route tools secondary to the current stop and lead the journal with the entry before its photo.

## Orbit travel book

Explore pairs a dated trip with its place on the globe. Keep the title in the margin of the illustration. Set chapter names beside their Roman numerals and repeat the active numeral on the bookmark. On narrow screens keep the current numeral visible. Select one lead illustration per spread. Use the Lisbon series for Lisbon or Lisboa and the travel series elsewhere. Illustrations supply atmosphere. Photos, coordinates and dates come from the trip.

In Plan, read a day as a route from the numbered sign through its stations. Align the time and name with each station. Put estimated walking and transit times in the space between stations, clear of the line and its bend. Omit estimates on filtered routes. Run short routes across a wide page and let crowded routes or narrow pages flow downward.

In Go, keep the destination, departure and directions together. Time travel uses a dark dial in both themes. Set stop symbols at scheduled starts and the hand at the chosen minute. Keep the next stop and its arrows together. Retain the range and complete stop list for keyboard users and for stops too close to share the dial. In Relive, let the date, entry and loved places lead the page.

In the builder, match the active Roman numeral to the cover bookmark. A circular arrow turns the page. Give destinations a shared baseline and outline only the control in focus. Mark each end of the date range with a calendar. Match one choice to a circle and multiple interests to squares. On the day page, put the time above the stop on phones. Fill the check and heart independently so a visit can be both done and loved. Keep each action at least 44 × 44 px.

Use writing lines for names and notes. Keep the label, value and correction together. Set times and confirmation codes in Fragment Mono. Use Gloock for the book, italic Instrument Serif for the trip name above a tool, Hedvig Letters Serif for journal prose, Barlow Condensed for route signs and DM Sans for controls. Use Noto Sans KR as a Hangul fallback. Use charcoal ink on warm paper (#f6f0e2) or paper on charcoal (#101114). Carry Atlas orange (#f0582b) through the globe, day signs and selected hand. Use #a6350c on light paper and #ff9974 on dark for signal text.

## Paper and ink

Use the production Trips custom properties in frontend/src/index.css. The values below pair light and dark.

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | #f1f0eb | #0b0d10 |
| Surface | #faf9f6 | #13161a |
| Raised | #ffffff | #1a1e23 |
| Sunken | #e8e7e1 | #07090b |
| Ink | #14171a | #eceae4 |
| Secondary | #4d5259 | #b0b4ba |
| Tertiary | #696e75 | #8b9097 |
| Signal text and focus | #b33e0e | #ff9166 |
| Signal mark | #f0582b | #f0582b |

Use signal text sparingly for orientation. Trip accents identify stops and live status. Map tiles, user accents, the Clerk account button and Orbit use their own existing tokens. Orbit retains its separate navigation, theme and library composition.

## Type, spacing and motion

Use square edges for text blocks, 4 px for timing, 6–8 px for keycaps and 10, 12, 14 or 22 px for the Trips family of chart, field, panel and sheet corners. Circular icons and round controls use 50% or a full radius. Resolve all strokes, washes and status colors from the Trips line, wash, danger, brand and active trip accent variables.

Instrument Serif carries the invitation (36–132 px), section titles and trip names (40–48 px). Italic gives the question its inflection. Set reading copy and controls in Inter at 13–16 px. Fragment Mono sets dates, counts and timing marks with tabular figures. Let short labels stay compact and long names wrap.

Use a 4 px rhythm, 20 px minimum phone gutters, 24 px between charts and a single fine rule above the footer. Charts use the small Trips radius (10 px), time labels 4 px and controls a full radius. Reserve shadows for floating elements and the globe’s limb. Keep touch targets at least 44 px with a visible two-pixel focus ring. Show keyboard hints where a keyboard is likely. Keep the camera flight and hover response, reserve space for late content, and honor reduced motion.

On the library globe, anchor the phone label below its pin to clear the invitation. Keep the arrow with the departure countdown. Paint focus with an immediate outline so keyboard navigation works during transitions.
