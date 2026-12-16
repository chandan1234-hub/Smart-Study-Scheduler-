import { useEffect, useState } from 'react'
import { apiRequest } from './services/api.js'
import './App.css'

function localDate() {
  const date = new Date()
  const offset = date.getTimezoneOffset()
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10)
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${date}T12:00:00`))
}

function App() {
  const [date, setDate] = useState(localDate)
  const [tasks, setTasks] = useState([])
  const [schedule, setSchedule] = useState(null)
  const [progress, setProgress] = useState(null)
  const [loading, setLoading] = useState(true)
  const [savingTask, setSavingTask] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [updatingTaskId, setUpdatingTaskId] = useState(null)
  const [error, setError] = useState('')
  const [availability, setAvailability] = useState({
    availableMinutes: '180',
    startTime: '09:00',
    preferredBreakMinutes: '10',
  })
  const [newTask, setNewTask] = useState({
    title: '',
    description: '',
    estimatedMinutes: '45',
    priority: 'MEDIUM',
    difficulty: 'MEDIUM',
    deadline: '',
  })

  async function refresh(selectedDate = date) {
    try {
      const [taskData, scheduleData, progressData] = await Promise.all([
        apiRequest('/tasks'),
        apiRequest(`/schedules?date=${selectedDate}`),
        apiRequest(`/progress/daily?date=${selectedDate}`),
      ])
      setTasks(taskData.tasks)
      setSchedule(scheduleData)
      setProgress(progressData)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadSelectedDay() {
      try {
        const [taskData, scheduleData, progressData] = await Promise.all([
          apiRequest('/tasks'),
          apiRequest(`/schedules?date=${date}`),
          apiRequest(`/progress/daily?date=${date}`),
        ])
        if (!active) return
        setTasks(taskData.tasks)
        setSchedule(scheduleData)
        setProgress(progressData)
      } catch (requestError) {
        if (active) setError(requestError.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    loadSelectedDay()
    return () => {
      active = false
    }
  }, [date])

  function retryLoad() {
    setLoading(true)
    setError('')
    refresh(date)
  }

  async function handleAddTask(event) {
    event.preventDefault()
    setSavingTask(true)
    setError('')
    try {
      const data = await apiRequest('/tasks', {
        method: 'POST',
        body: {
          tasks: [{
            ...newTask,
            estimatedMinutes: Number(newTask.estimatedMinutes),
            deadline: newTask.deadline || null,
          }],
        },
      })
      setTasks((currentTasks) => [...data.tasks, ...currentTasks])
      setNewTask({
        title: '',
        description: '',
        estimatedMinutes: '45',
        priority: 'MEDIUM',
        difficulty: 'MEDIUM',
        deadline: '',
      })
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSavingTask(false)
    }
  }

  async function handleGenerateSchedule(event) {
    event.preventDefault()
    const activeTasks = tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status))
    if (!activeTasks.length) {
      setError('Add at least one unfinished task before building a study plan.')
      return
    }

    setGenerating(true)
    setError('')
    try {
      const savedAvailability = await apiRequest('/availability', {
        method: 'POST',
        body: {
          availableDate: date,
          availableMinutes: Number(availability.availableMinutes),
          startTime: availability.startTime,
          preferredBreakMinutes: Number(availability.preferredBreakMinutes),
        },
      })
      const generated = await apiRequest('/schedules/generate', {
        method: 'POST',
        body: {
          availabilityId: savedAvailability.availabilityId,
          taskIds: activeTasks.map((task) => task.id),
        },
      })
      setSchedule(generated)
      await refresh(date)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setGenerating(false)
    }
  }

  async function handleTaskStatus(task) {
    setUpdatingTaskId(task.id)
    setError('')
    try {
      await apiRequest(`/tasks/${task.id}/status`, {
        method: 'PATCH',
        body: { status: task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED' },
      })
      await refresh(date)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function handleDeleteTask(taskId) {
    setError('')
    try {
      await apiRequest(`/tasks/${taskId}`, { method: 'DELETE' })
      setTasks((currentTasks) => currentTasks.filter((task) => task.id !== taskId))
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const activeTasks = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED')
  const completion = progress?.completionPercentage ?? 0

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Studyflow home">
          <span className="brand-mark" aria-hidden="true">s</span>
          <span>studyflow<span className="brand-period">.</span></span>
        </a>
        <div className="topbar-date">
          <span className="live-dot" aria-hidden="true" />
          Your study journal
        </div>
      </header>

      <section className="welcome">
        <div>
          <p className="eyebrow">{formatDate(date)}</p>
          <h1>A little progress<br />goes a <em>long way.</em></h1>
          <p className="welcome-copy">Make room for what matters today. We’ll help you find a good rhythm.</p>
        </div>
        <div className="welcome-note">
          <span className="note-sparkle" aria-hidden="true">✳</span>
          <p>Small steps,<br />steady days.</p>
          <span className="note-caption">a note to self</span>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={retryLoad}>Try again</button>
        </div>
      )}

      <section className="overview" aria-label="Daily progress">
        <article className="progress-card">
          <div className="progress-ring" style={{ '--progress': `${completion}%` }}>
            <div className="progress-ring-inner">
              <strong>{completion}%</strong>
              <span>done</span>
            </div>
          </div>
          <div className="progress-copy">
            <span className="eyebrow">TODAY’S MOMENTUM</span>
            <h2>{progress?.completedTasks ?? 0} of {progress?.totalTasks ?? 0} tasks complete</h2>
            <p>{progress?.scheduledStudyMinutes ?? 0} planned study minutes</p>
          </div>
        </article>
        <label className="date-picker">
          <span className="eyebrow">PLAN A DAY</span>
          <input
            type="date"
            value={date}
            onChange={(event) => {
              setLoading(true)
              setError('')
              setDate(event.target.value)
            }}
          />
        </label>
      </section>

      <div className="content-grid">
        <section className="panel tasks-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">YOUR WORK, YOUR PACE</p>
              <h2>Study tasks <span className="count-pill">{activeTasks.length}</span></h2>
            </div>
          </div>

          <form className="task-form" onSubmit={handleAddTask}>
            <label className="sr-only" htmlFor="task-title">Task title</label>
            <input
              id="task-title"
              required
              maxLength={200}
              placeholder="What are you working on?"
              value={newTask.title}
              onChange={(event) => setNewTask({ ...newTask, title: event.target.value })}
            />
            <div className="form-row">
              <label>
                <span>Time</span>
                <div className="input-with-unit">
                  <input
                    type="number"
                    min="5"
                    max="1440"
                    required
                    value={newTask.estimatedMinutes}
                    onChange={(event) => setNewTask({ ...newTask, estimatedMinutes: event.target.value })}
                  />
                  <span>min</span>
                </div>
              </label>
              <label>
                <span>Priority</span>
                <select
                  value={newTask.priority}
                  onChange={(event) => setNewTask({ ...newTask, priority: event.target.value })}
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </label>
            </div>
            <div className="form-row">
              <label>
                <span>Difficulty</span>
                <select
                  value={newTask.difficulty}
                  onChange={(event) => setNewTask({ ...newTask, difficulty: event.target.value })}
                >
                  <option value="EASY">Easy</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HARD">Hard</option>
                </select>
              </label>
              <label>
                <span>Due date <small>optional</small></span>
                <input
                  type="date"
                  value={newTask.deadline}
                  onChange={(event) => setNewTask({ ...newTask, deadline: event.target.value })}
                />
              </label>
            </div>
            <label className="description-field">
              <span>Notes <small>optional</small></span>
              <textarea
                rows="2"
                maxLength={2000}
                placeholder="Add a little context…"
                value={newTask.description}
                onChange={(event) => setNewTask({ ...newTask, description: event.target.value })}
              />
            </label>
            <button className="button button-secondary add-button" type="submit" disabled={savingTask}>
              {savingTask ? 'Adding…' : '＋ Add task'}
            </button>
          </form>

          <div className="task-list" aria-live="polite">
            {loading ? (
              <p className="empty-state">Gathering your tasks…</p>
            ) : tasks.length === 0 ? (
              <p className="empty-state">Your list is a blank page. Add a task to get started.</p>
            ) : tasks.map((task) => (
              <article className={`task-item ${task.status === 'COMPLETED' ? 'is-complete' : ''}`} key={task.id}>
                <button
                  className="task-check"
                  type="button"
                  aria-label={task.status === 'COMPLETED' ? `Reopen ${task.title}` : `Complete ${task.title}`}
                  disabled={updatingTaskId === task.id}
                  onClick={() => handleTaskStatus(task)}
                >
                  {task.status === 'COMPLETED' ? '✓' : ''}
                </button>
                <div className="task-content">
                  <h3>{task.title}</h3>
                  <div className="task-meta">
                    <span>{task.estimatedMinutes} min</span>
                    <span className={`priority priority-${task.priority.toLowerCase()}`}>{task.priority.toLowerCase()}</span>
                    {task.deadline && <span>Due {task.deadline}</span>}
                  </div>
                  {task.description && <p className="task-description">{task.description}</p>}
                </div>
                <button
                  className="delete-task"
                  type="button"
                  aria-label={`Delete ${task.title}`}
                  onClick={() => handleDeleteTask(task.id)}
                >×</button>
              </article>
            ))}
          </div>
        </section>

        <aside className="right-column">
          <section className="panel plan-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">A GENTLER KIND OF PLAN</p>
                <h2>Shape your day</h2>
              </div>
              <span className="heading-doodle" aria-hidden="true">↗</span>
            </div>
            <p className="panel-intro">Tell us when you’re free. We’ll make a balanced plan with breathing room built in.</p>
            <form onSubmit={handleGenerateSchedule}>
              <label className="setting-field">
                <span>Study time available</span>
                <div className="input-with-unit">
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    required
                    value={availability.availableMinutes}
                    onChange={(event) => setAvailability({ ...availability, availableMinutes: event.target.value })}
                  />
                  <span>minutes</span>
                </div>
              </label>
              <div className="form-row">
                <label className="setting-field">
                  <span>Start at</span>
                  <input
                    type="time"
                    required
                    value={availability.startTime}
                    onChange={(event) => setAvailability({ ...availability, startTime: event.target.value })}
                  />
                </label>
                <label className="setting-field">
                  <span>Breaks</span>
                  <div className="input-with-unit">
                    <input
                      type="number"
                      min="0"
                      max="60"
                      required
                      value={availability.preferredBreakMinutes}
                      onChange={(event) => setAvailability({ ...availability, preferredBreakMinutes: event.target.value })}
                    />
                    <span>min</span>
                  </div>
                </label>
              </div>
              <button className="button button-primary generate-button" type="submit" disabled={generating || loading}>
                {generating ? 'Finding your rhythm…' : 'Build my study plan'}
                {!generating && <span aria-hidden="true">↗</span>}
              </button>
            </form>
          </section>

          <section className="panel schedule-panel">
            <div className="section-heading schedule-heading">
              <div>
                <p className="eyebrow">YOUR DAY, IN FLOW</p>
                <h2>Study plan</h2>
              </div>
              <span className="schedule-date">{date.slice(5)}</span>
            </div>
            {loading ? (
              <p className="empty-state">Loading your plan…</p>
            ) : !schedule ? (
              <p className="empty-state">Your plan will appear here once you build it.</p>
            ) : (
              <>
                <div className="timeline">
                  {schedule.sessions.map((session) => (
                    <article
                      className={`timeline-item ${session.type === 'BREAK' ? 'break-item' : ''} ${session.taskStatus === 'COMPLETED' ? 'session-complete' : ''}`}
                      key={session.id}
                    >
                      <div className="timeline-time">
                        <time>{session.startTime}</time>
                        <span>{session.endTime}</span>
                      </div>
                      <span className="timeline-marker" aria-hidden="true">
                        {session.type === 'BREAK' ? '·' : session.taskStatus === 'COMPLETED' ? '✓' : ''}
                      </span>
                      <div className="timeline-content">
                        <h3>{session.title}</h3>
                        <p>{session.type === 'BREAK' ? 'Take a breath' : `${session.durationMinutes} min focus`}</p>
                      </div>
                    </article>
                  ))}
                </div>
                {schedule.unscheduledTasks?.length > 0 && (
                  <p className="schedule-warning">
                    {schedule.unscheduledTasks.length} {schedule.unscheduledTasks.length === 1 ? 'task didn’t' : 'tasks didn’t'} fit today. They’re still on your list.
                  </p>
                )}
              </>
            )}
          </section>
        </aside>
      </div>

      <footer className="page-footer">
        <span>Made for steady progress, not perfect days.</span>
        <span>studyflow <span className="brand-period">✳</span></span>
      </footer>
    </main>
  )
}

export default App
