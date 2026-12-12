// Pure session mechanics: building a WorkoutLog, finishing, block completion, and the
// summary numbers. No stored state, no counters.

import { isWeightEvidence, roundKg } from './progression.js'

export function buildWorkoutLog(active, finishedAt) {
  return {
    id: active.id,
    startedAt: active.startedAt,
    finishedAt,
    blockIndex: active.blockIndex,
    sessionIndex: active.sessionIndex,
    rotationIndex: active.rotationIndex,
    freeform: active.freeform,
    extra: active.extra,
    templateName: active.templateName,
    entries: active.exercises.map((ex) => ({
      exerciseId: ex.exerciseId,
      swappedFrom: ex.swappedFrom || null,
      // `at` is when the set was ticked — absent on a set never ticked, and on every set
      // logged before it was recorded. Nothing reads it yet; it cannot be recovered later.
      sets: ex.performed.map((s) => ({
        reps: s.reps,
        weightKg: s.weightKg,
        done: s.done,
        ...(s.done && s.at ? { at: s.at } : {}),
      })),
    })),
  }
}

// Σ (reps × weight) over completed sets only.
export function totalVolume(entries) {
  let volume = 0
  for (const e of entries) {
    for (const s of e.sets) {
      if (s.done) volume += (s.reps || 0) * (s.weightKg || 0)
    }
  }
  return volume
}

export function setsCompleted(entries) {
  return entries.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0)
}

export function durationSeconds(startedAt, finishedAt) {
  const start = Date.parse(startedAt)
  const end = Date.parse(finishedAt)
  if (Number.isNaN(start) || Number.isNaN(end)) return 0
  return Math.max(0, Math.round((end - start) / 1000))
}

// sessionIndex advances ONLY on finishing. Reaching sessionCount means the block is
// complete; continuing is a separate, explicit step.
export function advanceProgress(progress) {
  return { blockIndex: progress.blockIndex, sessionIndex: progress.sessionIndex + 1 }
}

export function continueBlock(progress) {
  return { blockIndex: progress.blockIndex + 1, sessionIndex: 0 }
}

// How far into the block you are, counted from the logs themselves rather than from
// progress.sessionIndex — deleting a session in History removes the log and leaves the
// counter alone, so the stored number runs ahead of what happened and never comes back.
// Counting is the same rule as progression's: history is the only thing that knows.
// A freeform workout counts here like any other unless it is `extra` — a custom workout
// done on top of the plan, which otherwise used up one of the block's sessions and cost a
// rotation day its turn. An extra session still feeds progression and coverage: it happened.
export function sessionsDone(workouts, blockIndex) {
  return workouts.filter((w) => w.blockIndex === blockIndex && !w.extra).length
}

// One block's figures — the one place a block is summarised, read by the block-complete
// screen, History's markers and current-block header, and the coverage sheet. `state` needs
// `workouts`, `plan` and `swaps`; `activities` is optional (the store's state will do).
// - `sessions` counts toward the block (sessionsDone); `custom` is how many of those were
//   custom, the number that says why a block ended before each day had its turns; `extra`
//   is logged in the block and counted by neither.
// - `startedAt`/`finishedAt` span its logs, which are stored in finish order.
// - `changes` is blockWeightChanges over its logs.
export function blockSummary({ workouts, activities = [], plan, swaps = {} }, blockIndex) {
  const logs = workouts.filter((w) => w.blockIndex === blockIndex)
  return {
    workouts: logs,
    sessions: sessionsDone(logs, blockIndex),
    custom: logs.filter((w) => w.freeform && !w.extra).length,
    extra: logs.filter((w) => w.extra).length,
    activities: activities.filter((a) => a.blockIndex === blockIndex).length,
    startedAt: logs.length ? logs[0].startedAt : null,
    finishedAt: logs.length ? logs[logs.length - 1].finishedAt : null,
    seconds: logs.reduce((n, w) => n + durationSeconds(w.startedAt, w.finishedAt), 0),
    volume: logs.reduce((n, w) => n + totalVolume(w.entries), 0),
    changes: blockWeightChanges(logs, plan, swaps),
  }
}

// The workouts list is kept in finish order, and that is load-bearing: progression and
// exerciseHistory walk it as stored and read the last entry as the latest session. Finishing
// appends in order by construction; a log written after the fact, or one whose date is
// edited, has to be put back in its place through this.
export function byFinish(workouts) {
  return [...workouts].sort((a, b) => (a.finishedAt < b.finishedAt ? -1 : a.finishedAt > b.finishedAt ? 1 : 0))
}

// Where a log of `blockIndex` may sit in time: after the last log of every earlier block and
// before the first of every later one. A block's history is the logs stamped with it, and
// History draws a block's summary where the timeline crosses out of it — a log dated into a
// neighbouring block's span would sit inside that block's history while counting toward its
// own. `excludeId` leaves out the log being moved. Either end is null when nothing bounds it.
export function blockWindow(workouts, blockIndex, excludeId = null) {
  let after = null
  let before = null
  for (const w of workouts) {
    if (w.id === excludeId) continue
    if (w.blockIndex < blockIndex && (after == null || w.finishedAt > after)) after = w.finishedAt
    if (w.blockIndex > blockIndex && (before == null || w.startedAt < before)) before = w.startedAt
  }
  return { after, before }
}

export function isBlockComplete(done, sessionCount) {
  return done >= sessionCount
}

// The rotation slot a log was trained on, or null. Logs written before the rotation was
// choosable have no rotationIndex; for those it was sessionIndex % length. A custom workout
// is skipped BEFORE that fallback — a flag check, never a null-rotationIndex check, or a
// pre-picker log whose slot is still recoverable would be swallowed with it.
export function slotOf(log, rotationCount) {
  if (log.freeform) return null
  const idx = log.rotationIndex ?? log.sessionIndex % rotationCount
  return idx >= 0 && idx < rotationCount ? idx : null
}

// The most recent finish date per rotation slot, for the session picker.
export function lastDoneByRotation(workouts, rotationCount) {
  const last = new Array(rotationCount).fill(null)
  for (const w of workouts) {
    const idx = slotOf(w, rotationCount)
    if (idx == null || !w.finishedAt) continue
    if (last[idx] == null || w.finishedAt > last[idx]) last[idx] = w.finishedAt
  }
  return last
}

// How long a slot usually takes: the median of its last three sessions, in whole minutes,
// read from the logs on every call. The median, so one session cut short or left running
// does not move it. A log with no usable times is no evidence and is left out. Null when
// the slot has never been trained.
export const TYPICAL_SESSIONS = 3

export function typicalMinutes(workouts, rotationIndex, rotationCount) {
  const mins = workouts
    .filter((w) => slotOf(w, rotationCount) === rotationIndex)
    .slice(-TYPICAL_SESSIONS)
    .map((w) => durationSeconds(w.startedAt, w.finishedAt) / 60)
    .filter((m) => m > 0)
    .sort((a, b) => a - b)
  if (mins.length === 0) return null
  const mid = Math.floor(mins.length / 2)
  return Math.round(mins.length % 2 ? mins[mid] : (mins[mid - 1] + mins[mid]) / 2)
}

// Minutes the sets still to do are likely to take: the median minutes-per-completed-set of
// the last five sessions, times the sets left. A whole-session rate on purpose — it carries
// the walking between machines as well as the rest. Null with no usable history.
export const PACE_SESSIONS = 5

export function minutesLeft(active, workouts) {
  const rates = workouts
    .slice(-PACE_SESSIONS)
    .map((w) => {
      const sets = setsCompleted(w.entries)
      return sets > 0 ? durationSeconds(w.startedAt, w.finishedAt) / 60 / sets : 0
    })
    .filter((r) => r > 0)
    .sort((a, b) => a - b)
  if (rates.length === 0) return null
  const mid = Math.floor(rates.length / 2)
  const rate = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2
  const left = active.exercises.reduce((n, e) => n + e.performed.filter((s) => !s.done).length, 0)
  return Math.round(left * rate)
}

// Why an exercise in a finished session was left untouched. A fixed list, never free text —
// the point is to be able to count them. Stored as `skipReason` on the log's entry.
export const SKIP_REASONS = [
  { id: 'rack', label: 'Rack busy' },
  { id: 'time', label: 'Time' },
  { id: 'pain', label: 'Pain' },
  { id: 'tired', label: 'Tired' },
]

// What the block is owed: for the rotation days actually trained in it, the sets the plan
// gave each exercise against the sets done, listed where some are still outstanding. It
// counts by day trained and never by session number, so a day that did not happen leaves no
// trace here either — this is exercises skipped inside sessions that did happen. Sets done
// in a custom session count toward it, and so does a mid-session swap, filed under the slot
// it stood in for. The plan is the current one, as everywhere a block is measured.
export function blockOwed(plan, swaps, workouts, blockIndex) {
  const count = plan.rotation.length
  const rows = new Map()
  const slotOfId = new Map()
  plan.rotation.forEach((day, rotationIndex) =>
    day.exercises.forEach((t) => {
      const exerciseId = swaps[t.exerciseId] || t.exerciseId
      slotOfId.set(t.exerciseId, exerciseId)
      if (!rows.has(exerciseId)) rows.set(exerciseId, { exerciseId, rotationIndex, planned: 0, done: 0 })
    }),
  )
  for (const w of workouts) {
    if (w.blockIndex !== blockIndex) continue
    const slot = slotOf(w, count)
    if (slot != null) {
      for (const t of plan.rotation[slot].exercises) rows.get(slotOfId.get(t.exerciseId)).planned += t.sets
    }
    for (const e of w.entries) {
      const row = rows.get(e.swappedFrom ? slotOfId.get(e.swappedFrom) : e.exerciseId)
      if (row) row.done += e.sets.filter((s) => s && s.done).length
    }
  }
  return [...rows.values()]
    .filter((r) => r.done < r.planned)
    .map((r) => ({ ...r, owed: r.planned - r.done }))
}

// The heaviest completed set in a list. The session's working weight — see workingWeight()
// in the progression engine, which this deliberately matches.
export function heaviestDone(sets) {
  let best = null
  for (const s of sets || []) {
    if (s && s.done && s.weightKg != null && (best == null || s.weightKg > best)) best = s.weightKg
  }
  return best
}

// Where the exercise summary sends you: the first exercise after `from` with a set still to
// do, wrapping round to the ones before it. -1 only when every set is done. Position in the
// list is not progress — the overview lets you take exercises in any order, and reading the
// last one as the end offered Finish with whole exercises untouched.
export function nextUnfinished(exercises, from) {
  const n = exercises.length
  for (let k = 1; k < n; k++) {
    const i = (from + k) % n
    if (exercises[i].performed.some((s) => !s.done)) return i
  }
  return -1
}

// What a plan slot recorded in a finished log. Two spellings have to be checked: normally
// the entry sits under the slot's effective id, but a mid-session swap rewrites that id to
// the exercise actually performed and names the slot in `swappedFrom`.
//
// `swapped` is reported rather than hidden because the caller cannot compare across it — the
// slot reverts to its original exercise next session, so the difference between what was
// lifted and what is next is a difference between two different lifts, which is not a number.
export function slotResult(log, slotId, effectiveId) {
  const entry = log.entries.find((e) => e.exerciseId === effectiveId || e.swappedFrom === slotId)
  if (!entry) return null
  return {
    weightKg: heaviestDone(entry.sets),
    swapped: Boolean(entry.swappedFrom),
    exerciseId: entry.exerciseId,
    sets: entry.sets,
  }
}

// Every session that logged real work for one exercise, oldest first. Sessions where the
// exercise was present but nothing was ticked are dropped: an entry with no completed set
// is a plan, not a performance, and putting it on a trend line draws a hole in the chart.
//
// `topWeight` is the HEAVIEST completed set, matching workingWeight() in the progression
// engine and heaviestDone() below. Every number in the app that claims to be "the weight
// you did" has to agree, or the trend line in one screen contradicts the target in another.
export function exerciseHistory(workouts, exerciseId) {
  const out = []
  for (const w of workouts) {
    const entry = w.entries.find((e) => e.exerciseId === exerciseId)
    if (!entry) continue
    const done = entry.sets.filter((s) => s && s.done)
    if (done.length === 0) continue
    out.push({
      id: w.id,
      at: w.finishedAt,
      templateName: w.templateName,
      sets: done,
      topWeight: heaviestDone(entry.sets),
    })
  }
  return out
}

// One session's change in heaviest weight from the session before it, in an exercise's
// history, or null — read from that session's own place, so an old workout compares against
// the one before it rather than against today. Found by the workout's id: two past workouts
// entered with the same date, start and length share a finish time to the millisecond.
export function changeFromPrevious(history, workoutId) {
  const i = history.findIndex((h) => h.id === workoutId)
  if (i < 1 || history[i].topWeight == null || history[i - 1].topWeight == null) return null
  return roundKg(history[i].topWeight - history[i - 1].topWeight)
}

// strength-block-2's rule, made visible while the block runs rather than found in the export
// after it: a lift that has gained nothing in four sessions means the rep window or the step
// is wrong, not the effort. The engine cannot see this — an advance that deloads straight
// back (100 → 110 → 100) is two correct decisions that add up to nothing. It is information
// only: nothing reads it to change a target. Null when there is not four sessions of history
// or a session in the window has no weight to compare.
//
// "Gained nothing" is three things at once, and each was a false flag on its own: the latest
// weight is no heavier than four sessions ago, the latest session did not go up on the one
// before it, and at an unchanged weight the reps there have not grown. The caller hands in
// the history since the last weight the user chose (ownWeightStart in the progression
// engine), so a deliberate step-down starts the count again.
export const STALL_SESSIONS = 4

const repsAt = (row, weightKg) =>
  (row.sets || []).reduce((n, s) => n + (s.weightKg === weightKg ? s.reps || 0 : 0), 0)

export function stalledAt(history) {
  if (history.length < STALL_SESSIONS) return null
  const first = history[history.length - STALL_SESSIONS]
  const prev = history[history.length - 2]
  const last = history[history.length - 1]
  const from = first.topWeight
  const to = last.topWeight
  if (from == null || to == null || to > from) return null
  if (prev.topWeight != null && to > prev.topWeight) return null
  if (to === from && repsAt(last, to) > repsAt(first, to)) return null
  return to
}

// The quiet performance facts, from the history above. No badges and no thresholds — these
// are recorded numbers, and `best` is simply the heaviest completed set there has ever been.
// A tie keeps the FIRST one: the earliest date you reached a weight is the true answer to
// "when did I first do this", and re-hitting it should not silently reset the record.
export function exerciseStats(history) {
  if (history.length === 0) return null
  const first = history[0].topWeight
  const latest = history[history.length - 1].topWeight
  let best = null
  for (const session of history) {
    for (const set of session.sets) {
      if (set.weightKg == null) continue
      if (best === null || set.weightKg > best.weightKg) {
        best = { weightKg: set.weightKg, reps: set.reps, at: session.at }
      }
    }
  }
  return {
    sessions: history.length,
    first,
    latest,
    // Null rather than 0 on a single session: there is no change to report yet, and a "0 kg"
    // reads as "you have not progressed" rather than "there is nothing to compare against".
    change:
      history.length < 2 || first == null || latest == null
        ? null
        : Math.round((latest - first) * 100) / 100,
    best,
  }
}

// The fewest reps among the completed sets at the working weight — "sets of 8" means every
// set there reached 8. Lighter back-off sets are a different weight and say nothing about it.
function repsAtWeight(sets, weightKg) {
  let fewest = null
  for (const s of sets || []) {
    if (s && s.done && s.weightKg === weightKg && (fewest == null || s.reps < fewest)) fewest = s.reps
  }
  return fewest
}

// First logged working weight -> last, per exercise, across a block's workouts (in order),
// with the reps at each. A block where the weight held and the reps grew is progress, and
// "60 → 60 kg" alone said nothing had happened. A planned lift skips extra sessions, by the
// same rule its next target does.
export function blockWeightChanges(workouts, plan, swaps) {
  const first = new Map()
  const last = new Map()
  for (const w of workouts) {
    for (const e of w.entries) {
      if (!isWeightEvidence(w, plan, swaps, e.exerciseId)) continue
      const top = heaviestDone(e.sets)
      if (top == null) continue
      const point = { weightKg: top, reps: repsAtWeight(e.sets, top) }
      if (!first.has(e.exerciseId)) first.set(e.exerciseId, point)
      last.set(e.exerciseId, point)
    }
  }
  const out = []
  for (const [exerciseId, f] of first) {
    const l = last.get(exerciseId)
    out.push({ exerciseId, first: f.weightKg, last: l.weightKg, firstReps: f.reps, lastReps: l.reps })
  }
  return out
}

// Finish a workout: write the log, advance progress, clear active.
// Pure — the caller supplies the finishedAt timestamp and applies the returned state.
export function finishWorkout(state, finishedAt) {
  const { active, workouts, progress } = state
  return {
    ...state,
    workouts: [...workouts, buildWorkoutLog(active, finishedAt)],
    progress: advanceProgress(progress),
    active: null,
  }
}
