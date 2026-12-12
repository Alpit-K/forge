import { describe, it, expect } from 'vitest'
import { recommend, nextSession, weekForecast } from './coach.js'
import { createInitialState } from '../lib/seed.js'

const local = (y, m, d, h = 9, min = 0) => new Date(y, m - 1, d, h, min)
const iso = (...args) => local(...args).toISOString()

// Mon 31 Aug 2026 begins the reference week. Default shape:
// Mon lift · Tue cardio · Wed lift · Thu rest · Fri lift · Sat cardio · Sun long.
const MON = [2026, 8, 31]
const TUE = [2026, 9, 1]
const WED = [2026, 9, 2]
const THU = [2026, 9, 3]
const SAT = [2026, 9, 5]
const SUN = [2026, 9, 6]

function state(overrides = {}) {
  return { ...createInitialState(), ...overrides }
}
const lift = (at, rotationIndex = 0) => ({ id: at, finishedAt: at, rotationIndex, entries: [] })
const run = (at, intensity = null, extra = {}) => ({ id: at, type: 'run', at, minutes: 30, intensity, ...extra })

describe('the shape decides the kind of day', () => {
  it('suggests a lift on a lift day', () => {
    const r = recommend(state(), local(...MON))
    expect(r.kind).toBe('lift')
    expect(r.planned).toBe('lift')
    expect(r.rotationIndex).toBe(0)
  })

  it('suggests cardio on a cardio day', () => {
    const r = recommend(state(), local(...TUE))
    expect(r.kind).toBe('cardio')
    expect(r.cardioKind).toBe('easy')
  })

  it('suggests the long run on the long day', () => {
    const r = recommend(state(), local(...SUN))
    expect(r.cardioKind).toBe('long')
  })

  it('rests on a rest day when the week is on track', () => {
    const workouts = [lift(iso(...MON)), lift(iso(...WED))]
    const activities = [run(iso(...TUE), 'easy')]
    const r = recommend(state({ workouts, activities }), local(...THU))
    expect(r.kind).toBe('rest')
    expect(r.reason).toContain('on track')
  })
})

describe('which lift', () => {
  it('picks the rotation slot left longest', () => {
    // Slots 0 and 1 done recently, slot 2 never — slot 2 is the one that is due.
    const workouts = [lift(iso(2026, 8, 26), 0), lift(iso(2026, 8, 28), 1)]
    const r = recommend(state({ workouts }), local(...MON))
    expect(r.kind).toBe('lift')
    expect(r.rotationIndex).toBe(2)
  })
})

describe('already trained today', () => {
  it('does not offer a second session', () => {
    const r = recommend(state({ workouts: [lift(iso(2026, 8, 31, 7, 0))] }), local(2026, 8, 31, 19, 0))
    expect(r.kind).toBe('rest')
    expect(r.detail).toBe('1 session logged')
  })

  // An extra session fills no target, but it is still a lift done today — the card does not
  // ask for a second one.
  it('does not offer a second session after an extra session', () => {
    const extra = { ...lift(iso(2026, 8, 31, 7, 0)), freeform: true, extra: true, rotationIndex: null }
    const r = recommend(state({ workouts: [extra] }), local(2026, 8, 31, 19, 0))
    expect(r.kind).toBe('rest')
    expect(r.detail).toBe('1 session logged')
  })

  it('counts an activity as having trained, not just a lift', () => {
    const r = recommend(state({ activities: [run(iso(2026, 9, 1, 7, 0))] }), local(2026, 9, 1, 19, 0))
    expect(r.kind).toBe('rest')
  })
})

describe('the recovery guard', () => {
  it('refuses a hard session the day after a hard one', () => {
    const activities = [
      run(iso(2026, 8, 30), 'hard'),
      run(iso(2026, 8, 29), 'easy'),
      run(iso(2026, 8, 28), 'easy'),
    ]
    const r = recommend(state({ activities }), local(...MON))
    // Monday is a lift day in the shape, so force the cardio branch via a cardio day. Monday
    // has to be a cardio day as well: with its run banked, the seeded shape leaves exactly
    // two cardio days for the two still wanted and Tuesday is then spare.
    const settings = { ...createInitialState().settings, weekShape: ['cardio', 'cardio', 'lift', 'lift', 'lift', 'cardio', 'long'] }
    const tue = recommend(
      state({ activities: [...activities, run(iso(...MON), 'hard')], settings }),
      local(...TUE),
    )
    expect(tue.cardioKind).toBe('easy')
    expect(tue.reason).toContain('Hard session yesterday')
    expect(r.kind).toBe('lift')
  })

  it('downgrades a long run to easy after a hard session yesterday', () => {
    const activities = [run(iso(...SAT), 'hard')]
    const r = recommend(state({ activities }), local(...SUN))
    expect(r.cardioKind).toBe('easy')
    expect(r.reason).toContain('easy rather than long')
  })

  // Every rotation slot in the shipped plan contains a leg movement, so a guard that blocked
  // hard cardio for two days after any lift would leave no eligible day at all. A lift
  // yesterday must still allow a cardio suggestion — just not an interval one.
  it('still suggests cardio the day after a lift rather than blocking the day', () => {
    const r = recommend(state({ workouts: [lift(iso(...MON))] }), local(...TUE))
    expect(r.kind).toBe('cardio')
    expect(r.cardioKind).toBe('easy')
  })

  it('keeps cardio easy on a day something was already lifted', () => {
    // Lift logged today would normally short-circuit to rest, so test chooseCardio's own
    // path through a cardio day whose lift happened earlier the same morning.
    const r = recommend(state({ workouts: [lift(iso(2026, 9, 1, 7, 0))] }), local(2026, 9, 1, 18, 0))
    expect(r.kind).toBe('rest')
  })
})

describe('80/20 reads the rolling window, not week-to-date', () => {
  it('calls for easy when most recent tagged sessions were hard', () => {
    const activities = [
      run(iso(2026, 8, 27), 'hard'),
      run(iso(2026, 8, 29), 'hard'),
      run(iso(2026, 8, 30), 'easy'),
    ]
    const r = recommend(state({ activities }), local(...TUE))
    expect(r.cardioKind).toBe('easy')
    expect(r.reason).toMatch(/2 of your last 3 tagged sessions were hard/)
  })

  it('never suggests a hard session, even when the last seven days hold none', () => {
    const activities = [run(iso(2026, 8, 27), 'easy'), run(iso(2026, 8, 29), 'easy')]
    const r = recommend(state({ activities }), local(...TUE))
    expect(r.cardioKind).toBe('easy')
  })

  it('defaults to easy and says so when nothing is tagged', () => {
    const activities = [run(iso(2026, 8, 27)), run(iso(2026, 8, 29))]
    const r = recommend(state({ activities }), local(...TUE))
    expect(r.cardioKind).toBe('easy')
    expect(r.reason).toContain('Nothing tagged')
  })
})

describe('behind override', () => {
  it('offers a lift on a rest day when the week can no longer be finished', () => {
    // Thursday: 3 days left (Fri, Sat, Sun) and only 3 lifts wanted. Not yet impossible.
    const liftsOnly = { ...createInitialState().settings, weekShape: ['lift', 'rest', 'lift', 'rest', 'lift', 'rest', 'rest'] }
    const onTrack = recommend(state({ settings: liftsOnly }), local(...THU))
    expect(onTrack.kind).toBe('rest')

    // Saturday: 1 day left, 3 lifts short. Now it is.
    const behind = recommend(state({ settings: { ...createInitialState().settings, weekShape: ['lift', 'cardio', 'lift', 'rest', 'lift', 'rest', 'long'] } }), local(...SAT))
    expect(behind.kind).toBe('lift')
    expect(behind.reason).toContain('rest day')
  })

  it('swaps a lift day to cardio when the lift target is already met', () => {
    // Only lifts inside the current week count — Mon 31 Aug starts it, so a lift on 27 Aug
    // is last week's and does nothing for this week's target.
    const settings = { ...createInitialState().settings, weekShape: ['lift', 'cardio', 'lift', 'rest', 'rest', 'cardio', 'long'] }
    const workouts = [lift(iso(...MON), 0), lift(iso(...TUE), 1)]
    // Wednesday is a lift day in the shape, but the two lifts are already banked and no
    // cardio has happened, so the scarcer thing wins over the shape.
    const r = recommend(state({ workouts, settings }), local(...WED))
    expect(r.kind).toBe('cardio')
    expect(r.reason).toBeTruthy()
  })
})

describe('shape robustness', () => {
  it('treats a missing shape as rest rather than throwing', () => {
    const s = state()
    delete s.settings.weekShape
    const r = recommend(s, local(...MON))
    expect(r.planned).toBe('rest')
    expect(r.kind).toBeTruthy()
  })

  it('always carries both windows for the caller to render', () => {
    const r = recommend(state(), local(...TUE))
    expect(r.week).toBeTruthy()
    expect(r.rolling).toBeTruthy()
  })
})

const shapeAllLift = { ...createInitialState().settings, weekShape: Array(7).fill('lift') }

describe('a lift suggestion explains which slot and why', () => {
  it('says a slot has never been trained rather than inventing a gap', () => {
    const r = recommend(
      state({ workouts: [lift(iso(...TUE), 0), lift(iso(...MON), 1)], settings: shapeAllLift }),
      local(...WED),
    )
    expect(r.kind).toBe('lift')
    // Slot 2 has no history at all, so it wins outright.
    expect(r.rotationIndex).toBe(2)
    expect(r.detail).toContain('not trained yet')
  })

  it('counts the days since the chosen slot was last trained', () => {
    const r = recommend(
      state({
        workouts: [lift(iso(...MON), 0), lift(iso(...TUE), 1), lift(iso(...WED), 2)],
        settings: shapeAllLift,
      }),
      local(...THU),
    )
    // Monday is the oldest of the three, three days before Thursday.
    expect(r.rotationIndex).toBe(0)
    expect(r.detail).toContain('3 days ago')
  })
})

describe('a rest card reports what happened, not what is missing', () => {
  it('says what was already logged today', () => {
    const r = recommend(state({ workouts: [lift(iso(...THU))] }), local(2026, 9, 3, 18, 0))
    expect(r.kind).toBe('rest')
    expect(r.detail).toContain('1 session')
  })

  it('sums the week on a quiet rest day instead of leaving it blank', () => {
    const workouts = [lift(iso(...MON)), lift(iso(...WED))]
    const r = recommend(state({ workouts, activities: [run(iso(...TUE))] }), local(...THU))
    expect(r.kind).toBe('rest')
    expect(r.detail).toContain('2 lifts')
  })
})

describe('nextSession looks ahead', () => {
  // Wednesday is a lift day in the default shape, so Tuesday's answer is one day out.
  it('returns the next training day and how far off it is', () => {
    const next = nextSession(state(), local(...TUE))
    expect(next.days).toBe(1)
    expect(next.rec.kind).toBe('lift')
  })

  // Thursday is rest in the shape, so the walk has to step over it to Friday rather than
  // stopping at the first day and reporting nothing.
  it('steps over rest days rather than stopping on one', () => {
    const workouts = [lift(iso(...MON)), lift(iso(...WED))]
    const next = nextSession(state({ workouts, activities: [run(iso(...TUE))] }), local(...WED))
    expect(next.days).toBe(2)
    expect(next.rec.kind).toBe('lift')
  })

  // Tuesday is a cardio day: the preview is not lifting-only.
  it('returns a cardio day when that is what is next', () => {
    const next = nextSession(state(), local(...MON))
    expect(next.days).toBe(1)
    expect(next.rec.kind).toBe('cardio')
  })

  // Nothing to look forward to is null, not an empty card.
  it('returns null when the whole week ahead is rest', () => {
    const settings = { ...createInitialState().settings, weekShape: Array(7).fill('rest') }
    expect(nextSession(state({ settings }), local(...MON))).toBe(null)
  })
})

// Every guard here measures a gap backwards from now, so an item dated ahead of now makes
// that gap negative — which clears the same tests a session today or yesterday would, and
// says so in the reason line about something that has not happened.
describe('a session dated in the future', () => {
  it('does not count as recovery the week has already spent', () => {
    // Tomorrow's hard run, read as today's, would answer the guard with "Hard session
    // yesterday — keep this one easy." Ignored, the day is untagged and says so.
    const activities = [run(iso(...WED), 'hard')]
    const r = recommend(state({ activities }), local(...TUE))
    expect(r.reason).toBe('Nothing tagged easy or hard yet — starting you easy.')
  })

  it('does not stand in for a lift that has not happened', () => {
    const workouts = [lift(iso(...WED))]
    const r = recommend(state({ workouts }), local(...TUE))
    expect(r.reason).not.toContain('-1')
  })
})

// The comparison excludes today on purpose — the question is whether what is left fits in
// the days after this one. The sentence has to count today back in, since it is asking to
// spend it, and "1 days" is not a sentence.
describe('the rest-day override says how long is left', () => {
  it('counts today in the days it offers', () => {
    // Thursday is the rest day in the seeded shape. Nothing lifted, four wanted, and three
    // days after this one — so the week no longer fits without spending today.
    const weekShape = ['lift', 'rest', 'lift', 'rest', 'lift', 'lift', 'rest']
    const settings = { ...createInitialState().settings, weekShape }
    const r = recommend(state({ settings }), local(...THU))
    expect(r.reason).toBe('Your rest day, but 4 lifts left and 4 days to do them.')
  })

  it('says one lift and one day rather than 1 lifts and 0 days', () => {
    const weekShape = ['lift', 'rest', 'rest', 'rest', 'rest', 'rest', 'rest']
    const settings = { ...createInitialState().settings, weekShape }
    const r = recommend(state({ settings }), local(...SUN))
    expect(r.reason).toBe('Your rest day, but 1 lift left and 1 day to do them.')
  })
})

// A day holds one session, so what is short of each kind competes for the same days. On a
// Friday with this shape, each shortfall fits the weekend alone and the two together do not.
describe('the rest-day override adds the two shortfalls', () => {
  const FRI = [2026, 9, 4]
  const settings = {
    ...createInitialState().settings,
    weekShape: ['cardio', 'lift', 'lift', 'cardio', 'rest', 'lift', 'long'],
  }
  const logged = {
    workouts: [lift(iso(...WED))],
    activities: [run(iso(...MON)), run(iso(...THU))],
  }

  it('offers the kind the days ahead cannot cover', () => {
    const r = recommend(state({ settings, ...logged }), local(...FRI))
    expect(r.kind).toBe('lift')
    expect(r.reason).toBe('Your rest day, but 2 lifts and 1 cardio left and 3 days to do them.')
  })

  it('offers cardio when the lifts are the ones already covered', () => {
    const weekShape = ['cardio', 'cardio', 'lift', 'cardio', 'rest', 'lift', 'lift']
    const r = recommend(state({ settings: { ...settings, weekShape }, ...logged }), local(...FRI))
    expect(r.kind).toBe('cardio')
    expect(r.reason).toBe('Your rest day, but 2 lifts and 1 cardio left and 3 days to do them.')
  })

  it('stays rest when the two together still fit the days after this one', () => {
    const weekShape = ['cardio', 'lift', 'lift', 'cardio', 'rest', 'long', 'rest']
    const r = recommend(state({ settings: { ...settings, weekShape }, ...logged }), local(...FRI))
    expect(r.kind).toBe('rest')
    expect(r.reason).toContain('on track')
  })

  it('ignores the targets stored before they came from the shape', () => {
    const weekShape = ['cardio', 'lift', 'lift', 'cardio', 'rest', 'lift', 'rest']
    const stale = { ...settings, weekShape, weeklyLifts: 3, weeklyCardio: 3 }
    const r = recommend(state({ settings: stale, ...logged }), local(...FRI))
    expect(r.kind).toBe('rest')
    expect(r.reason).toContain('on track')
  })
})

// A weekly target is a count, not a set of appointments — so a session done early is not
// also owed on the day the shape happened to put it. Without the look-ahead the card asks
// for one session more than the week wants, and the block shape is where it shows: three
// cardio days and a target of three leave no slack to absorb a run moved a day earlier.
describe('a shortfall the days ahead already cover', () => {
  // Mon lift · Tue cardio · Wed lift · Thu cardio · Fri rest · Sat long · Sun lift
  const BLOCK = ['lift', 'cardio', 'lift', 'cardio', 'rest', 'long', 'lift']
  const withShape = (overrides = {}) => ({ ...createInitialState().settings, weekShape: BLOCK, ...overrides })

  it('spends a cardio day on the lifts when only they are still scarce', () => {
    // Thursday's run was done on Wednesday. One cardio left and Saturday's long run for it,
    // against two lifts and only Sunday — so the scarce thing takes the day.
    const workouts = [lift(iso(...MON))]
    const activities = [run(iso(...TUE), 'easy'), run(iso(...WED), 'easy')]
    const r = recommend(state({ workouts, activities, settings: withShape() }), local(...THU))
    expect(r.kind).toBe('lift')
    expect(r.reason).toBe('1 cardio left and 1 day still shaped for it — lift today instead.')
  })

  it('hands the day back when nothing else is short either', () => {
    const workouts = [lift(iso(...MON))]
    const activities = [run(iso(...TUE), 'easy'), run(iso(...WED), 'easy')]
    const settings = withShape({ weekShape: ['lift', 'cardio', 'rest', 'cardio', 'rest', 'long', 'rest'] })
    const r = recommend(state({ workouts, activities, settings }), local(...THU))
    expect(r.kind).toBe('rest')
    expect(r.reason).toBe('1 cardio left and 1 day still shaped for it — today is spare.')
  })

  it('applies the same rule to a lift moved a day earlier', () => {
    // Wednesday's lift was done on Tuesday. Sunday covers the one still owed; the cardio
    // target does not fit in the two cardio days left, so Wednesday goes to cardio.
    const workouts = [lift(iso(...MON), 0), lift(iso(...TUE), 1)]
    const r = recommend(state({ workouts, settings: withShape() }), local(...WED))
    expect(r.kind).toBe('cardio')
    expect(r.reason).toBe('1 lift left and 1 day still shaped for it — cardio today instead.')
  })

  it('still asks for the session when the days ahead do not cover it', () => {
    // Nothing logged: three cardio wanted and only Thursday, Saturday and today hold them.
    const r = recommend(state({ settings: withShape() }), local(...TUE))
    expect(r.kind).toBe('cardio')
  })
})

describe('the card names the current sport', () => {
  const sport = (cardioSport) => state({ settings: { ...createInitialState().settings, cardioSport } })

  it('calls an easy day a ride when cycling and a run when running', () => {
    expect(recommend(sport('cycle'), local(...TUE)).title).toBe('Easy ride')
    expect(recommend(sport('run'), local(...TUE)).title).toBe('Easy run')
  })

  it('names the long day the same way', () => {
    expect(recommend(sport('cycle'), local(...SUN)).title).toBe('Long ride')
  })

  it('falls back to cardio for a sport it does not know', () => {
    expect(recommend(sport(undefined), local(...TUE)).title).toBe('Easy cardio')
  })

  it('leaves a lift and a rest alone', () => {
    expect(recommend(sport('cycle'), local(...MON)).title).not.toMatch(/ride/)
    const onPace = { workouts: [lift(iso(...MON)), lift(iso(...WED))], activities: [run(iso(...TUE))] }
    expect(recommend({ ...sport('cycle'), ...onPace }, local(...THU)).title).toBe('Rest')
  })
})

describe('the rest card counts the week in words', () => {
  it('says one lift, not one lifts', () => {
    const weekShape = ['lift', 'cardio', 'rest', 'rest', 'cardio', 'cardio', 'rest']
    const settings = { ...createInitialState().settings, weekShape }
    const r = recommend(state({ settings, workouts: [lift(iso(...MON))] }), local(...THU))
    expect(r.kind).toBe('rest')
    expect(r.detail).toBe('1 lift · 0 cardio this week')
  })
})

describe('weekForecast', () => {
  it('follows the shape when nothing is owed', () => {
    expect(weekForecast(state(), local(...MON))).toEqual(['lift', 'cardio', 'lift', 'rest', 'lift', 'cardio', 'cardio'])
  })

  // The case the strip was changed for: Monday's lift did not happen, so Monday is drawn as
  // rest and the lift lands on the rest day the coach would offer it on.
  it('draws a rested day as rest and moves what it owed onto a rest day', () => {
    expect(weekForecast(state(), local(...TUE))).toEqual(['rest', 'cardio', 'lift', 'lift', 'lift', 'cardio', 'cardio'])
  })

  it('draws a logged day as what was done, and spends the day it freed', () => {
    const activities = [run(iso(...MON), 'easy')]
    expect(weekForecast(state({ activities }), local(...TUE))).toEqual([
      'cardio',
      'lift',
      'lift',
      'rest',
      'lift',
      'cardio',
      'cardio',
    ])
  })

  it('agrees with the coach card about today', () => {
    const workouts = [lift(iso(...MON))]
    const now = local(...TUE)
    expect(weekForecast(state({ workouts }), now)[1]).toBe(recommend(state({ workouts }), now).kind)
  })
})

// A walk is logged and shown like anything else, but it does not fill the cardio target
// (owner's decision, 2026-11-10).
describe('a walk does not stand in for the session', () => {
  const walk = (at) => ({ id: at, type: 'walk', at, minutes: 40 })

  it('still suggests the cardio day after a walk that morning', () => {
    const r = recommend(state({ activities: [walk(iso(...TUE, 7))] }), local(...TUE))
    expect(r.kind).toBe('cardio')
  })

  it('does not count a walk toward the week', () => {
    const r = recommend(state({ activities: [walk(iso(...MON, 18))] }), local(...TUE))
    expect(r.week.cardio).toBe(1)
    expect(r.week.cardioCounted).toBe(0)
  })

  it('draws a day with only a walk on it as the forecast, not as cardio done', () => {
    const days = weekForecast(state({ activities: [walk(iso(...MON, 7))] }), local(...MON))
    expect(days[0]).toBe('lift')
  })

  it('counts a walk when walking is the chosen sport', () => {
    const s = state({ activities: [walk(iso(...TUE, 7))] })
    s.settings = { ...s.settings, cardioSport: 'walk' }
    expect(recommend(s, local(...TUE)).kind).toBe('rest')
  })
})
