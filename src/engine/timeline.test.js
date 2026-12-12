import { describe, it, expect } from 'vitest'
import { buildTimeline } from './timeline.js'

const workout = (id, blockIndex, finishedAt) => ({ id, blockIndex, finishedAt, entries: [] })
const activity = (id, type, at, blockIndex) => ({ id, type, at, blockIndex })

// What the screen draws, as a flat list of labels: B<n> for a block marker (with * when
// collapsed), D<date>/<block> for a day heading, and the ids of each run of items.
function shape(segments) {
  const out = []
  for (const seg of segments) {
    if (seg.type === 'block') out.push(`B${seg.blockIndex}${seg.collapsed ? '*' : ''}`)
    else {
      out.push('[')
      for (const row of seg.rows) {
        if (row.type === 'day') out.push(`D${row.date.getDate()}/${row.blockIndex}`)
        else out.push(row.items.map((i) => i.data.id).join(','))
      }
      out.push(']')
    }
  }
  return out.join(' ')
}

const build = (workouts, activities = [], opts = {}) => buildTimeline(workouts, activities, { currentBlock: 1, ...opts })

describe('buildTimeline', () => {
  it('runs newest first, one heading per day, with no marker for the current block', () => {
    const w = [workout('a', 1, '2026-03-02T08:00:00Z'), workout('b', 1, '2026-03-03T08:00:00Z')]
    const t = build(w, [activity('r', 'run', '2026-03-03T18:00:00Z', 1)])
    expect(shape(t.segments)).toBe('[ D3/1 r,b D2/1 a ]')
  })

  it("labels a finished block's marker with the block being entered, above its newest item", () => {
    const w = [workout('old', 0, '2026-03-01T08:00:00Z'), workout('new', 1, '2026-03-03T08:00:00Z')]
    expect(shape(build(w).segments)).toBe('[ D3/1 new ] B0 [ D1/0 old ]')
  })

  it('puts the marker above the heading when a block ends mid-day, repeating the heading', () => {
    const w = [workout('old', 0, '2026-03-03T07:00:00Z'), workout('new', 1, '2026-03-03T18:00:00Z')]
    expect(shape(build(w).segments)).toBe('[ D3/1 new ] B0 [ D3/0 old ]')
  })

  it('collapses finished blocks older than the newest, unless opened by hand', () => {
    const w = [
      workout('a', 0, '2026-03-01T08:00:00Z'),
      workout('b', 1, '2026-03-02T08:00:00Z'),
      workout('c', 2, '2026-03-03T08:00:00Z'),
    ]
    const opts = { currentBlock: 2 }
    expect(shape(build(w, [], opts).segments)).toBe('[ D3/2 c ] B1 [ D2/1 b ] B0*')
    const opened = build(w, [], { ...opts, openBlocks: new Set([0]) })
    expect(shape(opened.segments)).toBe('[ D3/2 c ] B1 [ D2/1 b ] B0 [ D1/0 a ]')
    expect(opened.isOpen(0)).toBe(true)
  })

  it('draws no markers and collapses nothing with a filter on', () => {
    const w = [workout('a', 0, '2026-03-01T08:00:00Z'), workout('b', 1, '2026-03-02T08:00:00Z')]
    const runs = [activity('r', 'run', '2026-03-01T18:00:00Z', 0), activity('c', 'cycle', '2026-03-02T18:00:00Z', 1)]
    expect(shape(build(w, runs, { filter: 'workout', currentBlock: 2 }).segments)).toBe('[ D2/1 b D1/0 a ]')
    expect(shape(build(w, runs, { filter: 'run' }).segments)).toBe('[ D1/0 r ]')
  })

  it('lists every day heading for the calendar, collapsed blocks included', () => {
    const w = [workout('a', 0, '2026-03-01T08:00:00Z'), workout('b', 1, '2026-03-02T08:00:00Z'), workout('c', 2, '2026-03-03T08:00:00Z')]
    const t = build(w, [], { currentBlock: 2 })
    expect(t.days.map((d) => `${d.date.getDate()}/${d.blockIndex}`)).toEqual(['3/2', '2/1', '1/0'])
    expect(t.items).toHaveLength(3)
  })

  it('files a session by its local day in BST, never its UTC date', () => {
    // 00:30 on 11 June in London is still 10 June in UTC.
    const t = build([workout('late', 1, '2026-06-10T23:30:00Z')])
    expect(t.days[0].date.getDate()).toBe(11)
  })
})
