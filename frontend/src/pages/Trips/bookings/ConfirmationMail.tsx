import { useId } from "react"

/** The ticket slides into the envelope when a file is held over the drop area. */
export function ConfirmationMail() {
  const id = useId()
  return (
    <svg className="orbit-mail" aria-hidden viewBox="0 0 480 156" fill="none">
      <defs>
        <linearGradient id={id + "paper"} x2="0.2" y2="1">
          <stop stopColor="#fffbef" />
          <stop offset="1" stopColor="#dfcdb8" />
        </linearGradient>
        <linearGradient id={id + "fold"} x2="0.3" y2="1">
          <stop stopColor="#80a2c6" />
          <stop offset="1" stopColor="#43658e" />
        </linearGradient>
      </defs>
      <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <path strokeDasharray="3 6" d="M-12 104C49 49 102 67 100 93C98 111 66 113 70 92C77 56 154 27 213 92M276 103C326 149 380 99 413 64S476 22 495 32" />
        <circle cx="138" cy="61" r="4" />
        <circle cx="138" cy="61" r="9" opacity=".4" />
      </g>
      <g transform="rotate(-7 240 92)">
        <path d="M178 68L232 27Q240 21 248 27L302 68V136H178Z" fill="#385878" stroke="#8eaac9" />
        <path d="M178 68L240 39L302 68V136H178Z" fill="#1e3654" />
        <g className="orbit-mail-ticket">
          <g transform="rotate(17 240 78)">
            <rect x="190" y="19" width="111" height="78" rx="6" fill="#ffba81" />
            <path d="M190 36H301V97H190Z" fill={`url(#${id}paper)`} />
            <path d="M270 19V95" stroke="#745f55" strokeDasharray="2 3" />
            <path d="M201 27H239M280 27H291" stroke="#733d26" strokeWidth="3" />
            <path d="M201 48H224M201 55H235M201 62H218" stroke="#637183" strokeWidth="3" />
            <path d="M277 45H294M277 48H294M277 53H294M277 55H294M277 61H294M277 66H294M277 69H294" stroke="#273950" strokeWidth="1.5" />
            <path d="M246 58L239 51L241 50L249 54L255 48Q259 45 260 48L253 57L257 66L255 68L248 61L243 65L240 63Z" fill="#273950" />
          </g>
        </g>
        <path d="M178 68L248 112L300 140H184Q178 140 178 134Z" fill={`url(#${id}fold)`} stroke="#90aed1" />
        <path d="M302 68L189 140H296Q302 140 302 134Z" fill="#587ba3" stroke="#96b5d6" />
        <path d="M179 137L232 99Q240 94 248 99L301 137Q300 141 294 141H186Q181 141 179 137Z" fill={`url(#${id}fold)`} stroke="#9bb7d6" />
        <path d="M186 134H294" stroke="#ffdeb2" strokeWidth="3" strokeDasharray="6 6" />
      </g>
      <g transform="translate(336 53) rotate(14)" stroke="currentColor" strokeWidth="1.3">
        <circle r="22" />
        <circle r="18" strokeDasharray="1 3" />
        <circle r="11" />
        <ellipse rx="5" ry="11" />
        <path d="M-11 0H11M20 -7q8 4 16 0t16 0M20 0q8 4 16 0t16 0M20 7q8 4 16 0t16 0" />
      </g>
    </svg>
  )
}
