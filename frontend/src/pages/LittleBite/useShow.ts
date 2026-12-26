import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useLatestCallback } from '@/hooks/useLatestCallback'
import { onPainted, paintedAt, photoRoom, placeFor, SIDEWAYS, spotAt, TAP, whereabouts, WIDE, type Chapter } from './chapters'
import { CHAPTER_LINES, MENU, PHOTO, PHOTO_FOODS, SAMPLE_WEEKS, SECTION_IDS, WEEK_FOODS, type ChapterId, type SampleWeek, type Wearable } from './content'
import { FOODS, type FoodId } from './foods'
import { greeting, hourOf, nearestHour, openingHour } from './hours'
import type { Morsel } from './nib/coat'
import type { Age } from './nib/nib'
import type { Dish, Scan, Stage } from './nib/stage'
import type { PhotoStep } from './nib/photo'
import scanManifest from './scan.manifest.json'
import { lbAsset } from './assets'
import { PlaceKeeper, type Layout } from './turn'
import { forgetVisit, keepVisit, lastVisit } from './visit'

const CHAPTERS = Object.keys(SECTION_IDS) as ChapterId[]
const AGES: readonly Age[] = ['pip', 'cub', 'scamp', 'grown', 'elder']
const WEEK_LIST = WEEK_FOODS.flat()
/** How far through the week chapter the last food lands, so the finished coat gets a moment. */
const WEEK_DONE = 0.9
const PHOTO_ASPECT = 4 / 3

const dishOf = (id: FoodId): Dish => FOODS[id]
/* The page has a handful of foods to tell its story with, so each one covers more than a week's worth would. */
const morsel = (id: FoodId, key: string): Morsel => ({ id: key, coat: FOODS[id].coat, fur: FOODS[id].fur, kcal: Math.max(260, FOODS[id].kcal) })
const plantsIn = (ids: readonly FoodId[]) => new Set(ids.filter((id) => FOODS[id].plant)).size

const SCAN: Scan = {
  photo: lbAsset('scan/photo.webp'),
  found: scanManifest.map(({ id, food, box, crumbs }) => ({
    id, food, crumbs, box: box as [number, number, number, number], picture: lbAsset(`scan/${id}.webp`), relief: lbAsset(`scan/${id}-relief.webp`),
  })),
}
/** The breakfast's fur, by what the app found in the photo. */
const SCAN_FUR: Record<string, Pick<Morsel, 'coat' | 'fur'>> = {
  eggs: { coat: '#F7B733', fur: 'silk' }, toast: { coat: '#D2A06A', fur: 'fluff' }, mushrooms: { coat: '#8A6248', fur: 'plant' },
  tomato: { coat: '#D9553A', fur: 'plant' }, sausage: { coat: '#8E4A32', fur: 'silk' }, bacon: { coat: '#D2727C', fur: 'silk' },
  'hash-brown': { coat: '#DDAE5B', fur: 'fluff' },
}
const scanMorsel = (id: string): Morsel => ({ id: `photo-${id}`, ...SCAN_FUR[id], kcal: PHOTO_FOODS.find((f) => f.id === id)?.kcal ?? 100 })

/** Where the light stands in each chapter, given the visitor's own hour. */
const CHAPTER_HOUR: Partial<Record<ChapterId, number>> = { trends: 10.5, grow: 17.2, app: 18.7, privacy: 22.5 }

export type SceneState = 'waiting' | 'live' | 'still'

/**
 * Directs the creature through the page. It owns the live scene, follows the scroll, and tells the sections what to
 * show. Everything here also works with no scene at all: the words, choices and results are plain state.
 */
export function useShow(calm: boolean) {
  const root = useRef<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stage = useRef<Stage | null>(null)
  const [visitorHour] = useState(() => openingHour(hourOf(new Date())))
  const lit = useRef(visitorHour)
  const before = useRef(0)
  const [scene, setScene] = useState<SceneState>('waiting')
  const [chapter, setChapter] = useState<ChapterId>('hero')
  const [line, setLine] = useState(() => greeting(visitorHour))
  const [visit] = useState(lastVisit)
  const [fed, setFed] = useState<readonly FoodId[]>(visit?.fed ?? [])
  const [photo, setPhoto] = useState<PhotoStep | null>(visit?.tasted.length ? 'done' : null)
  /** Whether the visitor has asked for the breakfast to be eaten. It holds through loading, the show and a change of motion. */
  const [asked, setAsked] = useState(false)
  const scanning = useRef<Stage | null>(null)
  const finished = useRef(-Infinity)
  const [tasted, setTasted] = useState<readonly string[]>(visit?.tasted ?? [])
  const [eaten, setEaten] = useState(0)
  const [week, setWeek] = useState<SampleWeek>(SAMPLE_WEEKS[0])
  const [age, setAge] = useState(visit?.age ?? 3)
  const [wearable, setWearable] = useState<Wearable>(visit?.wearable ?? 'scarf')
  const [sound, setSound] = useState(false)

  /** What the visitor has fed it so far, breakfast from the photo included. */
  const own = (foods: readonly FoodId[] = fed, scanned: readonly string[] = tasted) => ({
    food: [...foods.map((id, i) => morsel(id, `fed-${i}`)), ...scanned.map(scanMorsel)],
    plants: plantsIn(foods) + (scanned.length ? 2 : 0),
  })
  const wearOwn = (growing: boolean) => {
    const { food, plants } = own()
    stage.current?.wear(food, plants, growing)
  }

  /* ── Layout ──────────────────────────────────────────────── */

  const measure = useCallback((): Layout | null => {
    const el = root.current
    if (!el) return null
    const chapters: Chapter[] = []
    for (const id of CHAPTERS) {
      const section = el.querySelector<HTMLElement>(`[data-chapter="${id}"]`)
      const panel = section?.querySelector<HTMLElement>('[data-panel]')
      if (!section || !panel?.parentElement) continue
      const at = section.getBoundingClientRect()
      const box = panel.getBoundingClientRect()
      const held = panel.parentElement.getBoundingClientRect()
      chapters.push({
        id, top: at.top + window.scrollY, height: at.height, panel: { left: box.left, top: box.top - held.top, width: box.width, height: box.height },
      })
    }
    const c = canvas.current
    const probe = el.querySelector<HTMLElement>('[data-screen]')
    const sideways = window.matchMedia(SIDEWAYS).matches
    return { chapters, screen: { width: el.clientWidth, sideways, wide: sideways || window.matchMedia(`(min-width: ${WIDE}px)`).matches, height: probe?.offsetHeight ?? window.innerHeight, canvas: c?.offsetHeight ?? window.innerHeight } }
  }, [])

  const layout = useRef<Layout>(null)
  const place = useRef<PlaceKeeper>(null)

  const layTable = useLatestCallback(() => {
    const el = root.current
    const section = el?.querySelector<HTMLElement>('[data-chapter="hero"]')
    if (!section) return
    const top = section.getBoundingClientRect().top
    const dishes = MENU.flatMap(({ id }) => {
      const box = section.querySelector(`[data-food="${id}"]`)?.getBoundingClientRect()
      return box ? [{ dish: dishOf(id), x: box.left + box.width / 2, y: box.top - top + box.height / 2, wide: box.width }] : []
    })
    void stage.current?.lay(dishes)
  })

  const arrange = useLatestCallback((at?: 'once') => {
    const was = layout.current
    const l = (layout.current = measure())
    const s = stage.current
    if (!l) return
    place.current?.laid(was, l)
    const places = l.chapters.map((c) => placeFor(c, l.screen))
    if (places[0]) {
      for (const [name, v] of Object.entries(places[0])) root.current?.style.setProperty(`--nib-${name.toLowerCase()}`, `${Math.round(v)}px`)
    }
    if (!s) return
    s.fit(l.screen.width, l.screen.canvas, places)
    const i = l.chapters.findIndex((c) => c.id === chapter)
    if (places[i]) s.stand(places[i], at)
    const p = l.chapters.findIndex((c) => c.id === 'photo')
    if (places[p]) {
      const room = photoRoom(l.chapters[p], places[p], l.screen, PHOTO_ASPECT)
      s.setRoom(room.x, room.y, room.width, room.half, places[p])
    }
    if (chapter === 'hero') layTable()
  })

  /* ── What each chapter asks of the scene ─────────────────── */

  const lightTo = useLatestCallback((hour: number, at?: 'once') => {
    lit.current = nearestHour(lit.current, hour)
    stage.current?.light(lit.current, at)
  })
  const wearWeek = useLatestCallback((growing: boolean) => {
    const ids = WEEK_LIST.slice(0, eaten)
    stage.current?.wear(ids.map((id, i) => morsel(id, `week-${i}`)), plantsIn(ids), growing)
  })
  const wearSample = useLatestCallback(() => {
    const s = stage.current
    s?.wear(week.foods.map((id, i) => morsel(id, `${week.id}-${i}`)), plantsIn(week.foods), true)
    if (week.id === 'treats') s?.feel({ health: 0.34, mood: 'sad', fullness: 1.3 })
    else if (week.id === 'protein') s?.feel({ mood: 'thriving', strength: 1 })
    else s?.feel({ mood: 'thriving' })
  })

  /** All of the breakfast at once, for when there is no show to eat it in. */
  const finish = () => {
    const all = PHOTO_FOODS.map((f) => f.id)
    const { food, plants } = own(fed, all)
    finished.current = performance.now()
    setPhoto('done')
    setAsked(false)
    setTasted(all)
    stage.current?.wear(food, plants)
  }
  const onScanned = useLatestCallback((how: 'playing' | 'failed') => {
    if (how === 'failed') {
      setPhoto('ready')
      if (asked) finish()
    } else if (asked || photo === 'feed') {
      stage.current?.feedScan()
    }
  })
  const play = async () => {
    const s = stage.current
    if (!s) return
    scanning.current = s
    const how = await s.scan(SCAN)
    if (how === 'dropped' || stage.current !== s) return
    scanning.current = null
    onScanned(how)
  }

  /** Sets the scene for the chapter the page has come to. */
  const enter = useLatestCallback((at?: 'once') => {
    const s = stage.current
    const l = layout.current
    if (!s || !l) return
    const here = l.chapters.find((c) => c.id === chapter)
    if (here) s.stand(placeFor(here, l.screen), at)
    s.setTable(chapter === 'hero')
    if (chapter !== 'week') lightTo(CHAPTER_HOUR[chapter] ?? visitorHour, at)
    s.grow(chapter === 'grow' ? age : 3)
    /* What it is given to wear, it keeps on for the rest of the page. */
    const given = l.chapters.findIndex((c) => c.id === 'grow')
    s.dress(here && l.chapters.indexOf(here) >= given ? wearable : 'none')
    if (chapter === 'trends') return wearSample()
    s.feel({ mood: chapter === 'privacy' ? 'sleep' : 'well' })
    if (chapter === 'week') return wearWeek(false)
    if (chapter === 'hero') {
      wearOwn(true)
      layTable()
    } else if (chapter === 'photo') {
      wearOwn(true)
      if (photo === null || (at && photo !== 'done')) void play()
    } else {
      const ids = WEEK_LIST
      s.wear(ids.map((id, i) => morsel(id, `week-${i}`)), plantsIn(ids), true)
      if (chapter === 'closing') s.act('wave', 2.4)
    }
  })

  const opening = useLatestCallback((s: Stage) => {
    s.show(true)
    s.feel({})
    wearOwn(false)
    arrange('once')
    enter('once')
    s.settle()
  })

  /* ── The scene ───────────────────────────────────────────── */

  const onEaten = useLatestCallback((ids: readonly string[]) => {
    const id = ids[ids.length - 1]
    const s = stage.current
    if (!s) return
    if (chapter === 'week') return wearWeek(true)
    if (PHOTO_FOODS.some((f) => f.id === id)) {
      const next = [...new Set([...tasted, ...ids])]
      setTasted(next)
      const { food, plants } = own(fed, next)
      s.wear(food, plants)
      return
    }
    const next = [...fed, id as FoodId].slice(-18)
    setFed(next)
    const { food, plants } = own(next)
    s.wear(food, plants)
    s.act('gulp', 1.6)
    setLine(MENU.find((m) => m.id === id)?.line ?? 'That’s going straight to my fur.')
  })
  const onPhoto = useLatestCallback((step: PhotoStep) => {
    setPhoto(step)
    setLine(PHOTO.lines[step])
    if (step !== 'done') return
    finished.current = performance.now()
    setAsked(false)
  })
  const onSay = useLatestCallback((words: string) => setLine(words))
  const onLost = useLatestCallback(() => {
    stage.current = null
    setScene('still')
  })

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    let cancelled = false
    const begin = async () => {
      try {
        const { Stage } = await import('./nib/stage')
        if (cancelled) return
        const s = await Stage.create(
          c,
          { say: (words) => onSay(words), eaten: (ids) => onEaten(ids), photo: (step) => onPhoto(step), lost: () => onLost() },
          { calm, hour: visitorHour, light: window.matchMedia('(pointer: coarse)').matches },
        )
        if (!s) return setScene('still')
        if (cancelled) return s.destroy()
        stage.current = s
        opening(s)
        setScene('live')
      } catch {
        if (!cancelled) setScene('still')
      }
    }
    // The words and the painted still go first; the scene starts once the browser has nothing better to do.
    const canIdle = typeof window.requestIdleCallback === 'function'
    const idle = canIdle ? window.requestIdleCallback(() => void begin(), { timeout: 1200 }) : window.setTimeout(() => void begin(), 200)
    return () => {
      cancelled = true
      if (canIdle) window.cancelIdleCallback(idle)
      else clearTimeout(idle)
      stage.current?.destroy()
      stage.current = null
      scanning.current = null
      setScene('waiting')
    }
  }, [calm, visitorHour, onEaten, onLost, onPhoto, onSay, opening])

  useEffect(() => {
    const el = root.current
    if (!el) return
    const watch = new ResizeObserver(() => arrange())
    watch.observe(el)
    for (const panel of el.querySelectorAll('[data-panel]')) watch.observe(panel)
    void document.fonts?.ready.then(() => arrange())
    return () => watch.disconnect()
  }, [arrange])

  /* ── Coming back ─────────────────────────────────────────── */

  useLayoutEffect(() => {
    if (visit) window.scrollTo({ top: visit.y, behavior: 'instant' })
  }, [visit])
  const keep = useLatestCallback(() => keepVisit({ y: window.scrollY, fed, tasted, age, wearable }))
  useEffect(() => {
    forgetVisit()
    window.addEventListener('pagehide', keep)
    return () => window.removeEventListener('pagehide', keep)
  }, [keep])

  /* ── Following the scroll ────────────────────────────────── */

  const leave = useLatestCallback((from: ChapterId) => {
    if (from !== 'photo' || photo === 'done') return
    scanning.current = null
    stage.current?.endScan()
    if (photo === null && !asked) return
    // Scrolling on only skips the show: the meal is eaten either way.
    setAsked(false)
    setPhoto('done')
    setTasted(PHOTO_FOODS.map((f) => f.id))
  })
  const follow = useLatestCallback(() => {
    const l = (layout.current ??= measure())
    if (!l) return
    const at = whereabouts(l.chapters, window.scrollY, l.screen.height)
    if (!at) return
    place.current?.seen(spotAt(l.chapters, window.scrollY, l.screen.height))
    const opening = l.chapters[0]
    /* The foods stay in the grass as the page moves on, so their names bow out rather than drift over its face. */
    const gone = window.scrollY - (opening.height - l.screen.height)
    root.current?.style.setProperty('--lb-names', String(Math.min(1, Math.max(0, 1 - gone / (l.screen.height * 0.12)))))
    if (at.id !== chapter) {
      leave(chapter)
      setChapter(at.id)
      const words = CHAPTER_LINES[at.id]
      if (words) setLine(words)
    }
    const count = at.id === 'week' ? Math.round(Math.min(1, at.progress / WEEK_DONE) * WEEK_LIST.length) : at.index > CHAPTERS.indexOf('week') ? WEEK_LIST.length : 0
    if (count !== eaten) setEaten(count)
    if (at.id === 'week') {
      const day = Math.min(6.999, Math.min(1, at.progress / WEEK_DONE) * 7)
      stage.current?.light(nearestHour(lit.current, (lit.current = 7.6 + (day % 1) * 10)))
    }
  })
  useEffect(() => {
    let frame = 0
    const keeper = (place.current = new PlaceKeeper())
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        follow()
      })
    }
    const onScroll = () => {
      // Turning the phone can move the page before anything has said that its layout changed.
      if (layout.current && root.current?.clientWidth !== layout.current.screen.width) arrange()
      keeper.scrolled()
      soon()
    }
    const onTake = () => keeper.yield()
    soon()
    window.addEventListener('scroll', onScroll, { passive: true })
    const takes = ['touchmove', 'wheel', 'keydown', 'pointerdown'] as const
    for (const name of takes) window.addEventListener(name, onTake, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      for (const name of takes) window.removeEventListener(name, onTake)
      cancelAnimationFrame(frame)
      keeper.yield()
      place.current = null
    }
  }, [follow, arrange])

  useEffect(() => {
    enter()
  }, [chapter, enter])

  const onCount = useLatestCallback(() => {
    const s = stage.current
    const from = before.current
    before.current = eaten
    if (!s || chapter !== 'week') return
    if (calm || eaten < from || eaten - from > 2) return wearWeek(eaten > from)
    for (let i = from; i < eaten; i++) {
      const box = root.current?.querySelector(`[data-week="${i}"]`)?.getBoundingClientRect()
      if (box) void s.toss(dishOf(WEEK_LIST[i]), box.left + box.width / 2, box.top + box.height / 2, box.width)
    }
    if (!s.flying && eaten === from) wearWeek(true)
  })
  useEffect(() => onCount(), [eaten, onCount])

  const onWeek = useLatestCallback(() => {
    if (chapter === 'trends') wearSample()
  })
  useEffect(() => onWeek(), [week, onWeek])
  useEffect(() => {
    if (chapter === 'grow') stage.current?.grow(age)
  }, [age, chapter])
  useEffect(() => {
    if (chapter === 'grow') stage.current?.dress(wearable)
  }, [wearable, chapter])

  /* ── What the sections can ask for ───────────────────────── */

  /** When a press on a food was last answered. The browser ends one with a click, which must not feed it as well. */
  const answered = useRef(-Infinity)
  const pick = (id: FoodId, event: MouseEvent) => {
    if (event.detail && event.timeStamp - answered.current < 400) return
    feed(id)
  }
  const feed = (id: FoodId) => {
    if (stage.current?.serve(id)) return
    if (stage.current) return onEaten([id])
    setFed([...fed, id].slice(-18))
    setLine(MENU.find((m) => m.id === id)?.line ?? '')
  }
  /** Follows a food from the grass to wherever it is let go. Before the scene is up, only where it lands counts. */
  const carry = (food: FoodId, event: PointerEvent<HTMLElement>) => {
    if (event.button) return
    const id = event.pointerId
    const held: HTMLElement = event.currentTarget
    held.setPointerCapture(id)
    const [x0, y0] = [event.clientX, event.clientY]
    const place = (e: { clientX: number; clientY: number }) => {
      const box = canvas.current?.getBoundingClientRect()
      return [e.clientX - (box?.left ?? 0), e.clientY - (box?.top ?? 0)] as const
    }
    let holder: Stage | null = null
    const take = (e: { clientX: number; clientY: number }) => {
      if (holder === stage.current) return
      holder = stage.current?.grab(id, food, ...place(e)) ? stage.current : null
    }
    take(event)
    let moved = false
    let strayed = false
    const away = (e: { clientX: number; clientY: number }) => Math.hypot(e.clientX - x0, e.clientY - y0)
    const done = new AbortController()
    const on = (name: 'pointermove' | 'pointerup' | 'pointercancel', run: (e: globalThis.PointerEvent) => void) =>
      held.addEventListener(name, (e) => {
        if (e.pointerId === id) run(e)
      }, { signal: done.signal })
    on('pointermove', (e) => {
      moved ||= away(e) > 8
      strayed ||= away(e) >= TAP.px
      take(e)
      holder?.move(id, ...place(e), false)
    })
    on('pointerup', (e) => {
      done.abort()
      if (holder && holder === stage.current) {
        if (holder.up(id, false) || moved) answered.current = e.timeStamp
        return
      }
      if (!moved) return
      answered.current = e.timeStamp
      if (strayed && away(e) < TAP.px) return
      const box = canvas.current?.getBoundingClientRect()
      const l = layout.current
      const hero = l?.chapters.find((c) => c.id === 'hero')
      if (!box || !l || !hero) return
      if (onPainted(paintedAt({ width: box.width, height: box.height, wide: l.screen.wide, sideways: l.screen.sideways }, placeFor(hero, l.screen)), ...place(e))) feed(food)
    })
    on('pointercancel', () => {
      done.abort()
      holder?.up(id, true)
    })
  }
  const pet = () => {
    if (stage.current) stage.current.pet()
    else setLine('Right there. Yes.')
  }
  const feedPhoto = () => {
    if (asked || photo === 'feed') return
    setAsked(true)
    if (stage.current?.feedScan() || (stage.current && scanning.current === stage.current)) return
    finish()
  }
  const replayPhoto = () => {
    /* The button that feeds becomes this one, so the second half of a double click would undo the meal. */
    if (performance.now() - finished.current < 700) return
    setAsked(false)
    setTasted([])
    const { food, plants } = own(fed, [])
    stage.current?.wear(food, plants, false)
    void play()
  }
  const turnSound = () => {
    setSound(!sound)
    void import('./nib/voice').then(({ voice }) => voice.turn(!sound))
  }

  const show = {
    calm, scene, chapter, visitorHour, line, fed, pick, carry, pet, photo, asked, tasted, feedPhoto, replayPhoto, eaten, week, setWeek, age, setAge, ages: AGES,
    wearable, setWearable, sound, turnSound,
  }
  return { show, root, canvas, stage }
}
export type Show = ReturnType<typeof useShow>['show']
