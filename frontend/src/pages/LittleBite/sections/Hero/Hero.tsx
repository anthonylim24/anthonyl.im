import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { HERO, SECTION_IDS } from '../../foundation/content'
import { Field } from '../../foundation/Field'
import { Eyebrow } from '../../foundation/Type'
import { text, tone } from '../../foundation/type.stylex'

/** Placeholder: the hero's field at its final height, with the name. Its owner replaces this file. */
export function Hero() {
  const id = SECTION_IDS.hero
  return (
    <Field as="header" tone="tomato" id={id} aria-labelledby={`${id}-title`} minHeight="max(78svh, 600px)">
      <div {...sx(styles.eyebrowRow)}>
        <Eyebrow on="tomato">{HERO.eyebrow}</Eyebrow>
      </div>
      <h1 id={`${id}-title`} aria-label={HERO.wordmarkLabel} {...sx(text.wordmark, tone.cream)}>
        {HERO.wordmark}
      </h1>
      <p {...sx(text.display, tone.cream, styles.subtitle)}>{HERO.subtitle}</p>
    </Field>
  )
}

const styles = stylex.create({
  eyebrowRow: { display: 'flex', alignItems: 'center', minHeight: '44px' },
  subtitle: { marginTop: '16px' },
})
