import { memo } from "react"
import { ArrowUpRight, RotateCcw, TriangleAlert } from "lucide-react"
import type { ConciergePlace, ConciergeSource, ConciergeStatus } from "../../lib/conciergeGrounding"
import { ConciergeText } from "./ConciergeText"
import { conciergeText } from "./ConciergeText.stylex"
import { ConciergePlaceCards } from "./ConciergePlaceCards"
import { ConciergeProposalCard, type ProposalUndoState } from "./ConciergeProposalCard"
import type { AddedPlace, ChatMessage } from "./conciergeStore"
import { settleStreamingMarkdown, useSmoothText } from "./streamingText"
import type { Trip } from "./types"
import { a } from "./atlas.stylex"
import { c } from "./chat.stylex"
import { sx } from "@/styles/merge"

/** "visitlisboa.com" for a web source; the title as given otherwise. */
function sourceLabel(source: ConciergeSource): string {
  if (source.kind === "maps") return source.title
  const title = source.title.trim()
  if (title && !/\s/.test(title)) return title.replace(/^www\./, "")
  try {
    return new URL(source.uri).hostname.replace(/^www\./, "")
  } catch {
    return title || "Source"
  }
}

function ConciergeSources({ sources, orbit }: { sources: ConciergeSource[]; orbit: boolean }) {
  if (sources.length === 0) return null
  return (
    <div {...sx(c.sources)} role="group" aria-label="Sources">
      <span {...sx(c.sourcesLabel)} aria-hidden>
        Sources
      </span>
      {sources.map((source) => (
        <a
          key={source.uri}
          href={source.uri}
          target="_blank"
          rel="noopener noreferrer"
          title={source.kind === "maps" ? `Route on Google Maps: ${source.title}` : source.title}
          {...sx(c.source, orbit ? c.sourceChip : c.sourceLink)}
        >
          <span {...sx(c.sourceText)}>{source.kind === "maps" ? "Route on Google Maps" : sourceLabel(source)}</span>
          <ArrowUpRight {...sx(c.icon12)} strokeWidth={1.75} aria-hidden />
        </a>
      ))}
    </div>
  )
}

/** One line saying what the concierge is doing, from real tool activity. */
function ConciergeStatusLine({ status, afterText }: { status: ConciergeStatus | null; afterText?: boolean }) {
  const label = status?.label ?? "Thinking"
  return (
    <div {...sx(c.status, afterText ? c.statusAfterText : undefined)} data-concierge-status={status?.kind ?? "thinking"}>
      <span {...sx(c.statusPulse)} aria-hidden />
      <span {...sx(c.statusLabel)}>{label}</span>
      {status?.detail ? <span {...sx(c.statusDetail)}>{status.detail}</span> : null}
    </div>
  )
}

const StreamedText = memo(function StreamedText({ text, streaming, smooth }: { text: string; streaming: boolean; smooth: boolean }) {
  const shown = useSmoothText(text, streaming && smooth)
  return (
    <div>
      <ConciergeText
        text={shown}
        settleTail={streaming ? settleStreamingMarkdown : undefined}
        bulletStyle={conciergeText.markerDotAccent}
        numberStyle={conciergeText.markerNumAccent}
      />
      {streaming ? <span {...sx("trip-chat-caret")} aria-hidden /> : null}
    </div>
  )
})

/** What a reply's controls do, keyed by the reply. The panel hands every
 *  reply the same stable object, so a reply re-renders only when its own
 *  props change: while one streams, the rest of the transcript stays put. */
export interface AssistantActions {
  add: (messageId: string, place: ConciergePlace, dayId: string) => void
  undoAdd: (messageId: string, place: ConciergePlace) => void
  show: (added: AddedPlace) => void
  photos: (place: ConciergePlace, url: string | null) => void
  apply: (messageId: string, selected: Set<string>) => void
  dismiss: (messageId: string) => void
  undo: (messageId: string) => void
  goToDay: (dayId: string) => void
  retry: (messageId: string) => void
  followup: (text: string) => void
  dismissActionError: () => void
}

interface AssistantMessageProps {
  orbit: boolean
  message: ChatMessage
  trip: Trip | null
  dayId?: string
  /** The reply is still being written. */
  streaming: boolean
  /** Live tool activity for this reply. */
  status: ConciergeStatus | null
  /** The newest reply: only it shows follow-up prompts. */
  latest: boolean
  reduce: boolean
  canEdit: boolean
  /** An itinerary write is in flight somewhere: every write control waits. */
  writing: boolean
  addingKey: string | null
  proposalBusy: boolean
  /** An Add / Apply / Undo on this reply failed. The reply itself is fine. */
  actionError?: string | null
  /** Undo for an applied proposal: offered, unavailable because the days changed, or none. */
  proposalUndo: ProposalUndoState | null
  skipped?: Record<string, string>
  actions: AssistantActions
}

export const AssistantMessage = memo(function AssistantMessage({
  orbit,
  message: m,
  trip,
  dayId,
  streaming,
  status,
  latest,
  reduce,
  canEdit,
  writing,
  addingKey,
  proposalBusy,
  actionError,
  proposalUndo,
  skipped,
  actions,
}: AssistantMessageProps) {
  const working = streaming && status?.kind !== "done"
  // Show the status until words arrive, and again whenever a tool runs
  // after some text (a second lookup, the change being prepared).
  const showStatus = working && (!m.content || (status != null && status.kind !== "writing"))
  const firstChange = m.proposal?.changes[0]
  const changedDay = firstChange ? (firstChange.op === "move" ? firstChange.toDayId : firstChange.dayId) : null
  const onViewDay = changedDay && changedDay !== dayId ? () => actions.goToDay(changedDay) : undefined

  return (
    <div {...sx(c.assistantRow)}>
      <div {...sx(c.assistant)} data-concierge-reply={m.id}>
        {m.content ? <StreamedText text={m.content} streaming={working} smooth={!reduce} /> : null}
        {showStatus ? <ConciergeStatusLine status={status} afterText={Boolean(m.content)} /> : null}

        {m.proposal && trip ? (
          <ConciergeProposalCard
            orbit={orbit}
            proposal={m.proposal}
            days={trip.days}
            state={m.proposalState ?? "pending"}
            appliedIds={m.appliedIds}
            skipped={skipped}
            busy={proposalBusy}
            disabled={writing}
            canEdit={canEdit}
            undo={proposalUndo}
            onApply={(selected) => actions.apply(m.id, selected)}
            onDismiss={() => actions.dismiss(m.id)}
            onUndo={() => actions.undo(m.id)}
            onView={onViewDay}
          />
        ) : null}

        {m.places?.length && trip ? (
          <ConciergePlaceCards
            orbit={orbit}
            places={m.places}
            days={trip.days}
            defaultDayId={dayId}
            city={trip.destinations[0]}
            added={m.added ?? {}}
            addingKey={addingKey}
            disabled={writing}
            canEdit={canEdit}
            onAdd={(place, targetDayId) => actions.add(m.id, place, targetDayId)}
            onUndo={(place) => actions.undoAdd(m.id, place)}
            onPhotos={actions.photos}
            onShow={actions.show}
          />
        ) : null}

        {m.sources?.length ? <ConciergeSources sources={m.sources} orbit={orbit} /> : null}

        {m.stopped && !m.error ? <p {...sx(c.note)}>Stopped.</p> : null}

        {m.error ? (
          <div {...sx(c.error)} role="alert">
            <TriangleAlert {...sx(c.errorIcon)} strokeWidth={1.75} aria-hidden />
            <span {...sx(c.errorText)}>{m.error}</span>
            <button type="button" onClick={() => actions.retry(m.id)} {...sx(a.btn, a.btnSm, a.btnSecondary, c.action)}>
              <RotateCcw {...sx(c.icon14)} strokeWidth={1.75} aria-hidden />
              Try again
            </button>
          </div>
        ) : null}

        {actionError ? (
          <div {...sx(c.error)} role="alert" data-concierge-action-error="">
            <TriangleAlert {...sx(c.errorIcon)} strokeWidth={1.75} aria-hidden />
            <span {...sx(c.errorText)}>{actionError}</span>
            <button type="button" onClick={actions.dismissActionError} {...sx(a.btn, a.btnSm, a.btnGhost, c.action, c.actionQuiet)}>
              Dismiss
            </button>
          </div>
        ) : null}

        {latest && !working && !m.error && m.followups?.length ? (
          <div {...sx(c.followups)} role="group" aria-label="Suggested follow-ups">
            {m.followups.map((text) => (
              <button key={text} type="button" onClick={() => actions.followup(text)} {...sx(a.pill, c.suggestion)}>
                {text}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
})
