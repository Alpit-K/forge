import { describe, it, expect } from 'vitest'
import { nextTarget, resolveTarget, stallFor, targetAfterSession } from './target.js'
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

function workout(exerciseId, sets, idx = 0, extra = {}) {
  return {
    id: `w${idx}`,
    startedAt: `2026-01-0${idx + 1}T06:00:00.000Z`,
    finishedAt: `2026-01-0${idx + 1}T07:00:00.000Z`,
    blockIndex: 0,
    sessionIndex: idx,
    templateName: 's',
    entries: [{ exerciseId, swappedFrom: null, sets }],
    ...extra,
  }
}

const asExtra = { freeform: true, extra: true, rotationIndex: null }

function state({ workouts = [], rotation = [{ name: 's', exercises: [slot('0043')] }], swaps = {} } = {}) {
  return { plan: { ...seedPlan, rotation }, workouts, swaps, customEx: [] }
}

function active(exerciseId, performed, extra = {}) {
  return {
    id: 'live',
    startedAt: '2026-01-09T06:00:00.000Z',
    blockIndex: 0,
    sessionIndex: 8,
    rotationIndex: 0,
    templateName: 's',
    exercises: [{ exerciseId, swappedFrom: null, sets: 3, repsMin: 8, repsMax: 12, increment: 2.5, performed }],
    ...extra,
  }
}

const PRESCRIPTION = { sets: 3, repsMin: 8, repsMax: 12 }

describe('the step a target moves by', () => {
  // The same lift on two days, each with its own override.
  const rotation = [
    { name: 'a', exercises: [slot('0043', { incrementKg: 1 })] },
    { name: 'b', exercises: [slot('0043', { incrementKg: 4 })] },
  ]

  it('is the override of the day being trained', () => {
    expect(nextTarget('0043', state({ rotation }), 1).increment).toBe(4)
  })

  it("is the lift's first slot when no day is named", () => {
    expect(resolveTarget(state({ rotation }), '0043', PRESCRIPTION).increment).toBe(1)
  })
})

describe('the evidence a target reads', () => {
  it('drops an extra session for a planned lift, whoever asks', () => {
    const workouts = [workout('0043', [set(8), set(8), set(8)], 0), workout('0043', [set(12, 40), set(12, 40), set(12, 40)], 1, asExtra)]
    expect(resolveTarget(state({ workouts }), '0043', PRESCRIPTION).weightKg).toBe(60)
  })

  it('keeps extra sessions for an exercise in no plan slot', () => {
    const workouts = [workout('0200', [set(8, 20), set(8, 20), set(8, 20)], 0, asExtra)]
    const t = resolveTarget(state({ workouts }), '0200', PRESCRIPTION)
    expect(t.kind).toBe('hold')
    expect(t.weightKg).toBe(20)
  })
})

describe('the target after the session under way', () => {
  it("counts today's sets as the latest session", () => {
    const t = targetAfterSession(state(), active('0043', [set(12), set(12), set(12)]), '0043')
    expect(t.kind).toBe('advance')
    expect(t.weightKg).toBe(62.5)
  })

  it('moves no planned lift from an extra session', () => {
    const workouts = [workout('0043', [set(8), set(8), set(8)], 0)]
    const live = active('0043', [set(12, 40), set(12, 40), set(12, 40)], asExtra)
    expect(targetAfterSession(state({ workouts }), live, '0043').weightKg).toBe(60)
  })
})

describe('stallFor', () => {
  const flat = (n) => Array.from({ length: n }, (_, i) => workout('0043', [set(8), set(8), set(8)], i))

  it('names the weight after four sessions with no gain', () => {
    expect(stallFor(state({ workouts: flat(4) }), '0043', PRESCRIPTION)).toBe(60)
  })

  it('says nothing with fewer than four', () => {
    expect(stallFor(state({ workouts: flat(3) }), '0043', PRESCRIPTION)).toBeNull()
  })

  // Read as evidence, the extra session's rep growth would clear the stall.
  it('ignores extra sessions for a planned lift', () => {
    const workouts = [...flat(4), workout('0043', [set(12), set(12), set(12)], 4, asExtra)]
    expect(stallFor(state({ workouts }), '0043', PRESCRIPTION)).toBe(60)
  })
})
