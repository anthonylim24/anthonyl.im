import { useId } from 'react'
import { sx } from '@/styles/merge'

// The paper painting breathes from the same --bf-amp as the wash and
// progress stroke. The paws stay planted while the chest lifts the head.
export function PaperCat() {
  const id = useId()
  return (
    <svg aria-hidden="true" viewBox="0 0 200 200" {...sx('bf-paper-cat')}>
      <defs>
        <radialGradient id={id} cx=".44" cy=".43" r=".61">
          <stop stopColor="var(--bf-cat-paper)" />
          <stop offset=".7" stopColor="var(--bf-glaze)" />
          <stop offset="1" stopColor="var(--bf-mass)" />
        </radialGradient>
      </defs>
      <g fill={`url(#${id})`} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6">
        <ellipse cx="101" cy="161" rx="43" ry="5" fill="currentColor" stroke="none" opacity=".16" />
        <g {...sx('bf-cat-chest')}>
          <path d="M100 86C74 86 61 128 66 145Q70 164 100 160Q137 164 135 136C132 106 113 85 100 86Z" />
          <path d="m69 118 11 6-13 2m0 5 9 4-10 1m63-19-11 7 13 1m2 5-9 5 10 1" fill="currentColor" opacity=".32" />
        </g>
        <g {...sx('bf-cat-head')}>
          <path d="M69 61 71 39 86 51Q99 46 114 51L129 39 131 62C151 98 113 104 100 103S52 97 69 61Z" />
          <path d="m74 46 8 7-9 5Zm52 0-8 7 9 5Z" fill="#df969a" stroke="none" />
          <path d="M91 50q0 6 3 8m6-9v10m9-9q0 6-3 8" strokeWidth="3" opacity=".52" />
          <g fill="none" strokeWidth="2.6">
            <path d="M78 73q6 7 12 0m20 0q6 7 12 0" />
            <path d="M94 86q3 4 6 0 3 4 6 0" strokeWidth="1.6" />
          </g>
          <path d="M96 81q4-2 8 0l-4 4Z" stroke="none" fill="#d65b6b" />
          {[-1, 1].map(side => (
            <g key={side} transform={`translate(100 0) scale(${side} 1)`}>
              <ellipse cx="19" cy="82" rx="7" ry="4" fill="#f49591" opacity=".48" stroke="none" />
              <path d="M17 83q12-5 21-3m-20 5q13-2 21 1m-22 1q11 1 19 5" fill="none" strokeWidth="1" />
            </g>
          ))}
        </g>
        <ellipse cx="89" cy="155" rx="10" ry="6" />
        <ellipse cx="112" cy="155" rx="10" ry="6" />
        <path d="M125 153Q157 160 146 132" stroke="var(--bf-mass)" strokeWidth="10" fill="none" />
        <path d="M126 151Q153 158 144 132" stroke="var(--bf-glaze)" strokeWidth="5" fill="none" />
      </g>
    </svg>
  )
}
