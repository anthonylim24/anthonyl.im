/** The app's mark on the web: Nib's face, looking out. The same drawing is the favicon. */
export function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M27 15c-6 1-9-5-5-8 2-2 5-1 6 1 0-5 9-6 10-1 4-2 9 2 6 6-1 2-4 3-7 2Z" fill="#E9633F" />
      <path d="M32 12c4 0 6 3 10 6 9 6 16 14 16 25 0 13-10 19-26 19S6 56 6 43c0-11 7-19 16-25 4-3 6-6 10-6Z" fill="#F6A03F" />
      <path d="M32 12c4 0 6 3 10 6 4 2.5 7 5.5 10 9-6-2-11-4-14-8 0 3 1 5 2 7-4-1-7-4-8-8-1 4-4 7-8 8 1-2 2-4 2-7-3 4-8 6-14 8 3-3.5 6-6.5 10-9 4-3 6-6 10-6Z" fill="#EC7440" />
      <path d="M32 26c12 0 19 7 19 17 0 9-5 16-19 16s-19-7-19-16c0-10 7-17 19-17Z" fill="#FFEBCB" />
      <circle cx="17.5" cy="45.5" r="4.3" fill="#F4937F" />
      <circle cx="46.5" cy="45.5" r="4.3" fill="#F4937F" />
      <ellipse cx="22.5" cy="39.5" rx="3.3" ry="4.4" fill="#2A1610" />
      <ellipse cx="41.5" cy="39.5" rx="3.3" ry="4.4" fill="#2A1610" />
      <circle cx="21.5" cy="37.8" r="1.2" fill="#fff" />
      <circle cx="40.5" cy="37.8" r="1.2" fill="#fff" />
      <path d="M28.5 43c1 3.2 6 3.2 7 0" fill="none" stroke="#3B1D13" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}
