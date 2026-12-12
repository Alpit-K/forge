// What the finish summary states, from a log just saved and the state after it. Figures only;
// the screen words and draws them.

import { findSlotFor, findTemplateEntry, roundKg } from './progression.js'
import { durationSeconds, setsCompleted, slotOf, slotResult, totalVolume } from './session.js'
import { nextTarget, UNPLANNED } from './target.js'

// One row per plan slot of the day trained, or per entry of a custom workout. A rotation
// session reads the plan's slots, not the log's entries, because "next time" means the
// slots, which a mid-session swap does not change. `target` is the real next target — the
// same nextTarget() the next session will use, read from state that already holds this log.
//
// `change` is null across a swap: the slot reverts next session, so the two weights belong
// to two different lifts. `inPlaceOf` is the planned exercise a swap stood in for.
export function finishRows(state, log) {
  const { plan, swaps = {} } = state
  const rotation = log.rotationIndex != null ? plan.rotation[log.rotationIndex] : null

  if (!rotation) {
    // A custom workout has no slot to read a rep window from; one in the plan takes its
    // slot's, anything else the unplanned default.
    return log.entries.map((e) => {
      const home = findSlotFor(plan, swaps, e.exerciseId)
      const slot = home && findTemplateEntry(plan, home.slotId, home.rotationIndex)
      return {
        id: e.exerciseId,
        entryId: e.exerciseId,
        exerciseId: e.exerciseId,
        inPlaceOf: null,
        sets: e.sets,
        repsMax: slot ? slot.repsMax : UNPLANNED.repsMax,
        target: null,
        change: null,
      }
    })
  }

  return rotation.exercises.map((t) => {
    const target = nextTarget(t.exerciseId, state, log.rotationIndex)
    const effectiveId = swaps[t.exerciseId] || t.exerciseId
    const did = slotResult(log, t.exerciseId, effectiveId)
    const change =
      !did || did.swapped || did.weightKg == null || target.weightKg == null
        ? null
        : roundKg(target.weightKg - did.weightKg)
    const sets = did ? did.sets : []
    return {
      id: t.exerciseId,
      // An exercise removed mid-session has no entry.
      entryId: did ? did.exerciseId : null,
      exerciseId: did ? did.exerciseId : effectiveId,
      inPlaceOf: did?.swapped ? effectiveId : null,
      // A prescribed set removed mid-session is still a set the plan asked for.
      sets: [...sets, ...Array.from({ length: Math.max(0, t.sets - sets.length) }, () => ({ done: false }))],
      repsMax: t.repsMax,
      target,
      change,
    }
  })
}

// The latest other session of the same day — for a log just finished, the one before it.
// "The same day" is the rotation slot through slotOf — the one record of which day was
// trained, and the lookup the coach card's "usually n min" reads — never the day's name, which
// an imported plan can change. A custom workout has none.
export function previousSession(workouts, log, rotationCount) {
  const day = slotOf(log, rotationCount)
  if (day == null) return null
  const w = workouts.findLast((x) => x.id !== log.id && slotOf(x, rotationCount) === day)
  if (!w) return null
  return {
    templateName: w.templateName,
    minutes: Math.round(durationSeconds(w.startedAt, w.finishedAt) / 60),
    sets: setsCompleted(w.entries),
    volume: totalVolume(w.entries),
  }
}
