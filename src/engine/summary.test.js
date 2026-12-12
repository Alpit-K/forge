import { describe, it, expect } from 'vitest'
import { finishRows, previousSession } from './summary.js'
import { seedPlan } from '../lib/seed.js'

const slot = (exerciseId, overrides = {}) => ({
  exerciseId,
  sets: 3,
  repsMin: 8,
  repsMax: 12,
  restSec: 120,
  incrementKg: null,
  ...overrides,
})

const set = (reps, weightKg = 60, done = true) => ({ reps, weightKg, done })

function log(idx, entries, extra = {}) {
  return {
    id: `w${idx}`,
    startedAt: `2026-01-0${idx + 1}T06:00:00.000Z`,
    finishedAt: `2026-01-0${idx + 1}T07:00:00.000Z`,
    blockIndex: 0,
    sessionIndex: idx,
    rotationIndex: 0,
    templateName: 'Day A',
    entries,
    ...extra,
  }
}

const entry = (exerciseId, sets, swappedFrom = null) => ({ exerciseId, swappedFrom, sets })

const rotation = [
  { name: 'Day A', exercises: [slot('0043')] },
  { name: 'Day B', exercises: [slot('0085', { repsMax: 15 })] },
]

const state = (workouts, swaps = {}) => ({ plan: { ...seedPlan, rotation }, workouts, swaps, customEx: [] })

describe('previousSession', () => {
  it('finds the same day by its slot, whatever it was called then', () => {
    const before = log(0, [entry('0043', [set(8)])], { templateName: 'Old name' })
    const today = log(1, [entry('0043', [set(8)])])
    expect(previousSession([before, today], today, 2).templateName).toBe('Old name')
  })

  it('does not match another day that shares the name', () => {
    const other = log(0, [entry('0085', [set(8)])], { rotationIndex: 1 })
    const today = log(1, [entry('0043', [set(8)])])
    expect(previousSession([other, today], today, 2)).toBeNull()
  })

  it('reads a log from before the picker by its session number', () => {
    const before = log(2, [entry('0043', [set(8, 50), set(8, 50)])], { rotationIndex: undefined })
    const today = log(3, [entry('0043', [set(8)])])
    expect(previousSession([before, today], today, 2)).toEqual({ templateName: 'Day A', minutes: 60, sets: 2, volume: 800 })
  })

  it('gives a custom workout none', () => {
    const before = log(0, [entry('0043', [set(8)])])
    const today = log(1, [entry('0043', [set(8)])], { freeform: true, rotationIndex: null })
    expect(previousSession([before, today], today, 2)).toBeNull()
  })
})

describe('finishRows', () => {
  it("states the change to the slot's next target", () => {
    const today = log(0, [entry('0043', [set(12), set(12), set(12)])])
    const [row] = finishRows(state([today]), today)
    expect(row.target.weightKg).toBe(62.5)
    expect(row.change).toBe(2.5)
  })

  it('gives a swapped slot no change and names what it stood in for', () => {
    const today = log(0, [entry('0739', [set(10, 40), set(10, 40), set(10, 40)], '0043')])
    const [row] = finishRows(state([today]), today)
    expect(row.exerciseId).toBe('0739')
    expect(row.inPlaceOf).toBe('0043')
    expect(row.change).toBeNull()
  })

  it('pads a prescribed set removed mid-session as not done', () => {
    const today = log(0, [entry('0043', [set(12), set(12)])])
    expect(finishRows(state([today]), today)[0].sets).toHaveLength(3)
  })

  it("takes a custom workout's rep window from the exercise's slot, else the default", () => {
    const today = log(0, [entry('0085', [set(10)]), entry('0200', [set(10)])], { freeform: true, rotationIndex: null })
    expect(finishRows(state([today]), today).map((r) => r.repsMax)).toEqual([15, 12])
  })
})
