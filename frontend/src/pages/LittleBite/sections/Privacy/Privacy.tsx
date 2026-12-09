import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PRIVACY, SECTION_IDS } from '../../foundation/content'
import { Field } from '../../foundation/Field'
import { Eyebrow, GiantFigure } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/** Placeholder: the ink field, its figure and its line. Its owner replaces this file. */
export function Privacy() {
  const id = SECTION_IDS.privacy
  return (
    <Field as="section" tone="ink" id={id} aria-labelledby={`${id}-title`} minHeight="80svh">
      <div {...sx(styles.pad)}>
        <Eyebrow on="ink">{PRIVACY.eyebrow}</Eyebrow>
        <h2 id={`${id}-title`} {...sx(styles.head)}>
          <GiantFigure value={PRIVACY.figure} minCh={1} />
          <span {...sx(text.display, tone.cream, styles.line)}>{PRIVACY.line}</span>
        </h2>
      </div>
    </Field>
  )
}

const styles = stylex.create({
  pad: { paddingBlock: 'clamp(96px, 12vw, 180px)' },
  head: { margin: 0, marginTop: '24px' },
  line: { display: 'block', marginTop: '16px' },
})
