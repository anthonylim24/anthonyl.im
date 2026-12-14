export const tastes = ["Late starts", "Early mornings", "Slow travel", "Full days", "Architecture", "Cafés", "Local food", "Art", "Nature", "Photography", "Quiet places", "Public transit"]

export function readTastes(user: string | null): string[] {
  if (!user) return []
  try {
    const raw: unknown = JSON.parse(localStorage.getItem("orbit-tastes:"+user) || "[]")
    return Array.isArray(raw) ? tastes.filter(taste => raw.includes(taste)) : []
  } catch {
    return []
  }
}

export function personalize(prompt: string, user: string | null) {
  const selected = readTastes(user)
  if (!selected.length) return prompt
  const tailored = prompt+"\n\nTravel preferences when relevant: "+selected.join(", ")+". Explain why suggestions fit and flag unverified details."
  return tailored.length <= 2000 ? tailored : prompt
}
