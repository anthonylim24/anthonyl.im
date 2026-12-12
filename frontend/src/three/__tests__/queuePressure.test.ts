import { expect, it, vi } from 'vitest'
import { heroDensity, QueuePressure } from '../queuePressure'

it('does not queue more probes behind a stall or keep old results', async () => {
  let resolve = () => {}
  const onSubmittedWorkDone = vi.fn(() => new Promise<void>((done) => { resolve = done }))
  const pressure = new QueuePressure({ onSubmittedWorkDone })
  for (let i = 0; i < 60; i++) pressure.sample()
  expect(onSubmittedWorkDone).toHaveBeenCalledTimes(1)
  pressure.reset()
  resolve()
  await Promise.resolve()
  expect(pressure.median()).toBe(0)
  for (let i = 0; i < 5; i++) pressure.sample()
  expect(onSubmittedWorkDone).toHaveBeenCalledTimes(2)
  resolve()
  await Promise.resolve()
})

it('protects capped displays and recovers slowly within the original ceiling', () => {
  expect(heroDensity(1.75, 1.75, 33, 5, 0)).toBe(1.75)
  expect(heroDensity(1.75, 1.75, 33, 20, 0)).toBe(1.5)
  expect(heroDensity(1.5, 1.75, 125, 118, 0)).toBe(1.25)
  expect(heroDensity(1, 1.75, 33, 20, 0)).toBe(1)
  expect(heroDensity(1.5, 1.75, 16, 5, 5)).toBe(1.5)
  expect(heroDensity(1.5, 1.75, 16, 5, 6)).toBe(1.625)
  expect(heroDensity(1.5, 1.5, 16, 5, 6)).toBe(1.5)
})
