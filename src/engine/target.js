// What an exercise should be next, from stored state. The progression decision lives in
// progression.js (targetFor and stepAfter beneath it); this module decides what that
// decision is fed, so no caller assembles it by hand. Two inputs are worked out here rather than by the caller:
//
// - the step, from the plan slot the lift fills — the slot named, else the first slot that
//   resolves to the exercise, else none (the equipment's own step);
// - the evidence, always through weightLogs, so a planned lift takes no weight from an extra
//   session whoever asks.
//
// The prescription is the caller's, because it genuinely differs: a planned slot's own, the
// slot a swap lands in, or UNPLANNED for an exercise in no slot.

import { getExercise } from '../lib/exercises.js'
import { findSlotFor, findTemplateEntry, incrementFor, ownWeightStart, targetFor, weightLogs } from './progression.js'
import { buildWorkoutLog, exerciseHistory, stalledAt } from './session.js'

// The rest an exercise starts with when it joins a plan session or a workout without a
// plan slot. Every plan slot carries its own `restSec`, which is what the timer reads.
export const NEW_EXERCISE_REST_SEC = 90

// The prescription for an exercise in no plan slot.
export const UNPLANNED = { sets: 3, repsMin: 8, repsMax: 12, restSec: NEW_EXERCISE_REST_SEC }

function homeSlot(state, exerciseId) {
  const home = findSlotFor(state.plan, state.swaps || {}, exerciseId)
  return home ? findTemplateEntry(state.plan, home.slotId, home.rotationIndex) : null
}

function rulesFor(state, exerciseId, prescription, slot) {
  const ex = getExercise(exerciseId, state.customEx || [])
  return {
    repsMin: prescription.repsMin,
    repsMax: prescription.repsMax,
    prescribed: prescription.sets,
    increment: incrementFor(slot === undefined ? homeSlot(state, exerciseId) : slot, ex),
  }
}

function evidence(state, exerciseId, workouts = state.workouts || []) {
  return weightLogs(workouts, state.plan, state.swaps || {}, exerciseId)
}

// The target for the exercise actually performed, against `prescription` ({ sets, repsMin,
// repsMax }). Pass `slot` only when the lift is filling a known plan slot — a lift on two
// days steps by that day's override; without it the step comes from the lift's first slot.
export function resolveTarget(state, exerciseId, prescription, slot) {
  return targetFor(exerciseId, rulesFor(state, exerciseId, prescription, slot), evidence(state, exerciseId))
}

// The next target for a plan slot. `slotId` is the plan's slot id; a permanent swap
// is resolved here. `rotationIndex` picks the prescription when the same exercise is
// slotted into more than one session with different rep ranges.
export function nextTarget(slotId, state, rotationIndex = null) {
  const template = findTemplateEntry(state.plan, slotId, rotationIndex)
  if (!template) return null
  const swaps = state.swaps || {}
  return resolveTarget(state, swaps[slotId] || slotId, template, template)
}

// What an exercise of the session under way will ask for next time, as if the session ended
// at `now`. The entry already carries its prescription and step, resolved when it joined the
// session; the session joins the evidence through weightLogs like any other log, so an extra
// session moves no planned lift here either.
export function targetAfterSession(state, active, exerciseId, now = new Date()) {
  const entry = active.exercises.find((e) => e.exerciseId === exerciseId)
  const rules = { repsMin: entry.repsMin, repsMax: entry.repsMax, prescribed: entry.sets, increment: entry.increment }
  const workouts = [...(state.workouts || []), buildWorkoutLog(active, now.toISOString())]
  return targetFor(exerciseId, rules, evidence(state, exerciseId, workouts))
}

// The weight a lift has stalled at, or null — information only (see stalledAt). Counted from
// the last weight the user chose, so a deliberate step-down starts the count again.
// ownWeightStart's index is into exerciseHistory, so both read the same logs.
export function stallFor(state, exerciseId, prescription) {
  const logs = evidence(state, exerciseId)
  const from = ownWeightStart(exerciseId, rulesFor(state, exerciseId, prescription), logs)
  return stalledAt(exerciseHistory(logs, exerciseId).slice(from))
}
