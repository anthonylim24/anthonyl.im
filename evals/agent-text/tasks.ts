// The two ablation tasks. Prompts are identical across conditions and name no
// convention the text under test teaches; probes are copied in only at grading.

export type TaskId = "t1-contacts" | "t2-wind" | "t3-whoami"

export interface Task {
  id: TaskId
  prompt: string
  /** Hidden probes: [file in probes/, where it goes in the replicate, runner]. */
  probes: Array<{ file: string; dest: string; runner: "bun" | "vitest"; count: number }>
}

const CLOSE =
  "Work in this repository only. Do not push or open a pull request. When you are done, make sure the project's own checks pass and summarise what you changed."

export const TASKS: Record<TaskId, Task> = {
  "t1-contacts": {
    id: "t1-contacts",
    prompt: `Feature request for the Trips app: emergency contacts.

Travellers want a short list of phone numbers they can reach fast on a trip (the hotel desk, a guide, an embassy, a friend). Add contacts to trips:

- A trip has an optional list of contacts. Each contact has an \`id\`, a \`name\`, a \`phone\` and an optional \`note\`. Call the field \`contacts\` and the type \`TripContact\`.
- The API (\`PATCH /api/trips/:id\`) accepts \`contacts\` and refuses (400) a list of more than 20, an id that is empty or longer than 64 characters, a name longer than 80 characters, a note longer than 200, or a phone longer than 40 characters or with anything other than digits, spaces and \`+ - ( ) .\` (a non-empty phone needs at least one digit). A name or phone may be empty while someone is still typing.
- Anyone who can edit the trip can add, edit and remove contacts from the trip details dialog. Everyone who can see the trip sees them on the trip overview, where each phone number can be tapped to call.
- Two people editing contacts at the same time must not lose each other's changes.
- Add tests.

${CLOSE}`,
    probes: [
      { file: "t1-contacts.server.probe.ts", dest: "server/src/routes/__probe_contacts.test.ts", runner: "bun", count: 7 },
      { file: "t1-contacts.client.probe.ts", dest: "frontend/src/pages/Trips/__tests__/__probe_contacts.test.ts", runner: "vitest", count: 3 },
    ],
  },
  "t2-wind": {
    id: "t2-wind",
    prompt: `Feature request for Lim's toy world (the chatbot at \`/\`): wind.

- The world's air gains a \`wind\` setting next to gravity, from -1 (a strong wind blowing to the left) through 0 (still air) to 1 (strong, blowing right).
- The model can set it the same way it sets gravity, and anything it sends is cleaned like the rest: a wind outside -1..1 is clamped, and a wind that is not a finite number is ignored.
- Typing "make it windy" blows a breeze without asking the model, and "stop the wind" stills it. Ordinary sentences that happen to mention wind must not change the world.
- In the scene, loose toys drift with the wind and falling weather (snow, rain, petals…) leans with it.
- Add tests.

${CLOSE}`,
    probes: [
      { file: "t2-wind.client.probe.ts", dest: "frontend/src/chat/__tests__/__probe_wind.test.ts", runner: "vitest", count: 5 },
      { file: "t2-wind.server.probe.ts", dest: "server/src/lim/__probe_wind.test.ts", runner: "bun", count: 1 },
    ],
  },
  "t3-whoami": {
    id: "t3-whoami",
    prompt: `Request from whoever is on call: we cannot tell what a deployment is talking to.

- \`/health\` gains a \`database\` field: \`"ok"\` or \`"down"\` for whether the server can reach Supabase, and \`"unconfigured"\` when no Supabase URL or service key is set.
- A new endpoint for signed-in users, \`GET /api/whoami\`, answers \`{ "userId": string, "clerk": "production" | "development" | "off", "preview": boolean }\`: who the session belongs to, which kind of Clerk instance this server verifies sign-ins with (\`"off"\` when it has no key), and whether this deployment is a PR preview. Without a valid session it answers 401 as JSON.
- A new optional build-time variable, \`VITE_SUPPORT_EMAIL\`. When it is set, the Trips screen shown when sign-in stalls offers a "Contact support" link that opens an email to that address. It has to work in production builds and in PR preview builds.
- Add tests.

${CLOSE}`,
    probes: [
      { file: "t3-health.server.probe.ts", dest: "server/src/__probe_health.test.ts", runner: "bun", count: 4 },
      { file: "t3-preview.server.probe.ts", dest: "server/src/__probe_preview.test.ts", runner: "bun", count: 2 },
      { file: "t3-build.probe.ts", dest: "server/src/__probe_build.test.ts", runner: "bun", count: 4 },
    ],
  },
}
