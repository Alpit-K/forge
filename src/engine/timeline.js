// History's timeline: one stream of workouts and activities, newest first, bucketed by local
// day, with a finished block's summary dropped in where the block ended. Figures and order
// only — the screen draws what this returns.

import { groupByDay } from './week.js'

// The timeline is one merged stream. A workout timestamps as `finishedAt` and an activity
// as `at`; normalising here is the only place that asymmetry has to be handled.
function mergeItems(workouts, activities) {
  return [
    ...workouts.map((w) => ({ kind: 'workout', at: w.finishedAt, data: w })),
    ...activities.map((a) => ({ kind: 'activity', at: a.at, data: a })),
  ]
}

function matchesFilter(item, filter) {
  if (filter == null) return true
  if (filter === 'workout') return item.kind === 'workout'
  return item.kind === 'activity' && item.data.type === filter
}

// One flat, ordered list of everything the timeline draws. Walking newest to oldest, the
// moment an item belongs to a finished block the walk was not already in, that block's
// summary goes above its newest item — the point where it ended, which is where a
// retrospective belongs. The summary is the block being entered, never the one being left:
// labelling it with the one left put the current block's name above the previous block's
// sessions. The current block never gets one, because it has not ended.
function timelineRows(days, currentBlock, includeBlocks = true) {
  const rows = []
  let prevBlock = null
  // A run is the items between two boundaries. A block marker interrupting a day ends the
  // run, which is correct — the two sides of it belong to different blocks.
  let run = null
  for (const day of days) {
    run = null
    // The heading waits for the day's first item, so a block that ended on the day before
    // puts its marker ABOVE this day's heading rather than between the heading and its
    // items. A marker in the middle of a day repeats the heading below it.
    let headed = false
    for (const item of day.items) {
      const block = item.data.blockIndex
      if (includeBlocks && block !== prevBlock && block !== currentBlock) {
        run = null
        headed = false
        rows.push({ type: 'block', key: `block-${block}`, blockIndex: block })
      }
      prevBlock = block
      if (!headed) {
        headed = true
        rows.push({ type: 'day', key: `day-${day.key}-${block}`, date: day.date, blockIndex: block })
      }
      if (!run) {
        run = { type: 'items', key: `items-${item.data.id}`, items: [] }
        rows.push(run)
      }
      run.items.push(item)
    }
  }
  return rows
}

// The timeline's days share one card until a block boundary, which breaks the card for the
// block's summary. A card per day was seven floating boxes for a week, most holding one row.
function cardsBetweenBlocks(rows) {
  const out = []
  let card = null
  for (const row of rows) {
    if (row.type === 'block') {
      card = null
      out.push(row)
    } else {
      if (!card) {
        card = { type: 'card', key: `card-${row.key}`, rows: [] }
        out.push(card)
      }
      card.rows.push(row)
    }
  }
  return out
}

// The timeline's segments with every finished block but the open ones reduced to its marker.
// A segment belongs to the block marker above it; segments above the first marker are the
// current block's and always show. Nothing here touches the data — it only stops drawing.
function collapseOldBlocks(segments, isOpen) {
  const out = []
  let hiding = false
  for (const seg of segments) {
    if (seg.type === 'block') {
      hiding = !isOpen(seg.blockIndex)
      out.push({ ...seg, collapsed: hiding })
    } else if (!hiding) {
      out.push(seg)
    }
  }
  return out
}

// Everything the timeline draws, from the logs and what the screen holds in its own state.
// `filter` is null for All, 'workout', or an activity type id; with one on there are no block
// markers and nothing collapses. `openBlocks` is the finished blocks opened by hand — the
// newest finished block is open without being asked. Returns:
// - `items`, the filtered stream (the month calendar shows what the timeline shows);
// - `days`, every day heading with its block, for a jump from the calendar;
// - `segments`, block markers (`collapsed` when closed) and cards of day and item rows;
// - `isOpen(blockIndex)`, whether a finished block's sessions show.
export function buildTimeline(workouts, activities, { filter = null, currentBlock, openBlocks = new Set() }) {
  const items = mergeItems(workouts, activities).filter((item) => matchesFilter(item, filter))
  const rows = timelineRows(groupByDay(items), currentBlock, filter == null)
  const newestFinished = rows.find((r) => r.type === 'block')?.blockIndex
  const isOpen = (blockIndex) => blockIndex === newestFinished || openBlocks.has(blockIndex)
  return {
    items,
    days: rows.filter((r) => r.type === 'day').map(({ key, date, blockIndex }) => ({ key, date, blockIndex })),
    segments: collapseOldBlocks(cardsBetweenBlocks(rows), isOpen),
    isOpen,
  }
}
