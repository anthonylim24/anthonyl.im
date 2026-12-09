import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { PAGE_TURN, SECTION_IDS } from '../../foundation/content'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'

/** Placeholder: the section's box, id and title. Its owner replaces this file. */
export function PageTurn() {
  const id = SECTION_IDS.pageTurn
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.reserve)}>
      <div {...sx(frame.container)}>
        <SectionHead id={`${id}-title`} title={PAGE_TURN.title} />
      </div>
    </section>
  )
}

const styles = stylex.create({
  reserve: { minHeight: '100svh' },
})
