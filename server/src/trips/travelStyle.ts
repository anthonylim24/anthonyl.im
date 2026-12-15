// Shared with the client. Only these labels can become prompt context.
export const tastes = [
  "Late starts", "Early mornings", "Slow travel", "Full days",
  "Architecture", "Cafés", "Local food", "Art", "Nature", "Photography", "Quiet places", "Public transit",
] as const

export function validStyle(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > tastes.length || new Set(value).size !== value.length) return false
  return value.every(t => tastes.includes(t)) && ![0, 2].some(i => value.includes(tastes[i]) && value.includes(tastes[i+1]))
}
