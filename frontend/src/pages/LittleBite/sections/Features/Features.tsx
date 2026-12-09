import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { FEATURES, SECTION_IDS } from '../../foundation/content'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'

/** Placeholder: the section's box, id and title. Its owner replaces this file. */
export function Features() {
  const id = SECTION_IDS.features
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.reserve)}>
      <div {...sx(frame.container)}>
        <SectionHead id={`${id}-title`} title={FEATURES.title} />
      </div>
    </section>
  )
}

const styles = stylex.create({
  reserve: { minHeight: '60svh' },
})
