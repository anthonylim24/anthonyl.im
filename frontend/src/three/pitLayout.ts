/**
 * Where the ball pit's frame (`swarmHost.ts`) keeps each part, apart from the simulation so the scene can read a
 * frame without loading it. Per colour, `slots` matrices (16 floats) then `slots` tints (3 floats); then one
 * shadow matrix per ball. Ball i is colour `i % colours`, slot `floor(i / colours)`.
 */
export const pitLayout = (cap: number, colours: number) => {
  const slots = Math.ceil(cap / colours)
  const per = slots * 19
  return { slots, matrices: (c: number) => c * per, tints: (c: number) => c * per + slots * 16, shadows: colours * per, length: colours * per + cap * 16 }
}

/** Balls of colour c among the first `count`. */
export const pitCountOf = (count: number, colours: number, c: number) => Math.max(0, Math.ceil((count - c) / colours))
