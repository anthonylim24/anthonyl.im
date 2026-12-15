import { useId, type JSX } from 'react'

/**
 * The bitten-sticker mark, flat: the app icon's disc with its three bites and no tile
 * (the favicon's geometry, `public/favicon-littlebite.svg`). Decorative unless `title` is given.
 */
export function BittenMark(p: { size: number | string; fill?: string; title?: string }): JSX.Element {
  const maskId = useId()
  return (
    <svg
      width={p.size}
      height={p.size}
      viewBox="10 12 42 42"
      role={p.title ? 'img' : undefined}
      aria-label={p.title}
      aria-hidden={p.title ? undefined : true}
      focusable="false"
    >
      <mask id={maskId} maskUnits="userSpaceOnUse" x="10" y="12" width="42" height="42">
        <circle cx="31" cy="33" r="21" fill="#fff" />
        <circle cx="50.5" cy="19.1" r="9.5" fill="#000" />
        <circle cx="41.5" cy="10.7" r="7.8" fill="#000" />
        <circle cx="55.6" cy="29.6" r="7.6" fill="#000" />
        <ellipse cx="23.5" cy="31" rx="2.1" ry="3.4" fill="black" />
        <ellipse cx="34.5" cy="31" rx="2.1" ry="3.4" fill="black" />
        <path d="M21 39Q29 48 38 38" fill="none" stroke="black" strokeWidth="3.1" strokeLinecap="round" />
      </mask>
      <rect x="10" y="12" width="42" height="42" fill={p.fill ?? 'currentColor'} mask={`url(#${maskId})`} />
    </svg>
  )
}
