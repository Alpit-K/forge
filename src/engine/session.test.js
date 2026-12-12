import { describe, it, expect } from 'vitest'
import {
  exerciseHistory,
  exerciseStats,
  stalledAt,
  slotResult,
  buildWorkoutLog,
  finishWorkout,
  continueBlock,
  totalVolume,
  setsCompleted,
  durationSeconds,
  isBlockComplete,
  sessionsDone,
  lastDoneByRotation,
  typicalMinutes,
  nextUnfinished,
  byFinish,
  blockWindow,
  blockWeightChanges,
  changeFromPrevious,
} from './session.js'
import { createInitialState } from '../lib/seed.js'

function active(overrides = {}) {
  return {
    id: 'active-1',
    startedAt: '2026-08-27T06:00:00.000Z',
    blockIndex: 0,
    sessionIndex: 0,
    rotationIndex: 1,
    templateName: 'Squat-led',
    currentIndex: 0,
    restStartedAt: null,
    restDuration: null,
    exercises: [
      {
        exerciseId: '0043',
        swappedFrom: null,
        repsMin: 8,
        repsMax: 12,
        sets: 3,
        restSec: 150,
        increment: 2.5,
        kind: 'first',
        reason: 'x',
        performed: [
          { reps: 8, weightKg: 60, done: true },
          { reps: 8, weightKg: 60, done: true },
          { reps: 12, weightKg: 60, done: true },
        ],
      },
    ],
    ...overrides,
  }
}

describe('buildWorkoutLog / finishWorkout', () => {
  it('writes a log, advances progress, clears active', () => {
    const state = { ...createInitialState(), active: active() }
    const finishedAt = '2026-08-27T06:45:00.000Z'
    const next = finishWorkout(state, finishedAt)

    expect(next.active).toBeNull()
    expect(next.workouts).toHaveLength(1)
    expect(next.workouts[0].finishedAt).toBe(finishedAt)
    expect(next.workouts[0].entries[0].exerciseId).toBe('0043')
    expect(next.progress.sessionIndex).toBe(1)
    expect(next.progress.blockIndex).toBe(0)
  })

  it('computes summary numbers from completed sets only', () => {
    const log = buildWorkoutLog(active(), '2026-08-27T06:45:00.000Z')
    // 8*60 + 8*60 + 12*60 = 1680
    expect(totalVolume(log.entries)).toBe(1680)
    expect(setsCompleted(log.entries)).toBe(3)
    expect(durationSeconds('2026-08-27T06:00:00.000Z', '2026-08-27T06:45:00.000Z')).toBe(2700)
  })

  it('ignores unticked sets in the volume', () => {
    const a = active()
    a.exercises[0].performed[2].done = false
    const log = buildWorkoutLog(a, '2026-08-27T06:45:00.000Z')
    expect(totalVolume(log.entries)).toBe(960)
    expect(setsCompleted(log.entries)).toBe(2)
  })
})

describe('block completion', () => {
  it('continuing a block increments blockIndex and resets sessionIndex', () => {
    const next = continueBlock({ blockIndex: 0, sessionIndex: 23 })
    expect(next).toEqual({ blockIndex: 1, sessionIndex: 0 })
  })

  it('leaves workouts and swaps untouched', () => {
    const state = {
      ...createInitialState(),
      progress: { blockIndex: 0, sessionIndex: 23 },
      workouts: [{ id: 'w1' }],
      swaps: { '0043': '0314' },
    }
    const next = { ...state, progress: continueBlock(state.progress) }
    expect(next.workouts).toBe(state.workouts)
    expect(next.swaps).toBe(state.swaps)
    expect(next.plan).toBe(state.plan)
  })

  it('reports block completion only at the final session', () => {
    expect(isBlockComplete(23, 24)).toBe(false)
    expect(isBlockComplete(24, 24)).toBe(true)
  })

  // The bug this replaced a stored counter for: deleteWorkout drops the log and leaves
  // progress.sessionIndex alone, so the counter ran ahead for good and the block ended a
  // session early. Counted from history there is nothing to drift.
  it('counts only the current block, and a deleted session stops counting', () => {
    const workouts = [
      { id: 'a', blockIndex: 0 },
      { id: 'b', blockIndex: 0 },
      { id: 'c', blockIndex: 1 },
    ]
    expect(sessionsDone(workouts, 0)).toBe(2)
    expect(sessionsDone(workouts, 1)).toBe(1)
    expect(sessionsDone(workouts.filter((w) => w.id !== 'b'), 0)).toBe(1)
  })

  it('counts a freeform workout toward the block', () => {
    expect(sessionsDone([{ blockIndex: 0, freeform: true, rotationIndex: null }], 0)).toBe(1)
  })

  // An extra session is a custom workout done on top of the plan. Counting it used up one of
  // the block's sessions, so a bonus session cost a rotation day its turn.
  it('does not count an extra session toward the block', () => {
    const workouts = [
      { blockIndex: 0, rotationIndex: 0, entries: [] },
      { blockIndex: 0, freeform: true, rotationIndex: null, entries: [] },
      { blockIndex: 0, freeform: true, rotationIndex: null, extra: true, entries: [] },
    ]
    expect(sessionsDone(workouts, 0)).toBe(2)
    const b = blockSummary({ workouts }, 0)
    expect([b.sessions, b.custom, b.extra]).toEqual([2, 1, 1])
  })

  it('carries the extra flag from the active workout onto the log', () => {
    expect(buildWorkoutLog(active({ freeform: true, extra: true }), '2026-08-27T06:45:00.000Z').extra).toBe(true)
    expect(buildWorkoutLog(active(), '2026-08-27T06:45:00.000Z').extra).toBeUndefined()
  })
})

describe('lastDoneByRotation', () => {
  it('carries the chosen rotation slot into the log', () => {
    const log = buildWorkoutLog(active(), '2026-08-27T06:45:00.000Z')
    expect(log.rotationIndex).toBe(1)
  })

  it('reads the slot from sessionIndex on logs written before it was choosable', () => {
    const workouts = [
      { sessionIndex: 0, finishedAt: '2026-08-01T10:00:00.000Z' },
      { sessionIndex: 1, finishedAt: '2026-08-03T10:00:00.000Z' },
      { sessionIndex: 3, finishedAt: '2026-08-08T10:00:00.000Z' },
    ]
    expect(lastDoneByRotation(workouts, 3)).toEqual([
      '2026-08-08T10:00:00.000Z',
      '2026-08-03T10:00:00.000Z',
      null,
    ])
  })

  it('prefers a stored rotationIndex and keeps the latest finish per slot', () => {
    const workouts = [
      { sessionIndex: 0, rotationIndex: 2, finishedAt: '2026-08-10T10:00:00.000Z' },
      { sessionIndex: 1, rotationIndex: 2, finishedAt: '2026-08-05T10:00:00.000Z' },
    ]
    expect(lastDoneByRotation(workouts, 3)).toEqual([null, null, '2026-08-10T10:00:00.000Z'])
  })

  // A custom workout has no rotation slot, so it is "last done" for none of them — but it
  // must be told apart from a pre-picker log, which is also missing rotationIndex and whose
  // slot is still recoverable from sessionIndex % rotationCount.
  it('skips a freeform workout and keeps the pre-picker fallback', () => {
    const workouts = [
      { sessionIndex: 0, finishedAt: '2026-08-01T10:00:00.000Z' },
      { sessionIndex: 1, finishedAt: '2026-08-03T10:00:00.000Z' },
      { sessionIndex: 2, rotationIndex: null, freeform: true, finishedAt: '2026-08-05T10:00:00.000Z' },
    ]
    expect(lastDoneByRotation(workouts, 3)).toEqual([
      '2026-08-01T10:00:00.000Z',
      '2026-08-03T10:00:00.000Z',
      null,
    ])
  })
})

describe('typicalMinutes', () => {
  const log = (rotationIndex, minutes, extra = {}) => ({
    rotationIndex,
    startedAt: '2026-08-01T10:00:00.000Z',
    finishedAt: new Date(Date.parse('2026-08-01T10:00:00.000Z') + minutes * 60000).toISOString(),
    ...extra,
  })

  it('is the median of the slot\'s last three sessions', () => {
    const workouts = [log(0, 90), log(0, 16), log(1, 50), log(0, 38), log(0, 28)]
    expect(typicalMinutes(workouts, 0, 3)).toBe(28)
  })

  it('averages the middle two when only two exist', () => {
    expect(typicalMinutes([log(2, 30), log(2, 41)], 2, 3)).toBe(36)
  })

  it('is null for a slot never trained', () => {
    expect(typicalMinutes([log(0, 30)], 1, 3)).toBeNull()
  })

  // The same slot rule lastDoneByRotation reads: a custom workout files under no slot, a
  // pre-picker log under sessionIndex % rotationCount.
  it('skips freeform logs and keeps the pre-picker fallback', () => {
    const workouts = [
      log(undefined, 40, { sessionIndex: 4 }),
      log(null, 99, { freeform: true, sessionIndex: 1 }),
    ]
    expect(typicalMinutes(workouts, 1, 3)).toBe(40)
  })

  it('leaves out a log with no usable times', () => {
    expect(typicalMinutes([log(0, 30), { rotationIndex: 0, startedAt: null, finishedAt: null }], 0, 3)).toBe(30)
  })
})

describe('slotResult', () => {
  const set = (weightKg, reps, done = true) => ({ weightKg, reps, done })

  it('reads the slot back under its own id', () => {
    const log = { entries: [{ exerciseId: '0043', swappedFrom: null, sets: [set(80, 8), set(85, 6)] }] }
    expect(slotResult(log, '0043', '0043')).toMatchObject({ weightKg: 85, swapped: false })
  })

  it('reads a permanently swapped slot under its effective id', () => {
    const log = { entries: [{ exerciseId: '0861', swappedFrom: null, sets: [set(60, 10)] }] }
    expect(slotResult(log, '0043', '0861')).toMatchObject({ weightKg: 60, swapped: false })
  })

  // The whole reason this is a function: a mid-session swap files the entry under the NEW
  // exercise, so looking only by the slot's own id finds nothing and the slot reads as
  // untrained. The caller needs to know it was a swap, not just that a weight exists.
  it('finds a mid-session swap through swappedFrom and reports it', () => {
    const log = { entries: [{ exerciseId: '0739', swappedFrom: '0043', sets: [set(40, 12)] }] }
    expect(slotResult(log, '0043', '0043')).toMatchObject({ weightKg: 40, swapped: true })
  })

  it('takes the heaviest completed set, not the last', () => {
    const log = { entries: [{ exerciseId: '0043', sets: [set(80, 8), set(90, 5), set(60, 12)] }] }
    expect(slotResult(log, '0043', '0043').weightKg).toBe(90)
  })

  it('reports a null weight for a slot logged with nothing ticked', () => {
    const log = { entries: [{ exerciseId: '0043', sets: [set(80, 8, false)] }] }
    expect(slotResult(log, '0043', '0043')).toMatchObject({ weightKg: null, swapped: false })
  })

  it('returns null for a slot the log has no entry for', () => {
    expect(slotResult({ entries: [] }, '0043', '0043')).toBe(null)
  })
})

describe('exerciseHistory and exerciseStats', () => {
  const set = (weightKg, reps, done = true) => ({ weightKg, reps, done })
  const session = (at, sets, exerciseId = '0043') => ({
    finishedAt: at,
    templateName: 'Squat-led',
    entries: [{ exerciseId, sets }],
  })

  const workouts = [
    session('2026-07-01T10:00:00.000Z', [set(70, 12), set(70, 10)]),
    session('2026-07-08T10:00:00.000Z', [set(75, 10), set(80, 8)]),
    session('2026-07-15T10:00:00.000Z', [set(80, 12), set(80, 11)]),
  ]

  it('returns one record per session that logged the exercise, oldest first', () => {
    const h = exerciseHistory(workouts, '0043')
    expect(h.map((r) => r.at)).toEqual([
      '2026-07-01T10:00:00.000Z',
      '2026-07-08T10:00:00.000Z',
      '2026-07-15T10:00:00.000Z',
    ])
  })

  it('ignores sessions that never touched the exercise', () => {
    expect(exerciseHistory(workouts, '9999')).toEqual([])
  })

  // An entry with nothing ticked is a plan, not a performance. On a trend line it draws a
  // hole; in the stats it would report a null top weight as if it were a session.
  it('drops a session where the exercise was present but nothing was completed', () => {
    const skipped = [...workouts, session('2026-07-22T10:00:00.000Z', [set(85, 8, false)])]
    expect(exerciseHistory(skipped, '0043')).toHaveLength(3)
  })

  it('takes the heaviest completed set as the session weight, not the last', () => {
    expect(exerciseHistory(workouts, '0043')[1].topWeight).toBe(80)
  })

  it('reports sessions, first, latest and the change across them', () => {
    const s = exerciseStats(exerciseHistory(workouts, '0043'))
    expect(s.sessions).toBe(3)
    expect(s.first).toBe(70)
    expect(s.latest).toBe(80)
    expect(s.change).toBe(10)
  })

  it('finds the heaviest completed set ever, with its reps and date', () => {
    const s = exerciseStats(exerciseHistory(workouts, '0043'))
    expect(s.best).toEqual({ weightKg: 80, reps: 8, at: '2026-07-08T10:00:00.000Z' })
  })

  // The earliest date you reached a weight is the answer to "when did I first do this";
  // re-hitting it later must not quietly move the record forward.
  it('keeps the earliest date when a best weight is matched again', () => {
    const s = exerciseStats(exerciseHistory([...workouts, session('2026-07-29T10:00:00.000Z', [set(80, 8)])], '0043'))
    expect(s.best.at).toBe('2026-07-08T10:00:00.000Z')
  })

  it('reports a null change from a single session rather than zero', () => {
    const s = exerciseStats(exerciseHistory([workouts[0]], '0043'))
    expect(s.sessions).toBe(1)
    expect(s.change).toBe(null)
  })

  it('returns null stats for an exercise with no history', () => {
    expect(exerciseStats([])).toBe(null)
  })
})

describe('stalledAt', () => {
  const h = (...weights) => weights.map((w) => ({ topWeight: w }))

  it('needs four sessions before it says anything', () => {
    expect(stalledAt(h(100, 100, 100))).toBe(null)
  })

  it('flags a lift flat across four sessions', () => {
    expect(stalledAt(h(100, 100, 100, 100))).toBe(100)
  })

  it('flags an advance that deloaded straight back', () => {
    // The leg press in block 1: each step a correct decision, the four together no gain.
    expect(stalledAt(h(100, 110, 100, 100))).toBe(100)
  })

  it('stays quiet on a lift that is moving', () => {
    expect(stalledAt(h(30, 30, 32.5, 32.5))).toBe(null)
    expect(stalledAt(h(80, 100, 100, 100, 102.5))).toBe(null)
  })

  it('reads only the last four', () => {
    expect(stalledAt(h(60, 80, 80, 80, 80))).toBe(80)
  })

  it('says nothing when a weight is missing', () => {
    expect(stalledAt(h(null, 100, 100, 100))).toBe(null)
  })
})

describe('nextUnfinished', () => {
  const ex = (...done) => ({ performed: done.map((d) => ({ reps: 8, weightKg: 60, done: d })) })

  it('skips finished exercises ahead and returns the next with a set left', () => {
    expect(nextUnfinished([ex(true), ex(true), ex(false)], 0)).toBe(2)
  })

  it('wraps to the earlier exercises when the last in the list is done first', () => {
    // Jumped to the last exercise from the overview and finished it with two untouched.
    expect(nextUnfinished([ex(true), ex(false, false), ex(false), ex(true)], 3)).toBe(1)
  })

  it('counts a partly done exercise as unfinished', () => {
    expect(nextUnfinished([ex(true, false), ex(true)], 1)).toBe(0)
  })

  it('returns -1 only when every set of every exercise is done', () => {
    expect(nextUnfinished([ex(true, true), ex(true)], 1)).toBe(-1)
  })
})

// Progression and exerciseHistory read workouts in stored order and take the last as the
// latest, so a log written after the fact has to be slotted in by date, not appended.
describe('byFinish', () => {
  it('orders logs by finishedAt without touching the input', () => {
    const logs = [
      { id: 'b', finishedAt: '2026-09-10T07:00:00.000Z' },
      { id: 'a', finishedAt: '2026-09-01T07:00:00.000Z' },
      { id: 'c', finishedAt: '2026-09-12T07:00:00.000Z' },
    ]
    expect(byFinish(logs).map((w) => w.id)).toEqual(['a', 'b', 'c'])
    expect(logs.map((w) => w.id)).toEqual(['b', 'a', 'c'])
  })
})

describe('blockWindow', () => {
  const logs = [
    { id: 'a', blockIndex: 0, startedAt: '2026-08-01T06:00:00.000Z', finishedAt: '2026-08-01T07:00:00.000Z' },
    { id: 'b', blockIndex: 0, startedAt: '2026-08-20T06:00:00.000Z', finishedAt: '2026-08-20T07:00:00.000Z' },
    { id: 'c', blockIndex: 1, startedAt: '2026-09-01T06:00:00.000Z', finishedAt: '2026-09-01T07:00:00.000Z' },
    { id: 'd', blockIndex: 2, startedAt: '2026-09-25T06:00:00.000Z', finishedAt: '2026-09-25T07:00:00.000Z' },
  ]

  it('sits after every earlier block and before every later one', () => {
    expect(blockWindow(logs, 1)).toEqual({
      after: '2026-08-20T07:00:00.000Z',
      before: '2026-09-25T06:00:00.000Z',
    })
  })

  it('is open at both ends with nothing either side', () => {
    expect(blockWindow(logs, 0)).toEqual({ after: null, before: '2026-09-01T06:00:00.000Z' })
    expect(blockWindow(logs, 2)).toEqual({ after: '2026-09-01T07:00:00.000Z', before: null })
  })

  it('leaves out the log being edited', () => {
    expect(blockWindow(logs, 1, 'c')).toEqual({
      after: '2026-08-20T07:00:00.000Z',
      before: '2026-09-25T06:00:00.000Z',
    })
    expect(blockWindow(logs, 2, 'd').before).toBe(null)
  })
})

// A block where the weight held and the reps grew used to read "60 → 60 kg", which says
// nothing happened. The reps at the working weight are what moved.
describe('blockWeightChanges', () => {
  const log = (sets) => ({ entries: [{ exerciseId: '0043', sets }] })
  const s = (reps, weightKg, done = true) => ({ reps, weightKg, done })

  it('carries the fewest reps at the working weight, first and last', () => {
    const [c] = blockWeightChanges([
      log([s(8, 60), s(8, 60), s(9, 60)]),
      log([s(10, 60), s(11, 60), s(10, 60)]),
    ])
    expect(c).toEqual({ exerciseId: '0043', first: 60, last: 60, firstReps: 8, lastReps: 10 })
  })

  it('ignores lighter back-off sets and unticked sets when counting reps', () => {
    const [c] = blockWeightChanges([log([s(10, 60), s(9, 60), s(15, 40), s(2, 60, false)])])
    expect(c.firstReps).toBe(9)
  })

  // The same rule as the next target: a planned lift's weight is not read off an extra session.
  it('skips an extra session for a planned lift, not for an unplanned one', () => {
    const plan = { rotation: [{ name: 'a', exercises: [{ exerciseId: '0043' }] }] }
    const extra = { extra: true, freeform: true, entries: [
      { exerciseId: '0043', sets: [s(12, 40)] },
      { exerciseId: '0200', sets: [s(12, 25)] },
    ] }
    const changes = blockWeightChanges([log([s(8, 60)]), extra], plan, {})
    expect(changes.find((c) => c.exerciseId === '0043').last).toBe(60)
    expect(changes.find((c) => c.exerciseId === '0200').last).toBe(25)
  })
})

// ---- the sweep of 2026-11-10 ----
import { blockOwed, minutesLeft, blockSummary } from './session.js'

describe('blockOwed', () => {
  const slot = (exerciseId, sets = 3) => ({ exerciseId, sets, repsMin: 8, repsMax: 12, restSec: 90, incrementKg: null })
  const plan = {
    sessionCount: 12,
    rotation: [
      { name: 'A', exercises: [slot('a1'), slot('a2')] },
      { name: 'B', exercises: [slot('b1'), slot('a2')] },
    ],
  }
  const sets = (...done) => done.map((d) => ({ reps: 10, weightKg: 50, done: d }))
  const log = (rotationIndex, entries, extra = {}) => ({ blockIndex: 2, sessionIndex: 0, rotationIndex, entries, ...extra })
  const e = (exerciseId, s, extra = {}) => ({ exerciseId, swappedFrom: null, sets: s, ...extra })

  it('is empty when every planned set of every trained day was done', () => {
    const w = [log(0, [e('a1', sets(true, true, true)), e('a2', sets(true, true, true))])]
    expect(blockOwed(plan, {}, w, 2)).toEqual([])
  })

  it('lists an exercise left untouched and one a set short, against the days trained only', () => {
    const w = [log(0, [e('a1', sets(false, false, false)), e('a2', sets(true, true, false))])]
    expect(blockOwed(plan, {}, w, 2)).toEqual([
      { exerciseId: 'a1', rotationIndex: 0, planned: 3, done: 0, owed: 3 },
      { exerciseId: 'a2', rotationIndex: 0, planned: 3, done: 2, owed: 1 },
    ])
  })

  it('asks nothing for a day that was never trained', () => {
    const w = [log(0, [e('a1', sets(true, true, true)), e('a2', sets(true, true, true))])]
    expect(blockOwed(plan, {}, w, 2).some((r) => r.exerciseId === 'b1')).toBe(false)
  })

  it('adds an exercise planned on two days across both', () => {
    const w = [
      log(0, [e('a1', sets(true, true, true)), e('a2', sets(true, true, true))]),
      log(1, [e('b1', sets(true, true, true)), e('a2', sets(false, false, false))]),
    ]
    expect(blockOwed(plan, {}, w, 2)).toEqual([{ exerciseId: 'a2', rotationIndex: 0, planned: 6, done: 3, owed: 3 }])
  })

  it('counts sets done in a custom session, which plans nothing itself', () => {
    const w = [
      log(0, [e('a1', sets(false, false, false)), e('a2', sets(true, true, true))]),
      log(null, [e('a1', sets(true, true, true))], { freeform: true }),
    ]
    expect(blockOwed(plan, {}, w, 2)).toEqual([])
  })

  it('files a mid-session swap under the slot it stood in for', () => {
    const w = [log(0, [e('zz', sets(true, true, true), { swappedFrom: 'a1' }), e('a2', sets(true, true, true))])]
    expect(blockOwed(plan, {}, w, 2)).toEqual([])
  })

  it('reads a permanently swapped slot as the exercise swapped to', () => {
    const w = [log(0, [e('x9', sets(true, false, false)), e('a2', sets(true, true, true))])]
    expect(blockOwed(plan, { a1: 'x9' }, w, 2)).toEqual([
      { exerciseId: 'x9', rotationIndex: 0, planned: 3, done: 1, owed: 2 },
    ])
  })

  it('ignores other blocks', () => {
    const w = [{ ...log(0, [e('a1', sets(false, false, false))]), blockIndex: 1 }]
    expect(blockOwed(plan, {}, w, 2)).toEqual([])
  })
})

describe('minutesLeft', () => {
  const done = (n) => Array.from({ length: n }, () => ({ reps: 10, weightKg: 50, done: true }))
  const log = (mins, n) => ({
    startedAt: '2026-01-01T06:00:00.000Z',
    finishedAt: new Date(Date.parse('2026-01-01T06:00:00.000Z') + mins * 60000).toISOString(),
    entries: [{ exerciseId: 'a', sets: done(n) }],
  })
  const act = { exercises: [{ performed: [{ done: true }, { done: false }, { done: false }] }, { performed: [{ done: false }] }] }

  it('is the median minutes per set times the sets left', () => {
    // 2, 3 and 10 minutes a set: the median is 3, and three sets are left.
    expect(minutesLeft(act, [log(20, 10), log(30, 10), log(100, 10)])).toBe(9)
  })

  it('is null with no history to take a rate from', () => {
    expect(minutesLeft(act, [])).toBeNull()
    expect(minutesLeft(act, [log(30, 0)])).toBeNull()
  })
})

describe('blockSummary', () => {
  const s = (reps, weightKg) => ({ reps, weightKg, done: true })
  const w = (blockIndex, startedAt, finishedAt, entries = [], extra = {}) => ({ blockIndex, startedAt, finishedAt, entries, ...extra })
  const workouts = [
    w(0, '2026-03-01T08:00:00.000Z', '2026-03-01T09:00:00.000Z'),
    w(1, '2026-03-02T08:00:00.000Z', '2026-03-02T09:00:00.000Z', [{ exerciseId: '0043', sets: [s(8, 60)] }]),
    w(1, '2026-03-04T08:00:00.000Z', '2026-03-04T08:30:00.000Z', [{ exerciseId: '0043', sets: [s(8, 62.5)] }], { freeform: true }),
    w(2, '2026-03-05T08:00:00.000Z', '2026-03-05T09:00:00.000Z', [], { freeform: true }),
  ]
  const activities = [{ blockIndex: 1 }, { blockIndex: 1 }, { blockIndex: 2 }]

  it("reads one block's logs and activities only", () => {
    const b = blockSummary({ workouts, activities, plan: { rotation: [] } }, 1)
    expect(b.workouts).toHaveLength(2)
    expect([b.sessions, b.custom, b.extra, b.activities]).toEqual([2, 1, 0, 2])
  })

  it('spans the first start to the last finish, with the time and volume between', () => {
    const b = blockSummary({ workouts, plan: { rotation: [] } }, 1)
    expect([b.startedAt, b.finishedAt]).toEqual(['2026-03-02T08:00:00.000Z', '2026-03-04T08:30:00.000Z'])
    expect(b.seconds).toBe(90 * 60)
    expect(b.volume).toBe(980)
    expect(b.changes).toEqual([{ exerciseId: '0043', first: 60, last: 62.5, firstReps: 8, lastReps: 8 }])
  })

  it('gives an empty block no dates', () => {
    const b = blockSummary({ workouts, plan: { rotation: [] } }, 5)
    expect([b.sessions, b.startedAt, b.finishedAt, b.changes]).toEqual([0, null, null, []])
  })
})

describe('a set carries the time it was ticked into the log', () => {
  it('keeps `at` on a done set and leaves an unticked one without it', () => {
    const a = active()
    a.exercises[0].performed = [
      { reps: 10, weightKg: 60, done: true, at: '2026-08-27T06:05:00.000Z' },
      { reps: 10, weightKg: 60, done: false, at: '2026-08-27T06:09:00.000Z' },
    ]
    a.exercises[0].cut = [{ reps: 10, weightKg: 60, done: false }]
    const log = buildWorkoutLog(a, '2026-08-27T07:00:00.000Z')
    expect(log.entries[0].sets).toEqual([
      { reps: 10, weightKg: 60, done: true, at: '2026-08-27T06:05:00.000Z' },
      { reps: 10, weightKg: 60, done: false },
    ])
    expect('cut' in log.entries[0]).toBe(false)
  })
})

describe('changeFromPrevious', () => {
  const at = '2026-07-01T10:00:00.000Z'
  const w = (id, finishedAt, weightKg) => ({ id, finishedAt, entries: [{ exerciseId: '0043', sets: [{ weightKg, reps: 8, done: true }] }] })

  it('compares a session with the one before it, not with the latest', () => {
    const h = exerciseHistory([w('a', at, 60), w('b', '2026-07-08T10:00:00.000Z', 62.5), w('c', '2026-07-15T10:00:00.000Z', 70)], '0043')
    expect(changeFromPrevious(h, 'b')).toBe(2.5)
    expect(changeFromPrevious(h, 'a')).toBeNull()
  })

  // Past workouts entered with the same date, start and length share a finish time.
  it('finds the session by id when two share a finish time', () => {
    const h = exerciseHistory([w('a', at, 60), w('b', at, 65)], '0043')
    expect(changeFromPrevious(h, 'b')).toBe(5)
  })
})
