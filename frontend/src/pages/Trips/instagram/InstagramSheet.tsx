import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { ArrowRight, Check, ClipboardPaste, ExternalLink, Eye, EyeOff, Film, Link2, Play, Plus, RotateCw, Search, Trash2, X } from "lucide-react"
import { sx } from "@/styles/merge"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { useReducedMotion } from "@/hooks/useReducedMotion"
import { errorMessage } from "../../../effect/errors"
import { a } from "../atlas.stylex"
import { create } from "../index.stylex"
import { useLook } from "../orbit/look"
import { DialogFrame, Spinner } from "../components/kit"
import { Select } from "../components/Select"
import { useClosing } from "../components/presenceHooks"
import { AtlasMap } from "../map/AtlasMap"
import { corePoints, isLocated, type AtlasPin, type LngLat } from "../map/geo"
import { plural, resolveAccent } from "../meta"
import { ItemIcon } from "../ItemIcon"
import type { ItineraryItem, Trip } from "../types"
import { bestDayFor, coverOf, dayWithPlace, extractInstagramUrls, isLive, jobProgress, needsVenueReview, placeCategory, placesElsewhere, placeWhere, postLabel, postLink, stopFromPlace, tripGround } from "./instagram"
import { IgGlyph } from "./IgGlyph"
import { ig as s } from "./instagram.stylex"
import { listSaved, removeSaved, type GetToken, type IgJob, type IgMedia, type IgPlace, type SavedPlace } from "./instagramApi"
import { pv } from "../ideas/preview.stylex"
import { useInstagramImport } from "./useInstagramImport"
import { useMedia } from "../useMedia"

// "From Instagram": paste a post or Reel, watch it being read, and drop the
// places it names onto a day. Everything found is kept under Saved, so a
// place from last month's Reel is one tap away on any trip.

const WIDE_QUERY = "(min-width: 900px)"
const PIPELINE = ["fetching", "bundling", "extracting", "geocoding"]

export interface InstagramSheetProps {
  open: boolean
  onClose: () => void
  trip: Trip
  /** The day in view, if any: where places go unless the traveler picks another. */
  dayId?: string
  /** Links handed over from the composer: read straight away. */
  initialUrls?: readonly string[]
  getToken: GetToken
  onAdd: (dayId: string, items: ItineraryItem[]) => void
}

/** Clipboard read needs a secure context and browser support. */
const canReadClipboard =
  typeof navigator !== "undefined" && typeof (navigator as { clipboard?: Partial<Clipboard> }).clipboard?.readText === "function"

const pinId = (place: Pick<IgPlace, "id">) => `ig-${place.id}`

/** How long a removed Saved place or a deleted post can be brought back before it is gone. */
export const REMOVE_UNDO_MS = 6000

/** Taken out of the list, not yet deleted on the server: Undo still works. */
type Removal = { kind: "place"; place: SavedPlace } | { kind: "post"; job: IgJob }

type Tab = "posts" | "saved"
const TABS: readonly Tab[] = ["posts", "saved"]

/** The Saved library. `error`: it could not be read, which is not the same as empty. */
type SavedList =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; places: SavedPlace[]; total: number; hasMore: boolean }

export function InstagramSheet({ open: requested, onClose, trip, dayId, initialUrls, getToken, onAdd }: InstagramSheetProps) {
  const orbit = useLook() === "orbit"
  // A caller that unmounts the sheet to close it wraps it in `Presence`,
  // which closes it here first so it can animate out.
  const closing = useClosing()
  const open = requested && !closing
  const imp = useInstagramImport(getToken, open)
  const wide = useMedia(WIDE_QUERY)
  const reduceMotion = useReducedMotion()
  const [tab, setTab] = useState<Tab>("posts")
  const [text, setText] = useState("")
  const [target, setTarget] = useState<string>(dayId ?? "auto")
  const [hot, setHot] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedList>({ status: "loading" })
  const [query, setQuery] = useState("")
  const [savedBusy, setSavedBusy] = useState(false)
  const [removing, setRemoving] = useState<Removal | null>(null)
  const removal = useRef<{ what: Removal; timer: ReturnType<typeof setTimeout> } | null>(null)
  /** Places that are not where this trip is stay out of the list and off the map until asked for. */
  const [showElsewhere, setShowElsewhere] = useState(false)
  const undoRef = useRef<HTMLButtonElement>(null)
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const started = useRef("")
  const savedSeq = useRef(0)

  const urls = extractInstagramUrls(text)
  const accent = resolveAccent(trip.appearance?.accent)

  // Each opening (or a new day while open) aims at the day it was opened from.
  const openTarget = open ? (dayId ?? "auto") : null
  const [seenOpenTarget, setSeenOpenTarget] = useState(openTarget)
  if (openTarget !== seenOpenTarget) {
    setSeenOpenTarget(openTarget)
    if (openTarget !== null) setTarget(openTarget)
  }

  // Links from the composer start reading as the sheet opens.
  const handoff = (initialUrls ?? []).join(" ")
  useEffect(() => {
    if (!open || !handoff || started.current === handoff) return
    started.current = handoff
    setTab("posts")
    void imp.submit(handoff.split(" "))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, handoff])
  useEffect(() => {
    if (!open) started.current = ""
  }, [open])

  const loadSaved = async (q: string, offset = 0) => {
    const mine = ++savedSeq.current
    setSavedBusy(true)
    try {
      const page = await listSaved(getToken, { q, offset })
      if (mine !== savedSeq.current) return
      setSaved((current) =>
        offset > 0 && current.status === "ready"
          ? { status: "ready", ...page, places: [...current.places, ...page.places] }
          : { status: "ready", ...page },
      )
    } catch {
      if (mine !== savedSeq.current) return
      // More of a list that is showing: keep it and say so. The list itself: say it failed.
      if (offset > 0) imp.setProblem("Couldn’t load more saved places. Try Show more again.")
      else setSaved({ status: "error" })
    } finally {
      if (mine === savedSeq.current) setSavedBusy(false)
    }
  }

  // The Saved count shows on the tab, so load it with the sheet; search is debounced.
  // Saved loads even when the posts list failed; only an unconfigured server skips it.
  const importUp = imp.status === "ready" || imp.status === "error"
  useEffect(() => {
    if (!open || !importUp) return
    const timer = setTimeout(() => void loadSaved(query), query ? 220 : 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, importUp, query, imp.savedRevision])

  const retrySaved = () => {
    setSaved({ status: "loading" })
    void loadSaved(query)
  }

  const dayFor = (place: IgPlace) => {
    const chosen = target === "auto" ? undefined : trip.days.find((d) => d.id === target)
    return chosen ?? bestDayFor(trip, place)
  }
  const dayNumber = (id: string) => trip.days.findIndex((d) => d.id === id) + 1

  const add = (places: IgPlace[], postUrl?: string | ((place: IgPlace) => string | undefined)) => {
    const byDay = new Map<string, ItineraryItem[]>()
    for (const place of places) {
      if (dayWithPlace(trip, place) != null) continue
      const day = dayFor(place)
      if (!day) continue
      const url = typeof postUrl === "function" ? postUrl(place) : postUrl
      byDay.set(day.id, [...(byDay.get(day.id) ?? []), stopFromPlace(place, url)])
    }
    for (const [id, items] of byDay) onAdd(id, items)
  }

  // Removing is one tap, so the server delete waits a few seconds for an
  // Undo (there is no endpoint to put a place back). Closing the sheet, or
  // removing another place, sends it at once.
  const commitRemoval = useLatestCallback(() => {
    const pending = removal.current
    if (!pending) return
    clearTimeout(pending.timer)
    removal.current = null
    setRemoving(null)
    const { what } = pending
    const leaves = (place: SavedPlace) => (what.kind === "place" ? place.id === what.place.id : place.post_id != null && place.post_id === what.job.post_id)
    setSaved((current) => {
      if (current.status !== "ready") return current
      const places = current.places.filter((place) => !leaves(place))
      return { ...current, places, total: Math.max(0, current.total - (current.places.length - places.length)) }
    })
    if (what.kind === "post") {
      // The post's places leave Saved with it; the hook says so if the delete fails.
      void imp.remove(what.job)
      return
    }
    removeSaved(getToken, what.place.id).catch((err: unknown) => {
      imp.setProblem(`Couldn’t remove ${what.place.name}. (${errorMessage(err)})`)
      void loadSaved(query)
    })
  })

  const startRemoval = useLatestCallback((what: Removal) => {
    commitRemoval()
    removal.current = { what, timer: setTimeout(commitRemoval, REMOVE_UNDO_MS) }
    setRemoving(what)
  })

  const undoRemoval = () => {
    const pending = removal.current
    if (!pending) return
    clearTimeout(pending.timer)
    removal.current = null
    setRemoving(null)
  }

  useEffect(() => {
    if (!open) commitRemoval()
  }, [open, commitRemoval])
  useEffect(() => () => commitRemoval(), [commitRemoval])
  // The row and its button are gone: keyboard focus goes to Undo, not the page.
  useEffect(() => {
    if (removing) undoRef.current?.focus()
  }, [removing])

  /** Tabs are one stop for Tab; arrows, Home and End move between them. */
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = TABS.indexOf(tab)
    const next =
      event.key === "ArrowRight"
        ? TABS[(at + 1) % TABS.length]
        : event.key === "ArrowLeft"
          ? TABS[(at - 1 + TABS.length) % TABS.length]
          : event.key === "Home"
            ? TABS[0]
            : event.key === "End"
              ? TABS[TABS.length - 1]
              : undefined
    if (!next) return
    event.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  const submit = (list: string[]) => {
    if (list.length === 0) return
    setText("")
    setTab("posts")
    void imp.submit(list)
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit(urls)
  }

  // Pasting a link is the whole gesture: no second tap.
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const found = extractInstagramUrls(event.clipboardData.getData("text"))
    if (found.length === 0) return
    event.preventDefault()
    submit(found)
  }

  const pasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      const found = extractInstagramUrls(clip)
      if (found.length > 0) submit(found)
      else {
        setText(clip.trim().slice(0, 300))
        inputRef.current?.focus()
      }
    } catch {
      inputRef.current?.focus()
    }
  }

  // A post being deleted is out of view at once, with the places it gave.
  const leaving = removing?.kind === "post" ? removing.job : null
  const session = useMemo(() => imp.session.filter((job) => job.id !== leaving?.id), [imp.session, leaving])
  const earlier = useMemo(() => imp.recent.filter((job) => job.id !== leaving?.id), [imp.recent, leaving])
  // Imports are for every trip; this trip shows the ones that are where it is.
  const ground = useMemo(() => tripGround(trip), [trip])
  // Posts read in this sitting always show: the traveler just asked for them.
  const elsewherePosts = useMemo(() => placesElsewhere(ground, earlier.flatMap((job) => job.places)), [ground, earlier])
  const placesOf = (job: IgJob) => (showElsewhere ? job.places : job.places.filter((place) => !elsewherePosts.has(place.id)))
  const recent = earlier.filter((job) => showElsewhere || !job.places.length || job.places.some((place) => !elsewherePosts.has(place.id)))
  const jobs = [...session, ...recent]
  const hiddenInPosts = elsewherePosts.size
  const savedPlaces =
    saved.status === "ready"
      ? saved.places.filter((place) => (removing?.kind === "place" ? place.id !== removing.place.id : leaving?.post_id == null || place.post_id !== leaving.post_id))
      : []
  const elsewhereSaved = placesElsewhere(ground, savedPlaces)
  const savedNear = savedPlaces.filter((place) => !elsewhereSaved.has(place.id))
  const savedFar = savedPlaces.filter((place) => elsewhereSaved.has(place.id))
  const hiddenCount = tab === "posts" ? hiddenInPosts : savedFar.length
  const shown: IgPlace[] =
    tab === "posts"
      ? [...session.flatMap((job) => job.places), ...recent.flatMap(placesOf)]
      : showElsewhere
        ? [...savedNear, ...savedFar]
        : savedNear
  /** What each place on the map came from, for its pin's card. */
  const sourceOf = (place: IgPlace): { media: IgMedia[]; from: string | undefined } => {
    const job = jobs.find((other) => other.places.some((p) => p.id === place.id))
    if (job) return { media: job.post_preview?.media ?? [], from: postLabel(job) }
    const post = (place as Partial<SavedPlace>).post
    return { media: post?.media ?? [], from: post?.owner_username ? `@${post.owner_username}` : undefined }
  }
  // Keyed on the ids: a poll that rebuilds the same places keeps the pins,
  // and so the map's framing, where they are.
  const shownIds = shown.map((p) => p.id).join(",")
  const pins = useMemo<AtlasPin[]>(() => {
    const seen = new Set<number>()
    const out: AtlasPin[] = []
    for (const place of shown) {
      if (place.lat == null || place.lng == null || seen.has(place.id)) continue
      seen.add(place.id)
      const on = dayWithPlace(trip, place)
      out.push({
        id: pinId(place),
        title: place.name,
        lat: place.lat,
        lng: place.lng,
        variant: on != null ? "stop" : "dot",
        label: on != null ? "✓" : undefined,
      })
    }
    return out.slice(0, 80)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownIds, trip.days])

  const context = useMemo<LngLat[]>(() => {
    if (pins.length === 0 || pins.length > 2) return []
    const day = trip.days.find((d) => d.id === (target === "auto" ? dayId : target)) ?? bestDayFor(trip, pins[0]!)
    return (day?.items ?? []).filter(isLocated).map((i) => ({ lat: i.location.lat, lng: i.location.lng }))
  }, [pins, trip, target, dayId])

  const map =
    pins.length > 0 ? (
      <AtlasMap
        pins={pins}
        frameKey={pins.map((p) => p.id).join(",")}
        // One or two places say little alone: frame them with the day they
        // would join, shown as quiet dots.
        dots={context}
        framePoints={corePoints([...pins, ...context])}
        restCenter={trip.center ?? undefined}
        restZoom={10}
        maxZoom={15}
        padding={wide ? { top: 96, right: 96, bottom: 72, left: 72 } : { top: 30, right: 30, bottom: 26, left: 30 }}
        hotId={hot}
        activeId={hot}
        bare={!wide}
        flat
        onHover={setHot}
        pinPreview={(id) => {
          const place = shown.find((other) => pinId(other) === id)
          return place ? <PinCard place={place} {...sourceOf(place)} /> : null
        }}
        onSelect={(id) => {
          setHot(id)
          listRef.current
            ?.querySelector(`[data-pin="${id}"]`)
            ?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" })
        }}
        label={`Map of ${plural(pins.length, "place")} from Instagram`}
      >
        {wide && (
          <p {...sx(s.mapNote)}>
            {plural(pins.length, "place")}
            {hiddenCount > 0 && !showElsewhere ? " near this trip" : ""}
            {pins.some((pin) => pin.variant === "stop") ? " · checkmarks show places on the trip" : ""}
          </p>
        )}
      </AtlasMap>
    ) : null

  const postCard = (job: IgJob, places: IgPlace[]) => (
    <PostCard
      key={job.id}
      orbit={orbit}
      job={job}
      places={places}
      trip={trip}
      hot={hot}
      deepening={imp.deepening.has(job.id)}
      dayLabel={(place) => {
        const day = dayFor(place)
        return day ? `Day ${dayNumber(day.id)}` : ""
      }}
      onHover={setHot}
      onAdd={(list) => add(list, postLink(job))}
      onRetry={() => void imp.retry(job)}
      onDeepen={() => void imp.deepen(job)}
      onDelete={() => startRemoval({ kind: "post", job })}
    />
  )

  const hint =
    imp.problem ??
    (text.trim() !== "" && urls.length === 0 ? "That doesn’t look like an Instagram link. In Instagram: Share, then Copy link." : null)
  const savedTotal = saved.status === "ready" ? Math.max(0, saved.total - (saved.places.length - savedPlaces.length)) : 0
  const elsewhereToggle = hiddenCount > 0 && (
    <div {...sx(s.elsewhere)}>
      <span {...sx(a.grow)}>
        {showElsewhere ? "Showing" : "Hiding"} {plural(hiddenCount, "place")} that {hiddenCount === 1 ? "isn’t" : "aren’t"} near this trip.
      </span>
      <button type="button" {...sx(s.quiet)} aria-pressed={showElsewhere} onClick={() => setShowElsewhere(!showElsewhere)}>
        {showElsewhere ? <EyeOff size={14} strokeWidth={1.75} aria-hidden /> : <Eye size={14} strokeWidth={1.75} aria-hidden />}
        {showElsewhere ? "Hide them" : "Show them"}
      </button>
    </div>
  )

  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      accent={accent}
      content={[a.dialog, s.sheet, "trips-ui-sheet"]}
      onOpenAutoFocus={(event) => {
        // Typing position on desktop; on phones, and when a link was
        // handed over, don't raise the keyboard over the results.
        event.preventDefault()
        if (wide && !handoff) inputRef.current?.focus()
        else (event.currentTarget as HTMLElement).focus()
      }}
    >
            <div {...sx(s.body)}>
              <div {...sx(s.column)}>
                <div {...sx(s.head)}>
                  <div>
                    {orbit && <p {...sx(a.eyebrow, jobs.length > 0 && s.ledeQuiet)}>Import inbox</p>}
                    <DialogPrimitive.Title {...sx(s.title, jobs.length > 0 && s.titleQuiet)}>
                      Places from <span {...sx(a.italic)}>Instagram</span>
                    </DialogPrimitive.Title>
                    <DialogPrimitive.Description {...sx(s.lede, jobs.length > 0 && a.srOnly)}>
                      Places from posts and Reels go into Saved. Choose which ones to add to a day.
                    </DialogPrimitive.Description>
                    {jobs.some(isLive) && <p {...sx(s.lede)}>You can close this sheet. Your imports keep running here.</p>}
                  </div>
                  <DialogPrimitive.Close {...sx(a.iconBtn, a.iconBtnSm)} aria-label="Close">
                    <X size={18} strokeWidth={1.75} aria-hidden />
                  </DialogPrimitive.Close>
                </div>

                {imp.status === "unconfigured" ? (
                  <div {...sx(s.scroll)}>
                    <div {...sx(a.notice)} role="status">
                      Instagram import isn’t switched on for this server yet. You can still add places by name from any day.
                    </div>
                  </div>
                ) : (
                  <>
                    <form {...sx(s.paste, orbit ? s.pastePill : s.pasteLine)} onSubmit={onSubmit}>
                      {orbit && <Link2 size={18} strokeWidth={1.75} aria-hidden {...sx(a.noShrink)} />}
                      <input
                        ref={inputRef}
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        aria-label="Instagram post or Reel link"
                        aria-describedby={hint ? "ig-paste-hint" : undefined}
                        placeholder="Paste a post or Reel link"
                        value={text}
                        {...sx(a.fieldBare, s.pasteInput)}
                        onChange={(event) => setText(event.target.value)}
                        onPaste={onPaste}
                      />
                      {text.trim() === "" && canReadClipboard ? (
                        <button type="button" {...sx(a.btn, a.btnSecondary, a.btnSm)} onClick={() => void pasteFromClipboard()}>
                          <ClipboardPaste size={14} strokeWidth={1.75} aria-hidden />
                          Paste
                        </button>
                      ) : (
                        <button type="submit" {...sx(a.btn, a.btnPrimary, a.btnSm)} disabled={urls.length === 0 || imp.submitting}>
                          {imp.submitting ? <Spinner /> : <ArrowRight size={14} strokeWidth={2} aria-hidden />}
                          {urls.length > 1 ? `Read ${urls.length} posts` : "Find places"}
                        </button>
                      )}
                    </form>
                    {hint && (
                      <p id="ig-paste-hint" {...sx(a.small, s.pasteHint)} role={imp.problem ? "alert" : "status"}>
                        {hint}
                      </p>
                    )}

                    <div {...sx(s.tabs)} role="tablist" aria-label="Instagram places">
                      <button
                        ref={(node) => {
                          tabRefs.current.posts = node
                        }}
                        type="button"
                        role="tab"
                        id="ig-tab-posts"
                        aria-selected={tab === "posts"}
                        aria-controls="ig-panel"
                        tabIndex={tab === "posts" ? 0 : -1}
                        {...sx(s.tab, tab === "posts" && (orbit ? s.tabOn : create.selected))}
                        onClick={() => setTab("posts")}
                        onKeyDown={onTabKey}
                      >
                        Posts
                      </button>
                      <button
                        ref={(node) => {
                          tabRefs.current.saved = node
                        }}
                        type="button"
                        role="tab"
                        id="ig-tab-saved"
                        aria-selected={tab === "saved"}
                        aria-controls="ig-panel"
                        tabIndex={tab === "saved" ? 0 : -1}
                        {...sx(s.tab, tab === "saved" && (orbit ? s.tabOn : create.selected))}
                        onClick={() => setTab("saved")}
                        onKeyDown={onTabKey}
                      >
                        Saved
                        {savedTotal > 0 && <span {...sx(s.tabCount)}>{savedTotal}</span>}
                      </button>
                    </div>

                    <div {...sx(s.scroll)} ref={listRef} role="tabpanel" id="ig-panel" aria-labelledby={tab === "posts" ? "ig-tab-posts" : "ig-tab-saved"}>
                      {/* The strip is for the post being read; the library is a list first. */}
                      {!wide && map && tab === "posts" && <div {...sx(s.mapStrip)}>{map}</div>}

                      {tab === "posts" &&
                        imp.pendingUrls.map((url) => (
                          <section key={url} {...sx(s.post, orbit ? s.card : s.entry)} aria-label="Sending the link">
                            <div {...sx(s.postHead)}>
                              <span {...sx(s.glyph)}>
                                <IgGlyph />
                              </span>
                              <div {...sx(a.grow)} style={{ minWidth: 0 }}>
                                <p {...sx(s.postName, a.truncate)}>{/\/reels?\//i.test(url) ? "Instagram Reel" : "Instagram post"}</p>
                                <p {...sx(s.postCaption, a.truncate)}>{url.replace(/^https?:\/\/(www\.)?/, "").replace(/\?.*$/, "")}</p>
                              </div>
                            </div>
                            <div {...sx(s.working)} role="progressbar" aria-label="Opening the post" aria-valuemin={0} aria-valuemax={100} aria-valuenow={3}>
                              <Spinner />
                              <span>Opening the post…</span>
                              <span {...sx(s.steps)} aria-hidden>
                                {PIPELINE.map((step) => (
                                  <span key={step} {...sx(s.step)} />
                                ))}
                              </span>
                            </div>
                          </section>
                        ))}
                      {tab === "posts" ? (
                        imp.pendingUrls.length > 0 && jobs.length === 0 ? null : imp.status === "loading" ? (
                          <>
                            <div {...sx(a.skeleton, s.skeletonRow)} />
                            <div {...sx(a.skeleton, s.skeletonRow)} />
                          </>
                        ) : imp.status === "error" && jobs.length === 0 ? (
                          <LoadFailed what="your recent posts" onRetry={imp.reload} />
                        ) : jobs.length === 0 && hiddenCount > 0 ? (
                          <>
                            <p {...sx(a.body)}>None of your earlier posts are near this trip. Paste a link above to read a new one.</p>
                            {elsewhereToggle}
                          </>
                        ) : jobs.length === 0 ? (
                          <ol {...sx(s.how)}>
                            {[
                              "In Instagram, open a post or Reel and choose Share, then Copy link.",
                              "Paste it above. The caption and comments are read first, then the video if needed.",
                              "Choose a day below or let Trips suggest one for each place.",
                            ].map((line, i) => (
                              <li key={line} {...sx(s.howRow)}>
                                <span {...sx(s.howNum)}>{String(i + 1).padStart(2, "0")}</span>
                                <span>{line}</span>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <>
                            {session.map((job) => postCard(job, job.places))}
                            {recent.length > 0 && (
                              <>
                                <p {...sx(a.eyebrow, s.groupLabel)}>{session.length > 0 ? "Earlier" : "Recent posts"}</p>
                                {recent.map((job) => postCard(job, placesOf(job)))}
                              </>
                            )}
                            {elsewhereToggle}
                          </>
                        )
                      ) : (
                        <>
                          <label {...sx(s.search)}>
                            <Search size={16} strokeWidth={1.75} aria-hidden {...sx(a.noShrink)} />
                            <span {...sx(a.srOnly)}>Search saved places</span>
                            <input
                              type="search"
                              placeholder="Search saved places"
                              value={query}
                              {...sx(a.fieldBare)}
                              onChange={(event) => setQuery(event.target.value)}
                            />
                            {savedBusy ? (
                              <Spinner />
                            ) : (
                              query && (
                                <button type="button" aria-label="Clear search" {...sx(a.iconBtn, a.iconBtnSm, s.searchClear)} onClick={() => setQuery("")}>
                                  <X size={16} strokeWidth={1.75} aria-hidden />
                                </button>
                              )
                            )}
                          </label>
                          {saved.status === "loading" ? (
                            <>
                              <div {...sx(a.skeleton, s.skeletonRow)} />
                              <div {...sx(a.skeleton, s.skeletonRow)} />
                              <div {...sx(a.skeleton, s.skeletonRow)} />
                            </>
                          ) : saved.status === "error" ? (
                            <LoadFailed what="your saved places" onRetry={retrySaved} />
                          ) : savedPlaces.length === 0 ? (
                            <p {...sx(a.body)}>
                              {query
                                ? `Nothing saved matches “${query}”.`
                                : "Nothing saved yet. Places found in posts are kept here for all your trips."}
                            </p>
                          ) : savedNear.length === 0 && !showElsewhere ? (
                            <p {...sx(a.body)}>{query ? `Nothing saved near this trip matches “${query}”.` : "Nothing saved near this trip yet."}</p>
                          ) : (
                            [savedNear, showElsewhere ? savedFar : []].map(
                              (group, g) =>
                                group.length > 0 && (
                                  <div key={g} {...sx(a.stack)} style={{ gap: "0.625rem" }}>
                                    {savedNear.length > 0 && savedFar.length > 0 && showElsewhere && (
                                      <p {...sx(a.eyebrow)}>{g === 0 ? "Near this trip" : "Elsewhere"}</p>
                                    )}
                                    <div {...sx(s.post, orbit && s.card)}>
                                      {group.map((place, index) => (
                                        <PlaceRow
                                          orbit={orbit}
                                          key={place.id}
                                          place={place}
                                          first={index === 0}
                                          delay={Math.min(index, 8) * 30}
                                          onDay={dayWithPlace(trip, place)}
                                          dayLabel={(() => {
                                            const day = dayFor(place)
                                            return day ? `Day ${dayNumber(day.id)}` : ""
                                          })()}
                                          source={place.post?.owner_username ? `@${place.post.owner_username}` : undefined}
                                          thumb={coverOf(place.post?.media)}
                                          hot={hot === pinId(place)}
                                          onHover={setHot}
                                          onAdd={() => add([place], place.post?.url)}
                                          onRemove={() => startRemoval({ kind: "place", place })}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                ),
                            )
                          )}
                          {saved.status === "ready" && elsewhereToggle}
                          {saved.status === "ready" && saved.hasMore && (
                            <button type="button" {...sx(a.btn, a.btnSecondary, a.btnSm)} style={{ alignSelf: "center" }} disabled={savedBusy} onClick={() => void loadSaved(query, saved.places.length)}>
                              Show more
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {removing && (
                      <div {...sx(s.undoBar)} role="status">
                        <span {...sx(s.undoText)}>
                          {removing.kind === "place"
                            ? `Removed ${removing.place.name} from Saved.`
                            : `Deleted the post from ${postLabel(removing.job)}${removing.job.places.length > 0 ? ` and its ${plural(removing.job.places.length, "place")}` : ""}.`}
                        </span>
                        <button
                          ref={undoRef}
                          type="button"
                          {...sx(a.btn, a.btnSecondary)}
                          onClick={undoRemoval}
                          aria-label={removing.kind === "place" ? `Undo removing ${removing.place.name}` : `Undo deleting the post from ${postLabel(removing.job)}`}
                        >
                          Undo
                        </button>
                      </div>
                    )}

                    <div {...sx(s.foot)}>
                      <span aria-hidden {...sx(a.small, s.footLabel)}>
                        Add to
                      </span>
                      <Select
                        label="Add places to"
                        value={target}
                        shape="pill"
                        options={[
                          { value: "auto", label: "The nearest day" },
                          ...trip.days.map((day, index) => ({
                            value: day.id,
                            label: `Day ${index + 1}${day.title ? ` · ${day.title}` : day.city ? ` · ${day.city}` : ""}`,
                          })),
                        ]}
                        triggerStyle={s.daySelect}
                        onChange={setTarget}
                      />
                      <span {...sx(a.grow)} />
                      <button type="button" {...sx(a.btn, a.btnPrimary)} onClick={onClose}>
                        Done
                      </button>
                    </div>
                  </>
                )}
              </div>

              {wide && (
                <div {...sx(s.mapSide)}>
                  {map ? (
                    <div {...sx(s.mapFill)}>{map}</div>
                  ) : (
                    <div {...sx(s.mapEmpty)}>
                      <div {...sx(s.mapEmptyCard)}>
                        <p {...sx(s.mapEmptyTitle)}>No pins yet</p>
                        <p {...sx(a.body)}>Only places with a location appear on the map.</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
    </DialogFrame>
  )
}

/** A list that could not be read: say so, and offer to read it again. */
function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div {...sx(s.message)} role="alert">
      <span>Couldn’t load {what}. Check your connection and try again.</span>
      <span {...sx(a.rowWrap)}>
        <button type="button" {...sx(a.btn, a.btnSecondary)} onClick={onRetry}>
          <RotateCw size={14} strokeWidth={1.75} aria-hidden />
          Try again
        </button>
      </span>
    </div>
  )
}

function PostCard({
  orbit,
  job,
  places,
  trip,
  hot,
  deepening,
  dayLabel,
  onHover,
  onAdd,
  onRetry,
  onDeepen,
  onDelete,
}: {
  orbit: boolean
  job: IgJob
  /** The post's places to list: all of them, or the ones near this trip. */
  places: IgPlace[]
  trip: Trip
  hot: string | null
  deepening: boolean
  dayLabel: (place: IgPlace) => string
  onHover: (id: string | null) => void
  onAdd: (places: IgPlace[]) => void
  onRetry: () => void
  onDeepen: () => void
  onDelete: () => void
}) {
  const progress = jobProgress(job)
  const busy = progress.phase === "working" || deepening
  const caption = job.post_preview?.caption?.replace(/\s+/g, " ").trim()
  const open = places.filter((place) => dayWithPlace(trip, place) == null)
  const media = job.post_preview?.media ?? []
  const at = PIPELINE.indexOf(job.step)
  const label = deepening && progress.phase !== "working" ? "Watching the video" : progress.label

  return (
    <section {...sx(s.post, orbit ? s.card : s.entry)} aria-label={`${postLabel(job)}: ${label}`}>
      <div {...sx(s.postHead)}>
        <Thumb
          media={coverOf(media)}
          fallback={
            <span {...sx(s.glyph)}>
              <IgGlyph />
            </span>
          }
        />
        <div {...sx(a.grow)} style={{ minWidth: 0 }}>
          <p {...sx(s.postName, a.truncate)}>{postLabel(job)}</p>
          <p {...sx(s.postCaption, a.truncate)}>{caption || job.url.replace(/^https?:\/\/(www\.)?/, "")}</p>
        </div>
        {!busy && progress.phase === "done" && open.length > 1 ? (
          <button type="button" {...sx(a.btn, a.btnSoft, a.btnSm, a.noShrink)} onClick={() => onAdd(open)}>
            <Plus size={14} strokeWidth={2} aria-hidden />
            Add all {open.length}
          </button>
        ) : (
          !busy && (
            <span {...sx(s.status, progress.phase === "failed" && s.statusBad)} role="status">
              {progress.label}
            </span>
          )
        )}
      </div>

      {busy && (
        <>
          <div
            {...sx(s.working)}
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((deepening && progress.phase !== "working" ? 0.1 : progress.fraction) * 100)}
          >
            <Spinner />
            <span>{label}…</span>
            <span {...sx(s.steps)} aria-hidden>
              {PIPELINE.map((step, i) => (
                <span key={step} {...sx(s.step, progress.phase === "working" && i <= at && s.stepOn)} />
              ))}
            </span>
          </div>
        </>
      )}

      {!busy && progress.phase === "done" && (
        <>
          {media.length > 1 && (
            <ul {...sx(s.strip)} aria-label={`${plural(media.length, "picture")} from the post`}>
              {media.map((item, index) => (
                <li key={item.url}>
                  <a href={job.url} target="_blank" rel="noreferrer" {...sx(s.stripLink)} aria-label={`Open ${postLabel(job)} on Instagram: ${item.type === "video" ? "video" : "picture"} ${index + 1}`}>
                    <Thumb media={item} large />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {places.map((place, index) => (
            <PlaceRow
              orbit={orbit}
              key={place.id}
              place={place}
              delay={Math.min(index, 8) * 60}
              onDay={dayWithPlace(trip, place)}
              dayLabel={dayLabel(place)}
              hot={hot === pinId(place)}
              onHover={onHover}
              onAdd={() => onAdd([place])}
            />
          ))}
          <div {...sx(s.postFoot)}>
            <DeleteButton job={job} onDelete={onDelete} />
            <span {...sx(a.grow)} />
            {job.skip_video !== false && (
              <button type="button" {...sx(s.quiet)} onClick={onDeepen} title="Read the post again, this time with its video">
                <Film size={14} strokeWidth={1.75} aria-hidden />
                Missing one? Watch the video
              </button>
            )}
            <a href={job.url} target="_blank" rel="noreferrer" {...sx(s.quiet)} aria-label={`Open ${postLabel(job)} on Instagram`}>
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              Post
            </a>
          </div>
        </>
      )}

      {!busy && progress.phase === "empty" && (
        <div {...sx(s.message)}>
          <span>{progress.problem}</span>
          <span {...sx(a.rowWrap)}>
            <a href={job.url} target="_blank" rel="noreferrer" {...sx(a.btn, a.btnSecondary, a.btnSm)}>
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              Open the post
            </a>
            <button type="button" {...sx(s.quiet)} onClick={onDeepen}>
              <RotateCw size={14} strokeWidth={1.75} aria-hidden />
              Read it again
            </button>
            <DeleteButton job={job} onDelete={onDelete} />
          </span>
        </div>
      )}

      {!busy && progress.phase === "failed" && (
        <div {...sx(s.message)} role="alert">
          <span>{progress.problem}</span>
          <span {...sx(a.rowWrap)}>
            {(job.status === "dead" || job.status === "failed") && (
              <button type="button" {...sx(a.btn, a.btnSecondary, a.btnSm)} onClick={onRetry}>
                <RotateCw size={14} strokeWidth={1.75} aria-hidden />
                Try again
              </button>
            )}
            <a href={job.url} target="_blank" rel="noreferrer" {...sx(s.quiet)}>
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              Open the post
            </a>
            <DeleteButton job={job} onDelete={onDelete} />
          </span>
        </div>
      )}
    </section>
  )
}

function DeleteButton({ job, onDelete }: { job: IgJob; onDelete: () => void }) {
  return (
    <button type="button" {...sx(s.quiet)} onClick={onDelete} aria-label={`Delete the post from ${postLabel(job)}`} title="Delete this post and the places it gave you">
      <Trash2 size={14} strokeWidth={1.75} aria-hidden />
      Delete
    </button>
  )
}

/** A picture kept from a post. Nothing but the fallback shows when there is none or it will not load. */
function Thumb({ media, fallback, large }: { media: IgMedia | null; fallback?: ReactNode; large?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (!media || broken === media.url) return fallback ?? null
  return (
    <span {...sx(s.thumb, large && s.thumbLarge)} aria-hidden>
      <img src={media.url} alt="" loading="lazy" decoding="async" {...sx(s.thumbImg)} onError={() => setBroken(media.url)} />
      {/* Marked in the strip only: at the size of a row's tile the mark would hide the picture. */}
      {large && media.type === "video" && (
        <span {...sx(s.thumbPlay)}>
          <Play size={10} strokeWidth={0} fill="currentColor" />
        </span>
      )}
    </span>
  )
}

/** What a pin on the sheet's map says when it is hovered or focused: the post's picture, the place, where it is. */
function PinCard({ place, media, from }: { place: IgPlace; media: IgMedia[]; from: string | undefined }) {
  const [broken, setBroken] = useState(false)
  const cover = coverOf(media)
  const where = placeWhere(place)
  const quote = place.supporting_quote?.replace(/\s+/g, " ").trim()
  return (
    <>
      {cover && !broken && (
        <div {...sx(pv.room)}>
          <div {...sx(pv.frame)}>
            <img src={cover.url} alt="" decoding="async" onError={() => setBroken(true)} {...sx(pv.img)} />
            {from && <p {...sx(pv.credit)}>{from} on Instagram</p>}
          </div>
        </div>
      )}
      <div {...sx(pv.body)}>
        <p {...sx(a.eyebrow, pv.eyebrow)}>
          <span {...sx(pv.eyebrowText)}>{[placeCategory(place.category) ?? "Place", !cover || broken ? from : undefined].filter(Boolean).join(" · ")}</span>
        </p>
        <p {...sx(a.display, pv.name)}>{place.name}</p>
        {where && <p {...sx(pv.street)}>{where}</p>}
        {quote && <p {...sx(pv.note)}>“{quote}”</p>}
      </div>
    </>
  )
}

function PlaceRow({
  orbit,
  place,
  first,
  delay = 0,
  onDay,
  dayLabel,
  source,
  thumb,
  hot,
  onHover,
  onAdd,
  onRemove,
}: {
  orbit: boolean
  place: IgPlace
  first?: boolean
  delay?: number
  /** 1-based day the place is already on. */
  onDay: number | null
  dayLabel: string
  source?: string
  /** The cover of the post the place came from (Saved: the row stands alone, away from its post). */
  thumb?: IgMedia | null
  hot: boolean
  onHover: (id: string | null) => void
  onAdd: () => void
  onRemove?: () => void
}) {
  const where = placeWhere(place)
  const romanized = place.name_romanized?.trim()
  const pinned = place.lat != null && place.lng != null
  const quote = place.supporting_quote?.replace(/\s+/g, " ").trim()
  const id = pinId(place)

  return (
    <div
      {...sx(s.place, first && s.placeFirst, hot && (orbit ? s.placeHot : s.highlight), (!orbit || onRemove) && s.placeWrap)}
      style={{ animationDelay: `${delay}ms` }}
      data-pin={id}
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
    >
      <Thumb
        media={thumb ?? null}
        fallback={
          <span {...sx(s.tile)} aria-hidden>
            <ItemIcon kind="place" category={placeCategory(place.category)} size={17} strokeWidth={1.75} />
          </span>
        }
      />
      <div {...sx(a.grow)} style={{ minWidth: 0 }}>
        <p {...sx(s.placeName, a.wrapName)}>
          {place.name}
          {romanized && romanized.toLowerCase() !== place.name.toLowerCase() && <span {...sx(s.placeAlt)}> {romanized}</span>}
        </p>
        {(where || source) && <p {...sx(s.placeWhere, orbit ? a.truncate : a.wrap)}>{[where, source].filter(Boolean).join(" · ")}</p>}
        {quote && <p {...sx(s.quote, a.wrap)}>“{quote}”</p>}
        {needsVenueReview(place) && (
          <div {...sx(s.flags)}>
            {!pinned ? (
              <span {...sx(a.chip, a.chipOutline)}>No pin yet</span>
            ) : (
              <span {...sx(a.chip, a.chipOutline)} title="This pin may be in the wrong spot. Check it on the map after adding.">
                Check the pin
              </span>
            )}
          </div>
        )}
      </div>
      <div {...sx(s.placeActions, (!orbit || onRemove) && s.placeActionsWide)}>
        {onDay != null ? (
          <span {...sx(s.added, !orbit && [a.mono, a.ink])}>
            <Check size={14} strokeWidth={2} aria-hidden />
            On day {onDay}
          </span>
        ) : (
          <button type="button" {...sx(a.btn, a.btnSecondary, a.btnSm)} onClick={onAdd} aria-label={`Add ${place.name} to ${dayLabel.toLowerCase()}`}>
            {orbit ? <Plus size={14} strokeWidth={2} aria-hidden /> : "Add to "}
            {dayLabel}
          </button>
        )}
        {onRemove && (
          <button type="button" {...sx(a.iconBtn, a.iconBtnSm)} aria-label={`Remove ${place.name} from saved`} title="Remove from saved" onClick={onRemove}>
            <Trash2 size={15} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
    </div>
  )
}
