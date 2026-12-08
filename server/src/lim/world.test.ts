import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIONS, ITEM_IDS, PLACE_IDS, SHAPES, TRAITS, WORLD_MARK, worldPrompt } from "./world";

describe("worldPrompt", () => {
  const prompt = worldPrompt({ items: ["apple", 'a "quoted" thing'], place: "beach", weather: "rain" });

  test("tells the model how to answer an order, and when not to", () => {
    expect(prompt).toContain(`${WORLD_MARK} {"ops":[...],"reply":"..."}`);
    expect(prompt).toContain("When unsure, answer normally.");
    expect(prompt).toContain("give him a break");
    for (const id of [...ITEM_IDS, ...PLACE_IDS, ...SHAPES, ...TRAITS, ...ACTIONS]) expect(prompt).toContain(id);
  });

  test("carries the world as data", () => {
    expect(prompt.endsWith('In the world right now: {"items":["apple","a \\"quoted\\" thing"],"place":"beach","weather":"rain"}')).toBe(true);
    // Everything before the state is identical whatever the world holds.
    const other = worldPrompt({ items: [], place: "studio" });
    const stable = (p: string) => p.slice(0, p.indexOf("In the world right now"));
    expect(stable(other)).toBe(stable(prompt));
  });

  test("a page without the 3D scene gets a short note instead of the order format", () => {
    const note = worldPrompt({ items: [], place: "studio", unavailable: true });
    // It forbids the marker; it must not teach the order format.
    expect(note).not.toContain('"ops"');
    expect(note).toContain(`Never write a line starting with "${WORLD_MARK}"`);
    expect(note).toContain("isn't up right now");
    expect(note.length).toBeLessThan(900);
  });

  test("every example answer is valid JSON behind the marker", () => {
    const lines = prompt.split("\n").filter((line) => line.startsWith(`${WORLD_MARK} {"ops":[{`));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines) {
      const parsed = JSON.parse(line.slice(WORLD_MARK.length));
      expect(Array.isArray(parsed.ops)).toBe(true);
      expect(typeof parsed.reply).toBe("string");
    }
  });
});

describe("catalog parity with the frontend", () => {
  const spec = readFileSync(join(import.meta.dir, "../../../frontend/src/chat/world/spec.ts"), "utf8");
  const list = (name: string) => {
    const m = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`, "s").exec(spec);
    return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
  };
  const keys = (block: string) => {
    const start = spec.indexOf(`export const ${block}:`);
    const body = spec.slice(start, spec.indexOf("\n}\n", start));
    return [...body.matchAll(/^  (?:'([^']+)'|([a-z]+)): \{/gm)].map((x) => x[1] ?? x[2]);
  };

  test("enums match", () => {
    expect(list("SHAPES"), "Mirror SHAPES from frontend/src/chat/world/spec.ts in server/src/lim/world.ts").toEqual([...SHAPES]);
    expect(list("TRAITS"), "Mirror TRAITS from frontend/src/chat/world/spec.ts in server/src/lim/world.ts").toEqual([...TRAITS]);
    expect(list("ACTIONS"), "Mirror ACTIONS from frontend/src/chat/world/spec.ts in server/src/lim/world.ts").toEqual([...ACTIONS]);
  });

  test("catalog ids match", () => {
    expect(keys("ITEMS"), "Mirror every catalog id from frontend/src/chat/world/spec.ts in server/src/lim/world.ts").toEqual([...ITEM_IDS]);
    expect(keys("PLACES"), "Mirror every catalog id from frontend/src/chat/world/spec.ts in server/src/lim/world.ts").toEqual([...PLACE_IDS]);
  });

  test("the marker matches", () => {
    expect(spec).toContain(`export const WORLD_MARK = '${WORLD_MARK}'`);
  });
});
