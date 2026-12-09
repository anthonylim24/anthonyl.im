import { useRef, useState } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FieldTag, Stamp, StickerButton, Toast } from './Buttons'
import { FOOD_ORDER, FOODS, TODAY_START, sampleDays, sampleWeek } from './content'
import { DayPage, dayTotals, goalLineText } from './DayPage'
import { Field } from './Field'
import { stagger, wait } from './motion'
import { PhoneFrame } from './PhoneFrame'
import { Sticker, type StickerHandle, type StickerState } from './Sticker'
import type { FoodId, StickerId } from './stickers'
import { frame, ground } from './tokens.stylex'
import { Eyebrow, GiantFigure, GiantWord, RuleRow, SectionHead } from './Type'
import { text, tone } from './type.stylex'

/* Dev only (`/littlebite?demo`): every foundation part on one page. Removed before shipping. */

const STATES: StickerState[] = ['ghost', 'down', 'lifted', 'held']
const SHOWN: StickerId[] = ['croissant', 'latte', 'pancake', 'bacon', 'streak-7']

export function Demo() {
  const [days] = useState(() => sampleDays())
  const [landed, setLanded] = useState<FoodId[]>([...TODAY_START])
  const [scanLanded, setScanLanded] = useState<FoodId[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const [pressed, setPressed] = useState(false)
  const handles = useRef<(StickerHandle | null)[]>([])
  const totals = dayTotals(landed)

  const pressAll = async () => {
    setPressed(true)
    for (const handle of handles.current) {
      void handle?.pressOn()
      await wait(stagger.pair)
    }
  }
  const next = FOOD_ORDER.find((id) => !landed.includes(id))

  return (
    <main>
      <Field
        as="header"
        tone="tomato"
        minHeight="420px"
        edge={
          <div {...sx(styles.edgeRow)}>
            <Sticker id="croissant" width={220} decorative priority />
            <Sticker id="latte" width={150} decorative priority />
          </div>
        }
      >
        <div {...sx(styles.eyebrowRow)}>
          <Eyebrow on="tomato">Field, tomato · foundation demo</Eyebrow>
        </div>
        <GiantFigure value={totals.kcal} label={`${totals.kcal} kilocalories`} />
        <p {...sx(text.label, tone.onTomato, styles.gap)}>{goalLineText(totals.kcal, 2000)}</p>
        <div {...sx(styles.buttons)}>
          <FieldTag
            disabled={!next}
            onClick={() => next && setLanded((list) => [...list, next])}
          >
            Stick on {next ? FOODS[next].name : 'nothing'}
          </FieldTag>
          <FieldTag small onClick={() => setLanded([...TODAY_START])}>
            Start over
          </FieldTag>
          <Stamp on="tomato" onClick={() => setToast(toast ? null : 'Link copied.')}>
            Toast
          </Stamp>
        </div>
      </Field>

      <section {...sx(frame.paperSection)}>
        <div {...sx(frame.container, styles.stack)}>
          <SectionHead title="Stickers in four states." figure="2.4" eyebrow="Sticker" />
          <div {...sx(styles.stateGrid)}>
            {SHOWN.map((id) => (
              <div key={id} {...sx(styles.stateRow)}>
                {STATES.map((state) => (
                  <figure key={state} {...sx(styles.stateCell)}>
                    <Sticker id={id} width="min(130px, 19vw)" state={state} decorative sizes="170px" />
                    <figcaption {...sx(text.figureCaption, tone.muted)}>{state}</figcaption>
                  </figure>
                ))}
              </div>
            ))}
          </div>
          <SectionHead title="Press-on." figure="4.1" />
          <div {...sx(styles.buttons)}>
            <StickerButton onClick={pressAll}>Press them on</StickerButton>
            <Stamp onClick={() => setPressed(false)}>Peel them off</Stamp>
            <Stamp disabled>Disabled</Stamp>
            <StickerButton href="#wide">A link</StickerButton>
          </div>
          <div {...sx(styles.pressRow)}>
            {(['croissant', 'pancake', 'cupcake'] as const).map((id, index) => (
              <Sticker
                key={id}
                id={id}
                width={150}
                state={pressed ? 'down' : 'ghost'}
                decorative
                ref={(handle) => {
                  handles.current[index] = handle
                }}
              />
            ))}
          </div>
          <RuleRow title="A rule row." detail="A title, one line of detail, and a rule under them." />
          <RuleRow title="With a trailing mark." detail="Nothing is boxed." trailing={<Stamp>Stamp</Stamp>} />
        </div>
      </section>

      <Field as="section" tone="ink" minHeight="360px">
        <div {...sx(styles.inkPad)}>
          <Eyebrow on="ink">Field, ink</Eyebrow>
          <GiantFigure value={0} minCh={1} />
          <p {...sx(text.display, tone.cream)}>accounts, ads or trackers.</p>
          <RuleRow on="ink" title="Scans run on your iPhone." detail="The sticker cutter comes with the app." />
          <div {...sx(styles.buttons)}>
            <FieldTag on="ink">Field tag</FieldTag>
            <Stamp on="ink">Stamp</Stamp>
          </div>
        </div>
      </Field>

      <section {...sx(frame.paperSection)}>
        <div {...sx(frame.container, styles.stack)}>
          <SectionHead title="The day page, as a sheet." />
          <div {...sx(styles.buttons)}>
            <StickerButton
              onClick={() =>
                setScanLanded((list) => (list.length === 0 ? ['croissant'] : list.length === 1 ? ['croissant', 'latte'] : []))
              }
            >
              Land the next food
            </StickerButton>
          </div>
          <div {...sx(styles.sheets)}>
            <div {...sx(styles.sheet, styles.sheet380)}>
              <DayPage day={days.today} landed={scanLanded} layout="sheet" />
            </div>
            <div {...sx(styles.sheet, styles.sheet380)}>
              <DayPage day={days.today} landed={TODAY_START} layout="sheet" week={sampleWeek()} />
            </div>
            <div {...sx(styles.sheet, styles.sheet300)}>
              <DayPage day={days.yesterday} landed={days.yesterday.meals.flatMap((meal) => meal.foods)} layout="sheet" week={sampleWeek(new Date(), 'yesterday')} />
            </div>
            <div {...sx(styles.sheet, styles.sheet300)}>
              <DayPage day={days.twoDaysAgo} landed={days.twoDaysAgo.meals.flatMap((meal) => meal.foods)} layout="sheet" />
            </div>
            <PhoneFrame width={220} label="A phone frame">
              <DayPage day={days.today} landed={TODAY_START} layout="sheet" />
            </PhoneFrame>
          </div>
        </div>
      </section>

      <div id="wide">
        <DayPage day={days.todayFull} landed={landed} layout="wide">
          <SectionHead title="One big number." />
          <p {...sx(text.body, tone.muted, styles.gap)}>The wide layout. Use the first button at the top to stick foods on.</p>
        </DayPage>
      </div>
      <div {...sx(styles.spacer)} />
      <DayPage day={days.todayFull} landed={FOOD_ORDER} layout="wide" />
      <div {...sx(styles.spacer)} />

      <Field as="section" tone="tomato" minHeight="50svh">
        <div {...sx(styles.inkPad)}>
          <Eyebrow on="tomato">Coming soon to iPhone</Eyebrow>
          <GiantWord>Soon.</GiantWord>
        </div>
      </Field>
      <div {...sx(ground.paperDeep, styles.spacer)} />
      <Toast message={toast} />
    </main>
  )
}

const styles = stylex.create({
  eyebrowRow: { display: 'flex', alignItems: 'center', minHeight: '44px', marginTop: '12px' },
  gap: { marginTop: '12px' },
  buttons: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', marginTop: '20px' },
  edgeRow: { display: 'flex', alignItems: 'center', gap: 0 },
  stack: { display: 'flex', flexDirection: 'column', gap: '32px' },
  stateGrid: { display: 'flex', flexDirection: 'column', gap: '40px' },
  stateRow: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '16px' },
  stateCell: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '20px', margin: 0 },
  pressRow: { display: 'flex', flexWrap: 'wrap', gap: '24px', alignItems: 'center', minHeight: '160px' },
  inkPad: { paddingBlock: '64px', display: 'flex', flexDirection: 'column', gap: '24px' },
  sheets: { display: 'flex', flexWrap: 'wrap', gap: '32px', alignItems: 'flex-start' },
  sheet: { borderRadius: '28px', overflow: 'hidden', flexShrink: 0 },
  sheet380: { width: 'min(380px, 100%)', height: '760px' },
  sheet300: { width: '300px', height: '620px' },
  spacer: { height: '120px' },
})
