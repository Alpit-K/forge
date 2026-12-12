import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useStore, TRIM_SETS } from '../store.js'
import { minutesLeft } from '../engine/session.js'
import { getExercise, exerciseName } from '../lib/exercises.js'
import NavBar from './NavBar.jsx'
import { Thumb } from './ExerciseImage.jsx'
import Sheet, { ActionSheet } from './Sheet.jsx'
import ExerciseBrowser from './ExerciseBrowser.jsx'
import MuscleCoverage from './MuscleCoverage.jsx'
import OwedList from './OwedList.jsx'
import { Group, Row } from './List.jsx'
import Icon from './Icon.jsx'

// `onStart` is passed only while a custom workout is being built: a row then opens its
// options rather than jumping into a logger that has not started, and the targets stand in
// for a progress count that is zero on every row.
export default function SessionOverview({ onClose, onEnd, onStart }) {
  const active = useStore((s) => s.active)
  const customEx = useStore((s) => s.customEx)
  const workouts = useStore((s) => s.workouts)
  const [rowIdx, setRowIdx] = useState(null)
  const [swapping, setSwapping] = useState(null)
  const [adding, setAdding] = useState(false)
  const [coverage, setCoverage] = useState(false)
  const [reordering, setReordering] = useState(false)
  // The drag in progress: the row's index, where it would land, and how far the finger has
  // moved. The ref holds the same numbers for the pointer handlers, which can fire before
  // React has re-rendered with the last move.
  const [drag, setDrag] = useState(null)
  const dragRef = useRef(null)
  const listRef = useRef(null)

  if (!active) return null

  // Row positions are measured once, at the press — nothing else moves the list mid-drag.
  // The row is clamped inside the card, whose `overflow: hidden` would clip it, and lands
  // past every other row whose middle its own middle has crossed.
  const gripDown = (i) => (e) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const rects = [...listRef.current.children].map((r) => r.getBoundingClientRect())
    dragRef.current = { startY: e.clientY, from: i, to: i, dy: 0, h: rects[i].height, rects }
    setDrag({ ...dragRef.current })
  }
  const gripMove = (e) => {
    const d = dragRef.current
    if (!d) return
    const r = d.rects[d.from]
    const dy = Math.max(d.rects[0].top - r.top, Math.min(d.rects[d.rects.length - 1].bottom - r.bottom, e.clientY - d.startY))
    const mid = (r.top + r.bottom) / 2 + dy
    const to = d.rects.filter((x, j) => j !== d.from && (x.top + x.bottom) / 2 < mid).length
    dragRef.current = { ...d, dy, to }
    setDrag({ ...dragRef.current })
  }
  // The drop. The browser times a transition by the style in force BEFORE a change, so
  // dropping the transition in the same render as the offsets slid each row back from where
  // it already sat. The class comes off first and a layout read makes it take effect; then the
  // new order and the cleared offsets land in one commit, never a frame of old offsets on the
  // new order.
  const gripUp = (commit) => () => {
    const d = dragRef.current
    dragRef.current = null
    listRef.current.classList.remove('is-dragging')
    void listRef.current.offsetHeight
    flushSync(() => {
      setDrag(null)
      if (d && commit && d.to !== d.from) useStore.getState().moveExercise(d.from, d.to)
    })
  }
  // Where row j sits while another is dragged over it: one dragged row's height out of the way.
  const shiftOf = (j) => {
    if (!drag) return 0
    if (j === drag.from) return drag.dy
    if (drag.from < drag.to && j > drag.from && j <= drag.to) return -drag.h
    if (drag.to < drag.from && j >= drag.to && j < drag.from) return drag.h
    return 0
  }

  const jump = (i) => {
    useStore.getState().goToExercise(i)
    onClose()
  }

  const selectedEx = rowIdx != null ? active.exercises[rowIdx] : null
  const removable = selectedEx ? selectedEx.performed.filter((s) => s.done).length === 0 : false

  // Short on time is offered only once a workout is under way, never while one is being
  // built. Derived per render: whether anything carries `cut` is the whole trimmed state.
  const trimmed = active.exercises.some((e) => e.cut)
  const trimmable = active.exercises.some((e) => e.performed.length > TRIM_SETS && !e.performed.some((s) => s.done))
  const left = trimmed ? minutesLeft(active, workouts) : null

  return (
    <>
      <NavBar
        compact
        title={active.templateName}
        actions={
          // Reordering takes the bar to itself, as an edit mode does: its Done would otherwise
          // sit beside the overview's own Done, which closes the screen.
          reordering ? (
            <button type="button" className="btn" onClick={() => setReordering(false)}>
              Done
            </button>
          ) : (
            <>
              {active.exercises.length > 1 && (
                <button type="button" className="btn" onClick={() => setReordering(true)}>
                  Reorder
                </button>
              )}
              <button type="button" className="btn" onClick={onEnd || onClose}>
                {onStart ? 'Cancel' : onEnd ? 'End' : 'Done'}
              </button>
            </>
          )
        }
      />
      <div className="screen-body">
        <div className={`list${drag ? ' is-dragging' : ''}`} ref={listRef}>
          {active.exercises.map((ex, i) => {
            const def = getExercise(ex.exerciseId, customEx)
            const done = ex.performed.filter((s) => s.done).length
            const total = ex.performed.length
            const weight = ex.performed[0].weightKg
            const status = onStart
              ? `${total} × ${ex.repsMin}–${ex.repsMax}${weight != null ? ` · ${weight} kg` : ''}`
              : done === 0
                ? 'Not started'
                : done === total
                  ? 'Complete'
                  : `In progress · ${done}/${total}`
            // Keyed by exercise, which the one-entry-per-exercise guard keeps unique, so a
            // reordered row keeps its own DOM node and thumbnail.
            if (reordering) {
              const shift = shiftOf(i)
              return (
                <div
                  className="row"
                  key={ex.exerciseId}
                  data-dragging={drag?.from === i || undefined}
                  style={shift ? { transform: `translateY(${shift}px)` } : undefined}
                >
                  <div className="row-jump">
                    <Thumb exercise={def} />
                    <div className="row-label">
                      <div className="title">{exerciseName(def)}</div>
                      <div className="subtitle tnum">{status}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="row-grip"
                    aria-label={`Drag to move ${exerciseName(def)}`}
                    onPointerDown={gripDown(i)}
                    onPointerMove={gripMove}
                    onPointerUp={gripUp(true)}
                    onPointerCancel={gripUp(false)}
                  >
                    <Icon name="grip" size={16} />
                  </button>
                </div>
              )
            }
            return (
              <div className="row" key={ex.exerciseId}>
                <button type="button" className="row-jump" onClick={() => (onStart ? setRowIdx(i) : jump(i))}>
                  <Thumb exercise={def} />
                  <div className="row-label">
                    <div className="title">{exerciseName(def)}</div>
                    <div className="subtitle tnum">{status}</div>
                  </div>
                  {!onStart && (
                    <span className="row-value tnum">
                      {done}/{total}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="row-more"
                  aria-label="Exercise options"
                  onClick={() => setRowIdx(i)}
                >
                  <Icon name="chevron" size={16} />
                </button>
              </div>
            )
          })}
        </div>
        {!onStart && trimmed && (
          <div>
            <p className="trim-note tnum">
              Trimmed to {TRIM_SETS} sets each{left != null ? ` · about ${left} min left` : ''}
            </p>
            <button type="button" className="btn" onClick={() => useStore.getState().undoTrim()}>
              Undo — back to full sets
            </button>
          </div>
        )}
        {!onStart && !trimmed && trimmable && (
          <Group>
            <Row
              title="Short on time"
              subtitle={`Trim what you have not started to ${TRIM_SETS} sets`}
              onClick={() => useStore.getState().trimUntouched()}
            />
          </Group>
        )}
        {/* A light day starts from what the block is owed: one tap each, or all of them. */}
        {onStart && <OwedList onAdd={(id) => useStore.getState().addExerciseToActive(id)} />}
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          Add exercise
        </button>
        {/* Building a custom workout is when a muscle that is behind gets made up, so the
            coverage sheet opens here and adds straight into the list above. */}
        {onStart && (
          <button type="button" className="btn" onClick={() => setCoverage(true)}>
            Muscle coverage
          </button>
        )}
        {onStart && (
          <button type="button" className="btn-primary" disabled={active.exercises.length === 0} onClick={onStart}>
            Start workout
          </button>
        )}
      </div>

      {rowIdx != null && (
        <ActionSheet
          onClose={() => setRowIdx(null)}
          actions={[
            { label: 'Swap exercise', onClick: () => setSwapping(rowIdx) },
            {
              label: removable ? 'Remove exercise' : 'Remove exercise — finish sets first',
              destructive: removable,
              onClick: removable ? () => useStore.getState().removeExerciseFromActive(rowIdx) : undefined,
            },
          ]}
        />
      )}

      {swapping != null && (
        <Sheet title="Swap exercise" onClose={() => setSwapping(null)}>
          <ExerciseBrowser
            selectLabel="Swap exercise"
            suggestFor={getExercise(active.exercises[swapping].exerciseId, customEx)}
            exclude={active.exercises.map((x) => x.exerciseId)}
            onSelect={(e) => {
              useStore.getState().swapMidWorkout(swapping, e.id)
              setSwapping(null)
            }}
          />
        </Sheet>
      )}

      {coverage && (
        <Sheet title="Muscle coverage" onClose={() => setCoverage(false)}>
          <MuscleCoverage onAdd={(id) => useStore.getState().addExerciseToActive(id)} />
        </Sheet>
      )}

      {adding && (
        <Sheet title="Add exercise" onClose={() => setAdding(false)}>
          <ExerciseBrowser
            selectLabel="Add exercise"
            onSelect={(e) => {
              useStore.getState().addExerciseToActive(e.id)
              setAdding(false)
            }}
          />
        </Sheet>
      )}
    </>
  )
}
