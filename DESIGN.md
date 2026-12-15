# Trips · Atlas postcards

Atlas is for finding a saved journey or starting one. Keep both choices in the first phone viewport. A split atlas gave the globe more room but narrowed the library. A departure board made dates easy to compare but left maps the size of stamps. Postcards give each journey a recognizable piece of geography, even without a photograph.

## The page

Set the invitation beside the globe. Follow it with the next trip as a text link, then a single solid planning action and a lighter alternative. Search sits with the library. On a phone the first saved trip should fit through its dates at 390 × 844. At 1280 × 800 three destinations and dates should fit side by side.

The chart is the front of the postcard. Frame stops in a 9:4 panorama using the actual route, or draw a graticule while the map loads. Use the map’s boundary ink for major roads and water label ink for waterways. Give pins a paper halo. Put timing on the chart, then the name, destinations, dates and sharing information on the page. Allow the name and destination to take separate lines.

## Starting a trip

Treat the form as the address side of the postcard. Keep destination, dates, name, draft choice and submit in one reading order. The phone globe sits beside the question and becomes a map when the traveler chooses a city. On desktop the map fills the right page with room to zoom and pan. A single row of four duration choices at 390 px keeps the optional name and draft switch above the fold. Allow a second row at smaller widths. Reserve the dark fill for the active duration and primary action.

At thumbnail size, omit ocean and country labels on the globe. Center the first destination’s name above its pin. For a route, use dots with space below for attribution and show the names once in the destination field.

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
