import { useId } from 'react'

/**
 * The way in to the camera, as the app's `CameraDisc` (Widgets/WidgetStyle.swift): the bitten disc
 * (`BiteCut`, the same three scallops as foundation/BittenMark) in one flat colour, with the camera
 * cut out of it so the field shows through. Fills its box; the widget's edge crops it.
 */
export function CameraDisc({ fill = 'currentColor' }: { fill?: string }) {
  const maskId = useId()
  return (
    <svg width="100%" height="100%" viewBox="-1 -1 2 2" aria-hidden="true" focusable="false">
      <mask id={maskId} maskUnits="userSpaceOnUse" x="-1" y="-1" width="2" height="2">
        <circle cx="0" cy="0" r="1" fill="#fff" />
        {/* The bite: up and to the right. */}
        <circle cx="0.93" cy="-0.66" r="0.45" fill="#000" />
        <circle cx="0.5" cy="-1.06" r="0.37" fill="#000" />
        <circle cx="1.17" cy="-0.16" r="0.36" fill="#000" />
        {/* The camera: body, viewfinder hump, and the lens left standing as a ring. */}
        <rect x="-0.5" y="-0.15" width="0.76" height="0.54" rx="0.1" fill="#000" />
        <path d="M-0.3 -0.13 L-0.24 -0.25 H0 L0.06 -0.13 Z" fill="#000" stroke="#000" strokeWidth="0.04" strokeLinejoin="round" />
        <circle cx="-0.12" cy="0.13" r="0.17" fill="#fff" />
        <circle cx="-0.12" cy="0.13" r="0.105" fill="#000" />
      </mask>
      <rect x="-1" y="-1" width="2" height="2" fill={fill} mask={`url(#${maskId})`} />
    </svg>
  )
}
