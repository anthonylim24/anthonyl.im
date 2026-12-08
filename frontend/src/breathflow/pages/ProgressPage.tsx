import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { sx } from '@/styles/merge'
import { getAverageMoodShift } from '@/lib/mood'
import { totalXP, useGamificationStore } from '@/stores/gamificationStore'
import { useHistoryStore } from '@/stores/historyStore'
import { ActivityHeatmap } from '../components/ActivityHeatmap'
import { BadgeGrid } from '../components/BadgeGrid'
import { HistoryList } from '../components/HistoryList'
import { HoldChart } from '../components/HoldChart'
import { LevelRing } from '../components/LevelRing'
import { CalmByTechnique, DayParts, LifetimeFigures, WeeklyTrend } from '../components/PracticePatterns'
import { btn } from '../components/buttonStyles.stylex'
import { formatPracticeTime } from '../components/format'
import { getLevelTitle, levelForXP } from '../gamify/levels'
import { getCalmByTechnique, getDayParts, getLastSevenDays, getLifetime, getWeeklyMinutes } from '../gamify/patterns'
import { getWeekSummary } from '../gamify/practiceWeek'
import { techniquePigment } from '../pigments'
import { useResolvedBreathflowTheme } from '../platform/useBreathflowTheme'
import { getProtocol, PROTOCOLS } from '../protocols/catalog'
import { bf } from '../styles/breathflow.stylex'
import { pg } from '../styles/progress.stylex'
import { wc } from '../styles/watercolor.stylex'
import { buildSessionPath } from '../session/urlParams'
import { shareWeekCard, type ShareOutcome } from '../share/weekCard'

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section {...sx(wc.section)}>
      <div {...sx(wc.sectionHead)}>
        <h2 {...sx('bf-display', wc.sectionTitle)}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

function pigmentVars(id: Parameters<typeof techniquePigment>[0]) {
  const pigment = techniquePigment(id)
  return { '--bf-mass': pigment.mass, '--bf-glaze': pigment.glaze, '--bf-ink': pigment.mass } as CSSProperties
}

export function ProgressPage() {
  const sessions = useHistoryStore((state) => state.sessions)
  const personalBests = useHistoryStore((state) => state.personalBests)
  const clearHistory = useHistoryStore((state) => state.clearHistory)
  const xp = useGamificationStore(totalXP)
  const earnedBadges = useGamificationStore((state) => state.earnedBadges)
  const streak = useHistoryStore((state) => state.getStreak())
  const night = useResolvedBreathflowTheme() === 'dark'
  const [shareNote, setShareNote] = useState<ShareOutcome | 'working' | null>(null)

  const [confirmingClear, setConfirmingClear] = useState(false)
  const confirmClearRef = useRef<HTMLButtonElement>(null)
  const clearRef = useRef<HTMLButtonElement>(null)
  const startRef = useRef<HTMLAnchorElement>(null)
  /** The confirmation is closing under the focus: hand it to what replaces it, never to the body. */
  const returnFocus = useRef(false)

  useEffect(() => {
    if (confirmingClear) {
      confirmClearRef.current?.focus()
    } else if (returnFocus.current) {
      returnFocus.current = false
      ;(clearRef.current ?? startRef.current)?.focus()
    }
  }, [confirmingClear])

  const closeConfirm = () => {
    returnFocus.current = true
    setConfirmingClear(false)
  }

  const week = useMemo(() => getWeekSummary(sessions), [sessions])
  const moodTrend = useMemo(() => getAverageMoodShift(sessions), [sessions])
  const patterns = useMemo(
    () => ({
      weeks: getWeeklyMinutes(sessions),
      dayParts: getDayParts(sessions),
      calm: getCalmByTechnique(sessions),
      lifetime: getLifetime(sessions),
    }),
    [sessions],
  )
  const hasHoldSessions = sessions.some((session) => session.maxHoldTime > 0)
  const bests = PROTOCOLS
    .map((protocol) => ({ protocol, best: personalBests[protocol.id] }))
    .filter((entry) => entry.best && entry.best.maxHoldTime > 0)

  if (sessions.length === 0) {
    return (
      <div {...sx(pg.empty)} style={pigmentVars('box_breathing')}>
        <span aria-hidden="true" {...sx('bf-swatch', pg.emptyStroke)} />
        <p {...sx(wc.eyebrow)}>Progress</p>
        <h1 {...sx('bf-display', wc.pageTitle)}>A clean sheet.</h1>
        <p {...sx(wc.lede)}>No sessions yet.</p>
        <p {...sx(wc.lede)}>
          Complete your first session and your practice, streaks, and holds
          will build up here, one dab at a time.
        </p>
        <Link
          ref={startRef}
          to={buildSessionPath({ techniqueId: 'box_breathing', rounds: getProtocol('box_breathing').defaultRounds })}
          {...sx(btn.base, btn.primary)}
        >
          Start Box Breathing
        </Link>
      </div>
    )
  }

  const weekTopProtocol = week.topTechniqueId ? getProtocol(week.topTechniqueId) : null
  const pigmentId = weekTopProtocol?.id ?? sessions[0].techniqueId

  const share = async () => {
    setShareNote('working')
    const level = levelForXP(xp)
    setShareNote(
      await shareWeekCard({
        seconds: week.seconds,
        activeDays: week.activeDays,
        streak,
        level,
        levelTitle: getLevelTitle(level),
        days: getLastSevenDays(sessions),
        technique: weekTopProtocol?.name ?? null,
        pigment: techniquePigment(pigmentId),
        night,
      }),
    )
  }

  return (
    <div {...sx(pg.root)} style={pigmentVars(pigmentId)}>
      <header>
        <p {...sx(wc.eyebrow)}>The last seven days</p>
        <h1 {...sx('bf-display', wc.pageTitle, pg.title)}>Progress</h1>
        <p {...sx(pg.stat)}>
          {week.activeDays === 0
            ? 'Nothing logged in the last seven days.'
            : `${week.activeDays} active ${week.activeDays === 1 ? 'day' : 'days'} this week: ${formatPracticeTime(week.seconds)} across ${week.sessionCount} ${week.sessionCount === 1 ? 'session' : 'sessions'}${weekTopProtocol ? `, mostly ${weekTopProtocol.name}` : ''}.`}
        </p>
        <p {...sx(pg.next)}>
          {week.nextStep}
          {week.performanceNote ? ` ${week.performanceNote}` : ''}
        </p>
        <div {...sx(pg.share)}>
          <button type="button" {...sx(btn.base, btn.secondary)} onClick={() => void share()} disabled={shareNote === 'working'}>
            Share this week
          </button>
          <p role="status" aria-live="polite" {...sx(pg.shareNote)}>
            {shareNote === 'working'
              ? 'Painting the card…'
              : shareNote === 'saved'
                ? 'Saved as breathflow-week.png.'
                : shareNote === 'shared'
                  ? 'Shared.'
                  : shareNote === 'failed'
                    ? 'Could not make the card on this device.'
                    : ''}
          </p>
        </div>
        <LifetimeFigures lifetime={patterns.lifetime} streak={streak} />
      </header>

      <div {...sx(pg.pair)}>
        <Section title="Level">
          <LevelRing xp={xp} />
        </Section>
        <Section title="Activity">
          <ActivityHeatmap sessions={sessions} />
        </Section>
      </div>

      <div {...sx(pg.pair)}>
        <Section title="Eight weeks">
          <WeeklyTrend weeks={patterns.weeks} />
        </Section>
        <Section title="When you practise">
          <DayParts summary={patterns.dayParts} />
        </Section>
      </div>

      {moodTrend && (
        <Section title="Calm shift">
          <p {...sx(pg.calm)}>
            Across {moodTrend.count} rated {moodTrend.count === 1 ? 'session' : 'sessions'}, your calm
            moved {moodTrend.averageShift >= 0 ? 'up' : 'down'} an average of{' '}
            <span {...sx(pg.calmFigure)}>{Math.abs(moodTrend.averageShift)}</span>{' '}
            points, and {Math.round(moodTrend.positiveRate * 100)}% ended calmer than they began.
          </p>
          <CalmByTechnique rows={patterns.calm} />
        </Section>
      )}

      {hasHoldSessions && (
        <Section title="Hold time">
          <HoldChart sessions={sessions} />
        </Section>
      )}

      <Section title="Badges" aside={<p {...sx(bf.textSm, bf.textTertiary)}>{earnedBadges.length} pressed</p>}>
        <BadgeGrid earnedBadgeIds={earnedBadges} />
      </Section>

      {bests.length > 0 && (
        <Section title="Personal bests">
          <ul>
            {bests.map(({ protocol, best }) => (
              <li key={protocol.id} {...sx(pg.bestRow)}>
                <span
                  aria-hidden="true"
                  {...sx('bf-dab', pg.dab)}
                  style={{ '--bf-dab': techniquePigment(protocol.id).mass } as CSSProperties}
                />
                <span {...sx(pg.bestName)}>{protocol.name}</span>
                <span {...sx(pg.bestValue)}>{best!.maxHoldTime}s hold</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="History">
        <HistoryList sessions={sessions} />
      </Section>

      <section {...sx(pg.clear)}>
        {confirmingClear ? (
          <div {...sx(bf.flexColGap2SmRow)}>
            <p role="status" aria-live="polite" aria-atomic="true" {...sx(bf.flex1, bf.textSm, bf.textSecondary)}>
              Delete all {sessions.length} sessions? This cannot be undone.
            </p>
            <div {...sx(bf.flexItemsCenterGap2)}>
              <button
                ref={confirmClearRef}
                type="button"
                {...sx(btn.base, btn.destructive)}
                onClick={() => {
                  clearHistory()
                  closeConfirm()
                }}
              >
                Delete history
              </button>
              <button type="button" {...sx(btn.base, btn.secondary)} onClick={closeConfirm}>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button ref={clearRef} type="button" {...sx(btn.base, btn.secondary)} onClick={() => setConfirmingClear(true)}>
            Clear history
          </button>
        )}
      </section>
    </div>
  )
}
