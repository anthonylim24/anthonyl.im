import { useEffect } from 'react'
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
    <>
      <Scan />
      <Features />
      <StickItOn />
      <Privacy />
      <PageTurn />
      <Widgets />
      <Streak />
      <Closing />
    </>
  )
}
