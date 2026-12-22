export const BREATH_PHASES = {
  INHALE: 'inhale',
  DEEP_INHALE: 'deep_inhale',
  HOLD_IN: 'hold_in',
  EXHALE: 'exhale',
  HOLD_OUT: 'hold_out',
  REST: 'rest',
} as const

export type BreathPhase = typeof BREATH_PHASES[keyof typeof BREATH_PHASES]

export const PHASE_LABELS: Record<BreathPhase, string> = {
  [BREATH_PHASES.INHALE]: 'Breathe In',
  [BREATH_PHASES.DEEP_INHALE]: 'Sip In',
  [BREATH_PHASES.HOLD_IN]: 'Hold',
  [BREATH_PHASES.EXHALE]: 'Breathe Out',
  [BREATH_PHASES.HOLD_OUT]: 'Hold',
  [BREATH_PHASES.REST]: 'Rest',
}

export const TECHNIQUE_IDS = {
  CO2_TOLERANCE: 'co2_tolerance',
  BOX_BREATHING: 'box_breathing',
  POWER_BREATHING: 'power_breathing',
  CYCLIC_SIGHING: 'cyclic_sighing',
  RESONANCE_BREATHING: 'resonance_breathing',
  DIAPHRAGMATIC_BREATHING: 'diaphragmatic_breathing',
  EXTENDED_EXHALE: 'extended_exhale',
  FOUR_SEVEN_EIGHT: 'four_seven_eight',
  PURSED_LIP_RECOVERY: 'pursed_lip_recovery',
} as const

export type TechniqueId = typeof TECHNIQUE_IDS[keyof typeof TECHNIQUE_IDS]

export const STORAGE_KEYS = {
  SESSION_HISTORY: 'breathwork-session-history',
  USER_PREFERENCES: 'breathwork-user-preferences',
  GAMIFICATION: 'breathwork-gamification',
  /** The XP each session earned, apart from `GAMIFICATION`, which versions from before it rewrite whole (`stores/gamificationStore.ts`). */
  SESSION_XP: 'breathwork-session-xp',
  SETTINGS: 'breathwork-settings',
  PRACTICE: 'breathwork-practice',
  /** Cloud-sync bookkeeping (`lib/cloudSync/meta.ts`); deliberately not exported with the data. */
  SYNC_META: 'breathwork-sync',
}

export const BREATHFLOW_STORAGE_KEYS = [
  STORAGE_KEYS.SESSION_HISTORY,
  STORAGE_KEYS.GAMIFICATION,
  STORAGE_KEYS.SESSION_XP,
  STORAGE_KEYS.SETTINGS,
  STORAGE_KEYS.PRACTICE,
] as const

/** Session storage: where a Little Bite visitor was, for the browser's Back button. */
export const LITTLEBITE_VISIT_KEY = 'littlebite-visit'
