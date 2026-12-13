import { useEffect } from 'react'
import * as stylex from '@stylexjs/stylex'
import { sx } from '@/styles/merge'
import { Wave } from './foundation/Wave'
import { ground } from './foundation/tokens.stylex'
import { Closing } from './sections/Closing/Closing'
import { Features } from './sections/Features/Features'
import { PageTurn } from './sections/PageTurn/PageTurn'
import { Privacy } from './sections/Privacy/Privacy'
import { Scan } from './sections/Scan/Scan'
import { StickItOn } from './sections/StickItOn/StickItOn'
import { Streak } from './sections/Streak/Streak'
import { Widgets } from './sections/Widgets/Widgets'

export default function LittleBiteBelowFold() {
  useEffect(() => {
    const hash = window.location.hash.slice(1)
    if (!hash) return
    let id = hash
    try {
      id = decodeURIComponent(hash)
    } catch {
      /* malformed percent-encoding: fall back to raw hash */
    }
    document.getElementById(id)?.scrollIntoView()
  }, [])

  return (
    <div {...sx(ground.paper)}>
      <div {...sx(styles.breakfast)}><Scan /></div>
      <Wave from="breakfast" to="lunch" flip />
      <div {...sx(styles.lunch)}><Features /></div>
      <Wave from="lunch" to="accent" />
      <StickItOn />
      <Wave from="paper" to="ink-field" flip />
      <Privacy />
      <Wave from="ink-field" to="dinner" />
      <div {...sx(styles.dinner)}><PageTurn /></div>
      <Wave from="dinner" to="snack" flip />
      <div {...sx(styles.snack)}><Widgets /></div>
      <Wave from="snack" to="paper" />
      <Streak />
      <Wave from="paper" to="accent" flip />
      <Closing />
    </div>
  )
}

const styles = stylex.create({
  breakfast: { backgroundColor: 'var(--lb-breakfast)' },
  lunch: { backgroundColor: 'var(--lb-lunch)' },
  dinner: { backgroundColor: 'var(--lb-dinner)' },
  snack: { backgroundColor: 'var(--lb-snack)' },
})
