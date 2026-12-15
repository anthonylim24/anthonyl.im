import { memo } from "react"

// Decorative contours. Keep the same print for each trip and day at any size.
export const Postcard = memo(function Postcard({ seed, edition = 0 }: { seed: string; edition?: number }) {
  let bearing = edition * 37
  for (const char of seed) bearing = (bearing * 31 + char.charCodeAt(0)) % 360

  return (
    <svg aria-hidden className="orbit-art" viewBox="0 0 600 360" preserveAspectRatio="xMaxYMid slice" fill="none">
      <g transform={`translate(470 148) rotate(${bearing})`} stroke="#96b6ce">
        {Array.from({ length: 56 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${i * 1.15}) scale(${0.1 + i * 0.103})`}
            vectorEffect="non-scaling-stroke"
            strokeOpacity={i % 5 === 0 ? 0.38 : 0.16}
            d="M-96 12C-110-21-72-24-68-55S-28-116 8-84S37-51 84-49S154-6 106 27S65 36 47 77S-16 110-35 67S-85 48-96 12Z"
          />
        ))}
      </g>
    </svg>
  )
})
