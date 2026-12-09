import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { CLOSING, SECTION_IDS } from '../../foundation/content'
import { Field } from '../../foundation/Field'
import { Eyebrow, GiantWord } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/** Placeholder: the closing field and its word. Its owner replaces this file. */
export function Closing() {
  const id = SECTION_IDS.closing
  return (
    <Field as="section" tone="tomato" id={id} aria-labelledby={`${id}-title`} minHeight="72svh">
      <div {...sx(styles.pad)}>
        <Eyebrow on="tomato">{CLOSING.eyebrow}</Eyebrow>
        <GiantWord as="h2" id={`${id}-title`}>
          {CLOSING.word}
        </GiantWord>
        <p {...sx(text.body, tone.onTomato, styles.body)}>{CLOSING.body}</p>
      </div>
    </Field>
  )
}

const styles = stylex.create({
  pad: { paddingBlock: 'clamp(72px, 10vw, 160px)', display: 'flex', flexDirection: 'column', gap: '24px' },
  body: { margin: 0 },
})
