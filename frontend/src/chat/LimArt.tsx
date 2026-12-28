import { useId } from 'react'
import { useCharacter, type CharacterId } from './character'
import { ART, ART_VIEW } from './limArtShapes'
import type { LimMood } from './scene/limScene'

/** What a jelly wears or holds: behind the face, over the gel. */
const EXTRAS: Partial<Record<CharacterId, React.ReactNode>> = {
  soda: (
    <g fill="#fff">
      {[[88, 172, 3], [101, 182, 2], [146, 176, 2.6], [158, 162, 1.8], [136, 98, 2.2], [112, 88, 1.6], [150, 120, 1.7]].map(([x, y, r]) => (
        <circle key={x} cx={x} cy={y} r={r} opacity="0.75" />
      ))}
    </g>
  ),
  flan: (
    <g>
      <path d="M61 92C74 88 98 89 120 89S167 88 179 91C189 94 193 104 191 111C188 117 182 116 178 108C174 101 169 104 168 113C167 123 158 123 156 113C154 103 146 102 143 112C140 128 129 128 127 113C125 103 115 103 113 110C111 117 102 118 99 110C96 102 90 104 89 114C87 126 77 125 75 113C73 103 66 104 63 109C58 116 51 114 49 107C50 101 54 95 61 92Z" fill="#8E3F12" />
      <path d="M66 95C84 91 104 92 120 92" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.5" />
      <path d="M92 92C88 80 98 74 104 74C102 64 112 60 120 60S138 64 136 74C144 75 152 81 148 92C136 96 104 96 92 92Z" fill="#FFF8EA" />
      <path d="M104 75C112 80 128 80 136 75M96 88C108 93 132 93 144 88" fill="none" stroke="#EBCFA8" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M120 44C121 34 126 26 134 21" fill="none" stroke="#5E8A34" strokeWidth="3" strokeLinecap="round" />
      <circle cx="120" cy="52" r="13" fill="#E2263F" />
      <ellipse cx="115" cy="47" rx="4" ry="2.8" transform="rotate(-35 115 47)" fill="#fff" opacity="0.85" />
    </g>
  ),
  cub: (
    <g>
      {[76, 164].map((x) => (
        <ellipse key={x} cx={x} cy="69" rx="11" ry="11" fill="#FFB3BC" opacity="0.75" />
      ))}
      <ellipse cx="120" cy="121" rx="19" ry="12" fill="#F8F9E2" opacity="0.8" />
      <ellipse cx="120" cy="116" rx="5.4" ry="3.8" fill="#4A2A24" />
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse key={a} cx="88" cy="59.5" rx="5" ry="7" transform={`rotate(${a} 88 67)`} fill="#FFC6D8" />
      ))}
      <circle cx="88" cy="67" r="3.2" fill="#F6B93B" />
    </g>
  ),
  moon: <path d="M126 53A12 12 0 1 0 131 75A10 10 0 1 1 126 53Z" fill="#FFF0B8" />,
}

const mouths = (mood: LimMood, cat: boolean | undefined, ink: string) => {
  const line = { fill: 'none', stroke: ink, strokeWidth: 3.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  switch (mood) {
    case 'talking':
      return <path d="M-8 -2Q0 13 8 -2Z" {...line} fill={ink} />
    case 'happy':
      return (
        <g>
          <path d="M-11 -3Q0 17 11 -3Z" {...line} fill={ink} />
          <path d="M-5.5 5.5Q0 1.5 5.5 5.5Q0 10 -5.5 5.5Z" fill="#FF8FA8" />
        </g>
      )
    case 'thinking':
      return <ellipse cy="2" rx="3.6" ry="4.6" fill={ink} />
    case 'sad':
      return <path d="M-8 5Q0 -3 8 5" {...line} />
    default:
      return <path d={cat ? 'M-10 0Q-5 7 0 0Q5 7 10 0' : mood === 'typing' ? 'M-6 0Q0 5 6 0' : 'M-9 -1Q0 9 9 -1'} {...line} />
  }
}

/**
 * Lim as flat vector art: the first-paint stand-in for the live jelly, the whole mascot when WebGPU/WebGL2 is
 * missing, the avatar on replies, and the pictures in the character menu.
 */
export function LimArt({
  mood = 'idle',
  shadow = false,
  character,
  ...box
}: {
  mood?: LimMood
  shadow?: boolean
  /** The page's own jelly, unless one is named. */
  character?: CharacterId
  className?: string
  style?: React.CSSProperties
  onPointerDown?: () => void
}) {
  const uid = 'lim' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const page = useCharacter()
  const id = character ?? page
  const a = ART[id]
  const { eye, mouth, cheek } = a
  const [lx, ly] = mood === 'thinking' ? [-2, -3] : mood === 'sad' ? [0, 2.5] : mood === 'typing' ? [2, 1.5] : [0, 0]
  const low = a.box[3]
  return (
    <svg viewBox={ART_VIEW.join(' ')} {...box} style={{ overflow: 'visible', ...box.style }} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${uid}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={a.gel[0]} />
          <stop offset="1" stopColor={a.gel[1]} />
        </linearGradient>
        <radialGradient id={`${uid}e`} cx="0.42" cy="0.36" r="0.72">
          <stop offset="0.55" stopColor={a.edge} stopOpacity="0" />
          <stop offset="1" stopColor={a.edge} stopOpacity="0.62" />
        </radialGradient>
        <radialGradient id={`${uid}g`}>
          <stop offset="0" stopColor={a.belly} stopOpacity={a.clear ? 0.75 : 0.85} />
          <stop offset="1" stopColor={a.belly} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}i`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.35" stopColor={eye.dark} />
          <stop offset="1" stopColor={eye.light} />
        </linearGradient>
      </defs>
      {shadow && (
        <g>
          <ellipse cx="124" cy={low} rx={(a.box[2] - a.box[0]) * 0.46} ry="7" fill="#5B2D55" opacity="0.2" />
          <ellipse cx="130" cy={low} rx={(a.box[2] - a.box[0]) * 0.3} ry="4.5" fill={a.gel[1]} opacity="0.55" />
        </g>
      )}
      <path d={a.body} fill={`url(#${uid}b)`} opacity={a.clear ? 0.94 : 1} />
      <ellipse cx="122" cy={eye.y + 34} rx="60" ry="28" fill={`url(#${uid}g)`} />
      <path d={a.body} fill={`url(#${uid}e)`} />
      {EXTRAS[id]}
      <ellipse cx={a.shine[0]} cy={a.shine[1]} rx="15" ry="6.5" transform={`rotate(${a.shine[2]} ${a.shine[0]} ${a.shine[1]})`} fill="#fff" opacity="0.82" />
      {[-1, 1].map((s) => (
        <ellipse key={s} cx={120 + s * cheek.x} cy={cheek.y} rx={cheek.rx} ry={cheek.ry} fill={cheek.color} opacity={mood === 'happy' ? 0.62 : 0.4} />
      ))}
      {(mood === 'sad' || mood === 'thinking') &&
        [-1, 1].map((s) => (
          <path
            key={s} d={mood === 'sad' ? `M${-7 * s} -3L${7 * s} 3` : 'M-7 0H7'} transform={`translate(${120 + s * eye.x} ${eye.y - eye.ry - (mood === 'thinking' && s < 0 ? 11 : 7)}) scale(${s === 1 ? -1 : 1} 1)`}
            stroke={eye.dark} strokeWidth="3.4" strokeLinecap="round"
          />
        ))}
      {[-1, 1].map((s) => {
        const x = 120 + s * eye.x
        return mood === 'happy' ? (
          <path key={s} d={`M${x - eye.rx} ${eye.y + 3}Q${x} ${eye.y - eye.ry} ${x + eye.rx} ${eye.y + 3}`} fill="none" stroke={eye.dark} strokeWidth="4" strokeLinecap="round" />
        ) : (
          <g key={s} className="lim-art-eye" style={{ transformOrigin: `${x}px ${eye.y}px` }}>
            <ellipse cx={x + lx} cy={eye.y + ly} rx={eye.rx} ry={eye.ry} fill={`url(#${uid}i)`} />
            <ellipse cx={x + lx - eye.rx * 0.3} cy={eye.y + ly - eye.ry * 0.4} rx={eye.rx * 0.34} ry={eye.ry * 0.3} fill="#fff" />
            <circle cx={x + lx + eye.rx * 0.38} cy={eye.y + ly + eye.ry * 0.36} r={eye.rx * 0.17} fill="#fff" opacity="0.85" />
          </g>
        )
      })}
      <g transform={`translate(120 ${mouth.y}) scale(${mouth.k})`}>{mouths(mood, mouth.cat, eye.dark)}</g>
    </svg>
  )
}
