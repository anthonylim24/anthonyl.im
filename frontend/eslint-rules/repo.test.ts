// Each repo lint rule fires on the mistake it exists for and stays quiet on the
// accepted pattern. These rules replace prose; this file is their proof.
import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'
import repo from './repo.js'

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
    ecmaVersion: 2022,
    sourceType: 'module',
  },
})

const run = (name: keyof typeof repo.rules, valid: string[], invalid: string[]) =>
  tester.run(name, repo.rules[name] as never, {
    valid,
    invalid: invalid.map((code) => ({ code, errors: 1 })),
  })

run(
  'no-raw-fetch',
  ['fetchApi("/api/trips")', 'const fetch = (u: string) => u; fetch("x")', 'client.fetch("/api")'],
  ['fetch("/api/trips")', 'window.fetch("https://example.com")', 'globalThis.fetch("/api")', 'await fetch(url, { method: "POST" })'],
)

run(
  'effect-run-via-runtime',
  ['runPromise(effect)', 'Effect.fn("Trips.get")(function* () {})'],
  ['Effect.runPromise(effect)', 'Effect.runSync(effect)', 'Effect.runFork(effect)', 'Effect.runPromiseExit(effect)'],
)

run(
  'effect-no-throw-in-gen',
  [
    'Effect.fn("A.b")(function* () { return yield* Effect.fail(new E()) })',
    'Effect.gen(function* () { yield* readSse(body, { onData: () => { throw new E() } }) })',
    'function* plain() { throw new Error("x") }',
  ],
  [
    'Effect.fn("A.b")(function* () { throw new Error("x") })',
    'Effect.gen(function* () { try { yield* f() } catch { return null } })',
  ],
)

run(
  'storage-keys-from-constants',
  ['localStorage.getItem(STORAGE_KEYS.settings)', 'window.sessionStorage.setItem(KEY, "1")', 'map.getItem("x")'],
  ['localStorage.getItem("breathwork-settings")', 'window.localStorage.setItem(`trip-${id}`, "1")', 'sessionStorage.removeItem("k")'],
)

run(
  'trips-glass-lazy',
  ['import { useLook } from "./glass/look"', 'import { LookToggle } from "../glass/LookToggle"', 'import "./glass/glass.css"', 'import type { Look } from "../glass/GlassLayer"', 'const G = lazyRetry(() => import("./glass/GlassLayer"))'],
  ['import { GlassLayer } from "./glass/GlassLayer"', 'import { refract } from "../glass/refraction"'],
)

run(
  'no-effect-layers',
  ['import { Effect, Schema } from "effect"'],
  ['import { Layer } from "effect"', 'import { Context } from "effect"', 'import { FetchHttpClient } from "@effect/platform"', 'class Api extends Effect.Service<Api>()("Api", {}) {}'],
)

run(
  'schema-decode-only-for-errors',
  ['Schema.TaggedError', 'Schema.Struct({})'],
  ['Schema.decodeUnknownSync(TripSchema)(json)', 'Schema.decodeUnknownEither(X)(raw)', 'Schema.validateSync(X)(y)'],
)

run(
  'lazy-via-lazy-retry',
  ['import { lazyRetry } from "@/lib/lazyRetry"', 'import { Suspense } from "react"'],
  ['import { lazy } from "react"', 'import React from "react"; React.lazy(() => import("./x"))', 'import * as R from "react"; R.lazy(f)'],
)

run(
  'no-react-activity',
  ['import { useState } from "react"'],
  ['import { Activity } from "react"', 'import { unstable_Activity } from "react"', 'import React from "react"; React.Activity'],
)

run(
  'use-effect-event-only-in-cloud-sync',
  ['import { useLatestCallback } from "@/hooks/useLatestCallback"'],
  ['import { useEffectEvent } from "react"'],
)

run(
  'trips-portal-scope',
  [
    'createPortal(<div className="trips trips-portal"><p /></div>, document.body)',
    'createPortal(<div {...sx("trips", "trip-chat-portal", c.viewer)} />, document.body)',
    '<Select.Portal><div className="trips trips-portal"><Select.Content /></div></Select.Portal>',
  ],
  [
    'createPortal(<div className="sheet" />, document.body)',
    'createPortal(<div {...sx(c.viewer)} />, document.body)',
    'ReactDOM.createPortal(<aside />, document.body)',
    '<Dialog.Portal><Dialog.Content /></Dialog.Portal>',
  ],
)

run(
  'stylex-no-ampersand-selectors',
  ['stylex.create({ a: { color: { default: "red", ":hover": "blue" } } })'],
  ['stylex.create({ a: { color: { default: "red", ":is(.group:hover) &": "blue" } } })'],
)

run(
  'stylex-no-define-vars',
  ['import * as stylex from "@stylexjs/stylex"; stylex.create({})'],
  ['import * as stylex from "@stylexjs/stylex"; stylex.defineVars({ a: "1" })', 'import { createTheme } from "@stylexjs/stylex"'],
)

run(
  'ime-via-composing',
  ['if (e.key === "Enter" && !composing(e)) submit()', 'if (e.keyCode === 13) submit()', 'const ev = { isComposing: true }'],
  [
    'if (e.key === "Enter" && !e.nativeEvent.isComposing) submit()',
    'if (event.isComposing) return',
    'if (event.keyCode === 229) return',
    'if (229 == e.keyCode) return',
  ],
)

run(
  'trips-no-native-pickers',
  ['<Select value={v} options={o} />', '<input type="text" />', '<input type="time" />'],
  ['<select><option /></select>', '<input type="date" />', '<input type={"datetime-local"} />', '<input type="month" />'],
)

run(
  'trips-maplibre-only',
  ['import maplibregl from "maplibre-gl"', 'const m = import("./map/engine")'],
  ['import L from "leaflet"', 'import mapboxgl from "mapbox-gl"', 'import { Loader } from "@googlemaps/js-api-loader"', 'const g = import("@react-google-maps/api")'],
)

run(
  'trips-controls-styled',
  ['<a {...sx(a.btn)} href="tel:1">Call</a>', '<button className="trips-x">Go</button>', '<input type="hidden" name="x" />', '<input {...props} />', '<div>text</div>'],
  ['<a href="tel:+82">Call</a>', '<button onClick={f}>Remove</button>', '<input type="tel" value={v} />', '<textarea />'],
)
