// The anthonyl.im service on Railway, as code (Railway Infrastructure as
// Code; railway.json is deprecated and new services cannot use it).
//
// Railway does not read this file on a deploy. It changes the service only
// when someone runs, from a checkout linked to the project (`railway link`):
//
//   railway config plan     # read-only: what would change
//   railway config apply    # the same plan, then asks before changing anything
//
// How the pieces fit, the variables to set by hand and the trial run:
// docs/railway.md.
import { defineRailway, github, preserve, project, service } from "railway/iac";

// This file owns only what it declares. Without a partial name, a resource in
// the Railway project that is missing here would be planned for deletion.
export const partial = "site";

// The switch for the side-by-side trial. While the droplet is still the live
// server, exactly one of the two may run the background jobs: the Instagram
// import worker and the sweep of the AI review queue both claim rows from the
// shared Supabase database. Off, this service still serves the site and the
// whole API, and a review still starts when a request asks for one. Turn it
// on (and apply) in the same step that turns the droplet's jobs off.
const BACKGROUND_JOBS = false;

// Variables whose values live only in Railway. `preserve()` keeps whatever is
// set there, so applying this file never writes or clears a secret; set them
// in the dashboard first (docs/railway.md has what each one is for).
const SET_IN_RAILWAY = [
  // Server runtime.
  "CLERK_SECRET_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "GOOGLE_MAPS_API_KEY",
  "APIFY_TOKEN",
  // Frontend build (the Dockerfile declares each as a build ARG).
  "VITE_CLERK_PUBLISHABLE_KEY",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  "VITE_POSTHOG_KEY",
  "VITE_POSTHOG_HOST",
  "VITE_GOOGLE_PLACES_API_KEY",
  "VITE_GOOGLE_MAP_TILES_API_KEY",
] as const;

export default defineRailway(() => {
  const jobs = BACKGROUND_JOBS ? "true" : "false";

  const site = service("anthonyl-im", {
    source: github("anthonylim24/anthonyl.im", { branch: "main" }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },

    // A deploy goes live only once /health answers 2xx; until then the
    // previous deployment keeps serving. /health answers from memory, so two
    // minutes is generous: a deploy that needs longer is broken.
    healthcheck: "/health",
    healthcheckTimeout: 120,

    deploy: {
      // What `Restart=always` did under systemd.
      restartPolicyType: "ALWAYS",
      // On SIGTERM the server stops listening, finishes its requests (8 s at
      // most) and drains the workers (server/src/shutdown.ts). 15 s lets that
      // finish before SIGKILL; the systemd unit allowed 10.
      drainingSeconds: 15,
    },

    env: {
      IG_WORKER_ENABLED: jobs,
      TRIPS_REVIEW_WORKER: jobs,
      ...Object.fromEntries(SET_IN_RAILWAY.map((name) => [name, preserve()])),
    },
  });

  return project("anthonyl.im", { resources: [site] });
});
