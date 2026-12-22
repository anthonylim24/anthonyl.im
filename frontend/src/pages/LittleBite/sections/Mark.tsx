/** The app's mark on the web: Nib's face, looking out. The same drawing is the favicon. */
export function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M9 20C6 8 14 3 21 11l22 0C50 3 58 8 55 20c5 8 6 17 3 25-4 10-14 14-26 14S10 55 6 45C3 37 4 28 9 20Z" fill="#F29A4A" />
      <path d="M13 17c-1-6 2-9 6-5zM51 17c1-6-2-9-6-5z" fill="#F6B8B0" />
      <path d="M32 20c4 0 5 5 8 7 6 4 9 11 7 18-2 8-8 11-15 11s-13-3-15-11c-2-7 1-14 7-18 3-2 4-7 8-7Z" fill="#FFF6E6" />
      <circle cx="21.5" cy="31" r="7.4" fill="#fff" />
      <circle cx="42.5" cy="31" r="7.4" fill="#fff" />
      <circle cx="22" cy="31.3" r="6.2" fill="#23140F" />
      <circle cx="42" cy="31.3" r="6.2" fill="#23140F" />
      <circle cx="19.9" cy="28.8" r="2.2" fill="#fff" />
      <circle cx="39.9" cy="28.8" r="2.2" fill="#fff" />
      <ellipse cx="32" cy="38.5" rx="3.3" ry="2.5" fill="#3B2020" />
      <path d="M32 41v2.500M26 44c2 3.500 5 2.500 6-.3 1 2.800 4 3.800 6 .3" fill="none" stroke="#3B2020" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
