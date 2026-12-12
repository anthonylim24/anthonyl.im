import { useState } from 'react'
import { MessageCircle, Gamepad2, type LucideIcon } from 'lucide-react'
import { sx } from '@/styles/merge'
import { chatbot as s } from '@/styles/chatbot.stylex'
import type { Stunt } from './eggs'
import { SUGGESTIONS } from './suggestions'
import { TOY_ART } from './toyArt'

const tints = [s.chip3, s.chip1, s.chip4, s.chip2, s.chip1, s.chip3]
const stickers = ['star', 'crystal', 'heart', 'rocket', 'lantern', 'robot']
const acts = [
  ['Backflip', 'rocket', 'flip'],
  ['Ball pit', 'gumball', 'pit'],
  ['Send love', 'heart', 'love'],
  ['Take a nap', 'pillow', 'sleep'],
  ['Twirl', 'spinning top', 'spin'],
  ['Confetti', 'party hat', 'party'],
] as const

function Sticker({ name, fallback: Icon }: { name: string; fallback: LucideIcon }) {
  const [failed, setFailed] = useState(false)
  const art = TOY_ART[name]
  if (!art || failed) return <Icon aria-hidden="true" {...sx(s.stickerArt, s.stickerFallback)} />
  return (
    <img alt="" draggable={false} width="54" height="54" src={art.still} onError={() => setFailed(true)} {...sx(s.stickerArt)} />
  )
}

type Props = {
  ask(text: string): void
  look(button: HTMLElement): void
  play?: (kind: Stunt, label: string) => void
}

/** Keep the conversation and the stage controls separate. A trick never sends a prompt. */
export function Starter({ ask, look, play }: Props) {
  const [perform, setPerform] = useState(false)
  const playing = perform && !!play
  const cards = playing ? acts.map(([label, art, kind]) => ({ text: label, short: label, art, kind, Icon: Gamepad2 }))
    : SUGGESTIONS.map(({ text, short, Icon }, i) => ({ text, short, Icon, art: stickers[i], kind: undefined }))
  return (
    <div {...sx(s.empty)}>
      <div {...sx(s.welcome)}>
        <h2 {...sx(s.hello)}>Hi, I'm <span {...sx(s.helloAccent)}>Lim!</span></h2>
        <p {...sx(s.intro)}>{playing ? 'Pick a trick and watch me move. No message needed.' : 'Ask me about Anthony or bring a question of your own.'}</p>
      </div>
      {play ? (
        <div role="group" aria-label="Choose an activity" {...sx(s.activities)}>
          <button type="button" aria-pressed={!playing} onClick={() => setPerform(false)} {...sx(s.activity, !playing && s.chosen)}>
            <MessageCircle size={17} aria-hidden="true" /> Ask Lim
          </button>
          <button type="button" aria-pressed={playing} onClick={() => setPerform(true)} {...sx(s.activity, playing && s.chosen)}>
            <Gamepad2 size={19} aria-hidden="true" /> Show tricks
          </button>
        </div>
      ) : (
        <p {...sx(s.promptHeading)}>Ask about Anthony</p>
      )}
      <div role="group" aria-label={playing ? 'Tricks' : 'Conversation starters'} {...sx(s.stickers)}>
        {cards.map(({ text, short, art, kind, Icon }, i) => {
          return (
            <button
              key={text}
              type="button"
              aria-label={kind ? text : `${text} ${short}`}
              onClick={() => kind ? play?.(kind, text) : ask(text)}
              onPointerEnter={(event) => look(event.currentTarget)}
              onFocus={(event) => look(event.currentTarget)}
              {...sx(s.sticker, tints[i % tints.length])}
            >
              <Sticker name={art} fallback={Icon} />
              {kind ? text : <><span {...sx(s.long)}>{text}</span><span {...sx(s.short)}>{short}</span></>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
