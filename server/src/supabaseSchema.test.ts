// supabase/schema.sql builds a whole database on its own, so it has to carry
// every privilege lock-down the migrations apply. A SECURITY DEFINER function
// runs as its owner and skips row level security; PostgreSQL grants EXECUTE on
// it to public, and PostgREST serves it to the anon key at /rest/v1/rpc.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const SUPABASE = resolve(import.meta.dir, "../../supabase")
const SCHEMA = readFileSync(join(SUPABASE, "schema.sql"), "utf8")
const LEAST_PRIVILEGE = readFileSync(join(SUPABASE, "migrations/20261211_least_privilege_grants.sql"), "utf8")

/** Strip SQL comments and dollar-quoted bodies, so only statements remain. */
function statements(sql: string): string {
  return sql.replace(/--[^\n]*/g, "").replace(/\$\$[\s\S]*?\$\$/g, "$$$$")
}

/** "p_user_id text, p_days smallint[] default '{}'" -> "text,smallint[]" */
function argTypes(args: string): string {
  return args
    .split(",")
    .map((a) => a.trim().replace(/\s+default\s+.*$/i, "").replace(/\s*=.*$/, ""))
    .filter(Boolean)
    .map((a) => {
      const parts = a.split(/\s+/)
      return (parts.length > 1 ? parts.slice(1).join(" ") : parts[0]).toLowerCase()
    })
    .map((t) => (t === "integer" ? "int" : t))
    .join(",")
}

function normalizeSignature(sig: string): string {
  return sig.replace(/\s+/g, "").toLowerCase().replace(/\binteger\b/g, "int")
}

type Definer = { signature: string; searchPathPinned: boolean; at: number }

export function securityDefiners(sql: string): Definer[] {
  const text = statements(sql)
  const found: Definer[] = []
  const re = /create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(([^)]*)\)([\s\S]*?)\bas\s+\$\$/gi
  for (const m of text.matchAll(re)) {
    const header = m[3]
    if (!/\bsecurity\s+definer\b/i.test(header)) continue
    found.push({
      signature: `public.${m[1].toLowerCase()}(${argTypes(m[2])})`,
      searchPathPinned: /\bset\s+search_path\b/i.test(header),
      at: m.index ?? 0,
    })
  }
  return found
}

export function lockDownGaps(sql: string): string[] {
  const text = statements(sql)
  const gaps: string[] = []
  const after = (re: RegExp, from: number) =>
    [...text.matchAll(re)].filter((m) => (m.index ?? 0) > from).map((m) => m)
  for (const fn of securityDefiners(sql)) {
    const revokes = after(/revoke\s+execute\s+on\s+function\s+(public\.\w+\s*\([^)]*\))\s+from\s+([^;]+);/gi, fn.at)
      .filter((m) => normalizeSignature(m[1]) === fn.signature)
      .map((m) => m[2].toLowerCase())
    for (const role of ["public", "anon", "authenticated"]) {
      if (!revokes.some((roles) => roles.split(",").map((r) => r.trim()).includes(role))) {
        gaps.push(`${fn.signature}: no "revoke execute ... from ${role}" after its definition`)
      }
    }
    const regrants = after(/grant\s+execute\s+on\s+function\s+(public\.\w+\s*\([^)]*\))\s+to\s+([^;]+);/gi, fn.at)
      .filter((m) => normalizeSignature(m[1]) === fn.signature)
      .filter((m) => /\b(public|anon|authenticated)\b/i.test(m[2]))
    if (regrants.length > 0) gaps.push(`${fn.signature}: granted back to an API role other than service_role`)
    const pinned =
      fn.searchPathPinned ||
      after(/alter\s+function\s+(public\.\w+\s*\([^)]*\))\s+set\s+search_path\b/gi, fn.at).some(
        (m) => normalizeSignature(m[1]) === fn.signature,
      )
    if (!pinned) gaps.push(`${fn.signature}: search_path is not pinned`)
  }
  return gaps
}

describe("supabase/schema.sql", () => {
  test("mirrors the least-privilege migration in the full schema", () => {
    expect(SCHEMA).toContain(LEAST_PRIVILEGE.trim())
  })

  test("removes public-schema API privileges except for authenticated BreathFlow operations", () => {
    const sql = statements(SCHEMA)
    for (const kind of ["tables", "sequences", "functions"]) {
      const roles = kind === "functions" ? "public, anon, authenticated" : "anon, authenticated"
      expect(sql).toContain(`alter default privileges for role postgres in schema public revoke all on ${kind} from ${roles};`)
    }
    expect(sql).toContain("alter default privileges for role postgres revoke execute on functions from public;")
    expect(sql).toContain("revoke all on all tables in schema public from anon, authenticated;")
    expect(sql).toContain("revoke all on all sequences in schema public from anon, authenticated;")
    const clientGrants = [...sql.matchAll(/\bgrant\s+[^;]*?\bto\s+[^;]*?\b(?:anon|authenticated|public)\b[^;]*;/gi)]
      .map(([grant]) => grant.replace(/\s+/g, " "))
    expect(clientGrants).toEqual([
      "grant select, insert, update on table public.profiles, public.user_state to authenticated;",
      "grant select, insert, update, delete on table public.sessions to authenticated;",
    ])
  })

  test("indexes BreathFlow's session ordering and removes the unused Instagram owner index", () => {
    const sql = statements(SCHEMA)
    expect(sql).toContain("create index if not exists sessions_user_date_id_idx on public.sessions (user_id, date desc, id);")
    expect(sql).toContain("drop index if exists public.instagram_posts_owner_idx;")
    expect(sql).not.toMatch(/create\s+index[^;]*\binstagram_posts_owner_idx\b/i)
  })

  test("documents that the Trips tables intentionally deny direct client access", () => {
    const sql = statements(SCHEMA)
    for (const table of ["trips", "trip_enhancement_runs"]) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`)
      expect(sql).toContain(`comment on table public.${table} is 'Service-role only; RLS denies client access by design.';`)
      expect(sql).not.toMatch(new RegExp(`create\\s+policy[^;]*\\bon\\s+public\\.${table}\\b`, "i"))
    }
  })

  test("finds the SECURITY DEFINER functions it checks", () => {
    const sigs = securityDefiners(SCHEMA).map((f) => f.signature)
    expect(sigs).toContain("public.ig_claim_job(text)")
    expect(sigs).toContain("public.ig_enqueue_job(text,text,text,boolean)")
    expect(sigs).toContain("public.ig_set_place_days(text,bigint,smallint[])")
    expect(sigs).toContain("public.trip_review_claim(text,int,text)")
  })

  test("no SECURITY DEFINER function is left executable by anon or authenticated", () => {
    // Fix: add revoke/grant (and alter ... set search_path) lines for the
    // function, as the "Lock down the Instagram queue functions" block does.
    expect(lockDownGaps(SCHEMA)).toEqual([])
  })

  test("the check catches a function with no revoke", () => {
    const sql = `create or replace function public.ig_x(p_user_id text) returns void
language sql security definer as $$ select 1 $$;`
    expect(lockDownGaps(sql)).toEqual([
      'public.ig_x(text): no "revoke execute ... from public" after its definition',
      'public.ig_x(text): no "revoke execute ... from anon" after its definition',
      'public.ig_x(text): no "revoke execute ... from authenticated" after its definition',
      "public.ig_x(text): search_path is not pinned",
    ])
  })

  test("the check catches a grant back to anon", () => {
    const sql = `create or replace function public.ig_x(p_user_id text) returns void
language sql security definer set search_path = public as $$ select 1 $$;
revoke execute on function public.ig_x(text) from public, anon, authenticated;
grant execute on function public.ig_x(text) to anon;`
    expect(lockDownGaps(sql)).toEqual(["public.ig_x(text): granted back to an API role other than service_role"])
  })
})
