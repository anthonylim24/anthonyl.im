import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { SCAN, SECTION_IDS } from '../../foundation/content'
import { frame } from '../../foundation/tokens.stylex'
import { SectionHead } from '../../foundation/Type'

/** Placeholder: the section's box, id and title. Its owner replaces this file. */
export function Scan() {
  const id = SECTION_IDS.scan
  return (
    <section id={id} aria-labelledby={`${id}-title`} {...sx(frame.paperSection, styles.reserve)}>
      <div {...sx(frame.container)}>
        <SectionHead id={`${id}-title`} title={SCAN.title} />
      </div>
    </section>
  )
}

const styles = stylex.create({
  reserve: { minHeight: '320svh' },
})
