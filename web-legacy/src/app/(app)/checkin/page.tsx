'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  Mic, Square, Plus, Check, X, Sun, Moon, Scale, ArrowRight, Loader2, ListChecks, History, PenLine,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Segmented from '@/components/ui/Segmented'
import ProgressRing from '@/components/ui/ProgressRing'
import Celebration from '@/components/ui/Celebration'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { useOnRefresh } from '@/components/ui/PullToRefresh'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'
import RichText from '@/components/RichText'
import { cn, todayString } from '@/lib/utils'

interface CheckinTask { text: string; done: boolean }
type Tab = 'morning' | 'evening'

const MAX_TASKS = 7
const MAX_TASK_LENGTH = 200
const MAX_EVENING_LENGTH = 10_000

function yesterdayString(): string {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function cleanTasks(raw: unknown): CheckinTask[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((t) => t && typeof t.text === 'string' && t.text.trim())
    .map((t) => ({ text: String(t.text), done: t.done === true }))
}

export default function CheckinPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [tab, setTab] = useState<Tab>('morning')
  const today = todayString()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [dateLabel, setDateLabel] = useState('')

  // Morning state
  const [tasks, setTasks] = useState<CheckinTask[]>([])
  const [newTask, setNewTask] = useState('')
  const [carryOver, setCarryOver] = useState<string[]>([])
  const [leaving, setLeaving] = useState(false)

  // Evening state
  const [eveningText, setEveningText] = useState('')
  const [recording, setRecording] = useState(false)
  const [speechSupported, setSpeechSupported] = useState(false)
  const [aiVerdict, setAiVerdict] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const recognitionRef = useRef<any>(null)
  const saveSeq = useRef(0)
  const taskInputRef = useRef<HTMLInputElement>(null)
  // Latest list, for actions that fire later (Undo in a toast).
  const tasksRef = useRef<CheckinTask[]>([])
  // Evening notes typed but not yet saved; a refresh must not replace them.
  const eveningDirty = useRef(false)
  useEffect(() => { tasksRef.current = tasks }, [tasks])

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.push('/auth'); return }

    const [todayRes, yesterdayRes] = await Promise.all([
      supabase.from('daily_checkins').select('*')
        .eq('user_id', user.id).eq('date', today).maybeSingle(),
      supabase.from('daily_checkins').select('tasks')
        .eq('user_id', user.id).eq('date', yesterdayString()).maybeSingle(),
    ])

    if (todayRes.error) {
      setLoadError(true)
      setLoading(false)
      return
    }

    const data = todayRes.data
    const todays = cleanTasks(data?.tasks)
    setLoadError(false)
    setTasks(todays)
    if (!eveningDirty.current) {
      setEveningText(data?.evening_text ?? '')
      setAiVerdict(data?.ai_verdict ?? null)
    }

    // Yesterday's unfinished priorities, offered again this morning.
    const have = new Set(todays.map((t) => t.text.trim().toLowerCase()))
    const unfinished = cleanTasks(yesterdayRes.data?.tasks)
      .filter((t) => !t.done && !have.has(t.text.trim().toLowerCase()))
      .map((t) => t.text.trim())
    setCarryOver(Array.from(new Set(unfinished)))
    setLoading(false)
  }, [supabase, router, today])

  useEffect(() => {
    router.prefetch('/dashboard')
    const now = new Date()
    setTab(now.getHours() >= 15 ? 'evening' : 'morning')
    setDateLabel(now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))
    setSpeechSupported(!!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition))
    load()
    return () => { try { recognitionRef.current?.stop() } catch { /* already stopped */ } }
  }, [load, router])

  useOnRefresh(() => (submitting ? undefined : load()))

  /** Saves the task list. Resolves false when the write failed. */
  async function persistTasks(updated: CheckinTask[]): Promise<boolean> {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return false
      const { error } = await supabase.from('daily_checkins').upsert({
        user_id: user.id,
        date: today,
        tasks: updated,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,date' })
      return !error
    } catch {
      return false
    }
  }

  /** Optimistic change that rolls back if the save fails. */
  function commitTasks(updated: CheckinTask[], previous: CheckinTask[]) {
    const seq = ++saveSeq.current
    setTasks(updated)
    persistTasks(updated).then((ok) => {
      if (ok) return
      // A later edit has already replaced this one; leave its state alone.
      if (seq === saveSeq.current) setTasks(previous)
      toast.error('Could not save', { description: 'Check your connection and try again.', id: 'checkin-save' })
    })
  }

  function addTask() {
    const text = newTask.trim().slice(0, MAX_TASK_LENGTH)
    if (!text || tasks.length >= MAX_TASKS) return
    haptic('light')
    commitTasks([...tasks, { text, done: false }], tasks)
    setNewTask('')
    setCarryOver((prev) => prev.filter((t) => t.toLowerCase() !== text.toLowerCase()))
  }

  function addCarryOver(texts: string[]) {
    const room = MAX_TASKS - tasks.length
    const picked = texts.slice(0, Math.max(0, room))
    if (picked.length === 0) {
      toast({ title: `${MAX_TASKS} priorities is the limit`, description: 'Remove one to add another.' })
      return
    }
    haptic('light')
    commitTasks([...tasks, ...picked.map((text) => ({ text: text.slice(0, MAX_TASK_LENGTH), done: false }))], tasks)
    setCarryOver((prev) => prev.filter((t) => !picked.includes(t)))
  }

  function toggleTask(i: number) {
    const updated = tasks.map((t, j) => (j === i ? { ...t, done: !t.done } : t))
    haptic(updated[i].done ? 'success' : 'light')
    commitTasks(updated, tasks)
  }

  function removeTask(i: number) {
    const previous = tasks
    const removed = tasks[i]
    commitTasks(tasks.filter((_, j) => j !== i), previous)
    toast({
      title: 'Task removed',
      description: removed.text.length > 60 ? `${removed.text.slice(0, 60)}…` : removed.text,
      action: {
        label: 'Undo',
        onClick: () => {
          const current = tasksRef.current
          if (current.length >= MAX_TASKS) return
          const restored = [...current]
          restored.splice(Math.min(i, restored.length), 0, removed)
          commitTasks(restored, current)
        },
      },
    })
  }

  async function saveMorning() {
    if (leaving) return
    setLeaving(true)
    const ok = await persistTasks(tasks)
    if (!ok) {
      setLeaving(false)
      toast.error('Could not save your plan', { description: 'Check your connection and try again.' })
      return
    }
    haptic('success')
    toast.success(
      tasks.length ? 'Morning plan saved' : 'Check-in saved',
      tasks.length ? { description: `${tasks.length} ${tasks.length === 1 ? 'priority' : 'priorities'} for today.` } : undefined,
    )
    router.push('/dashboard')
  }

  async function submitEvening() {
    const text = eveningText.trim()
    if (!text || submitting) return
    stopSpeech()
    setSubmitting(true)

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/auth'); return }

      // Ask for the verdict. Whatever happens, the notes are saved.
      let verdict: string | null = null
      let failure: string | null = null
      try {
        const res = await fetch('/api/ai/evening-verdict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: user.id, eveningText, tasks, date: today }),
        })
        const data = await res.json().catch(() => ({} as any))
        if (res.ok && typeof data.verdict === 'string' && data.verdict.trim()) verdict = data.verdict
        else failure = typeof data?.error === 'string' ? data.error : 'The verdict could not be written right now.'
      } catch {
        failure = 'Check your connection and try again.'
      }

      const { error } = await supabase.from('daily_checkins').upsert({
        user_id: user.id,
        date: today,
        tasks,
        evening_text: eveningText,
        ...(verdict ? { ai_verdict: verdict } : {}),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,date' })

      if (!error) eveningDirty.current = false
      if (verdict) {
        setAiVerdict(verdict)
        haptic('success')
        window.scrollTo({ top: 0, behavior: 'auto' })
        if (error) toast.error('Verdict ready, but it could not be saved', { description: 'Copy it if you want to keep it.' })
        else toast.success('Evening review saved')
      } else if (error) {
        toast.error('Could not save your review', { description: 'Your notes are still here. Check your connection and try again.' })
      } else {
        toast.error('Notes saved — no verdict yet', { description: failure ?? undefined })
      }
    } finally {
      setSubmitting(false)
    }
  }

  function startSpeech() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      toast.error('Dictation is not available here', { description: 'Use the microphone key on your keyboard instead.' })
      return
    }
    try {
      const recognition = new SpeechRecognition()
      recognition.continuous = true
      recognition.interimResults = false
      recognition.lang = 'en-US'
      recognition.onresult = (e: any) => {
        // Only the results that are new in this event; earlier ones are
        // already in the text.
        let transcript = ''
        for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
          if (e.results[i].isFinal !== false) transcript += `${e.results[i][0].transcript} `
        }
        transcript = transcript.trim()
        if (!transcript) return
        eveningDirty.current = true
        setEveningText((prev) => (prev + (prev && !/\s$/.test(prev) ? ' ' : '') + transcript).slice(0, MAX_EVENING_LENGTH))
      }
      recognition.onerror = (e: any) => {
        if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
          toast.error('Microphone access is off', { description: 'Allow the microphone for NAFS, or use the keyboard mic key.' })
        } else if (e?.error && e.error !== 'aborted' && e.error !== 'no-speech') {
          toast.error('Dictation stopped', { description: 'Use the microphone key on your keyboard instead.' })
        }
      }
      recognition.onend = () => { setRecording(false); recognitionRef.current = null }
      recognition.start()
      recognitionRef.current = recognition
      setRecording(true)
      haptic('medium')
    } catch {
      setRecording(false)
      toast.error('Dictation could not start')
    }
  }

  function stopSpeech() {
    try { recognitionRef.current?.stop() } catch { /* already stopped */ }
    setRecording(false)
  }

  const doneCount = tasks.filter((t) => t.done).length
  const allDone = tasks.length > 0 && doneCount === tasks.length
  const eveningStep = aiVerdict ? 3 : eveningText.trim() ? 2 : 1

  if (loading) return (
    <div className="page-shell-narrow page-stack" aria-busy="true" aria-label="Loading check-in">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-56 opacity-70" />
        </div>
      </div>
      <Skeleton className="h-[46px] w-full rounded-xl" />
      <Skeleton className="h-[96px] w-full rounded-2xl" />
      <SkeletonList rows={3} />
      <Skeleton className="h-[52px] w-full rounded-2xl" />
    </div>
  )

  if (loadError) return (
    <div className="page-shell-narrow page-stack">
      <PageHeader title="Daily check-in" subtitle={dateLabel} />
      <EmptyState
        icon={<ListChecks size={24} />}
        title="Could not load today's check-in"
        description="Check your connection and try again."
        action={
          <button type="button" className="btn btn-gold"
            onClick={() => { setLoading(true); load() }}>
            Try again
          </button>
        }
      />
    </div>
  )

  return (
    <div className="page-shell-narrow page-stack">
      <Celebration trigger={allDone} />

      <PageHeader title="Daily check-in" subtitle={dateLabel} />

      <Segmented<Tab>
        label="Check-in"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'morning', label: 'Morning plan', icon: <Sun size={16} aria-hidden className={tab === 'morning' ? 'text-gold' : undefined} /> },
          { value: 'evening', label: 'Evening review', icon: <Moon size={16} aria-hidden className={tab === 'evening' ? 'text-gold' : undefined} /> },
        ]}
        className="[&_.segmented-item]:min-h-[44px] [&_.segmented-item]:text-sm"
      />

      {/* ---------------- Morning plan ---------------- */}
      {tab === 'morning' && (
        <div className="anim-fade space-y-4">
          {/* Where the plan stands */}
          <section className="nafs-card flex items-center gap-4 p-4" aria-label="Today's plan">
            <ProgressRing value={doneCount} max={Math.max(tasks.length, 1)} size={64}
              color={allDone ? '#34d399' : '#C9A227'}
              label={`${doneCount} of ${tasks.length} priorities done`}>
              <span className="stat-value text-lg">{doneCount}<span className="text-sm font-medium text-muted-foreground">/{tasks.length}</span></span>
            </ProgressRing>
            <div className="min-w-0 flex-1">
              <h2 className="section-title">
                {tasks.length === 0 ? 'What matters most today?'
                  : allDone ? 'Everything done'
                  : `${tasks.length} ${tasks.length === 1 ? 'priority' : 'priorities'} planned`}
              </h2>
              <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                {tasks.length === 0 ? 'Pick 3 to 5. You will review them tonight.'
                  : allDone ? 'Close the day with your evening review.'
                  : `${tasks.length - doneCount} left. Changes save as you go.`}
              </p>
            </div>
          </section>

          {/* Unfinished from yesterday */}
          {carryOver.length > 0 && tasks.length < MAX_TASKS && (
            <section className="nafs-card p-4" aria-labelledby="carry-title">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="carry-title" className="section-header flex min-w-0 items-center gap-2">
                  <History size={14} aria-hidden className="flex-shrink-0 text-gold" />
                  <span className="truncate">Unfinished yesterday</span>
                </h2>
                {carryOver.length > 1 && (
                  <button type="button" onClick={() => addCarryOver(carryOver)}
                    className="btn btn-ghost btn-sm -my-1.5 -mr-2 text-gold">
                    Add all
                  </button>
                )}
              </div>
              <ul className="space-y-2">
                {carryOver.map((text) => (
                  <li key={text}>
                    <button type="button" onClick={() => addCarryOver([text])}
                      aria-label={`Add to today: ${text}`}
                      className="pressable flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-3.5 py-2 text-left active:bg-white/[0.08]">
                      <Plus size={16} aria-hidden className="flex-shrink-0 text-gold" />
                      <span className="min-w-0 flex-1 text-[15px] leading-snug text-foreground [overflow-wrap:anywhere]">{text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Task list */}
          {tasks.length > 0 ? (
            <ul className="nafs-card list-group">
              {tasks.map((task, i) => (
                <li key={`${i}-${task.text}`} className="flex items-stretch">
                  <button type="button" onClick={() => toggleTask(i)}
                    role="checkbox" aria-checked={task.done}
                    className={cn('list-row min-w-0 flex-1 pr-1', task.done && 'bg-emerald-500/[0.06]')}>
                    <TaskCheck done={task.done} />
                    <span className={cn('min-w-0 flex-1 text-[15px] leading-snug transition-colors [overflow-wrap:anywhere]',
                      task.done ? 'text-muted-foreground line-through' : 'text-foreground')}>
                      {task.text}
                    </span>
                  </button>
                  <button type="button" onClick={() => removeTask(i)}
                    aria-label={`Remove task: ${task.text}`}
                    className="icon-btn my-auto mr-1.5 active:text-red-300">
                    <X size={18} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : carryOver.length === 0 ? (
            <EmptyState
              icon={<ListChecks size={24} />}
              title="No priorities yet"
              description="Add the few things that would make today a win."
            />
          ) : null}

          {/* Add task */}
          {tasks.length < MAX_TASKS ? (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addTask(); taskInputRef.current?.focus() }}>
              <input
                ref={taskInputRef}
                type="text"
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                maxLength={MAX_TASK_LENGTH}
                placeholder={tasks.length === 0 ? 'First priority…' : 'Add another…'}
                aria-label="Add a priority"
                enterKeyHint="done"
                autoComplete="off"
                className="log-input min-w-0 flex-1"
              />
              <button type="submit" disabled={!newTask.trim()} aria-label="Add priority"
                className="btn btn-teal h-12 w-12 flex-shrink-0 px-0">
                <Plus size={20} aria-hidden />
              </button>
            </form>
          ) : (
            <p className="px-1 text-center text-[13px] text-muted-foreground">
              {MAX_TASKS} priorities is the limit. Fewer, done well, beats a long list.
            </p>
          )}

          <button type="button" onClick={saveMorning} disabled={leaving} aria-busy={leaving}
            className="btn btn-gold btn-lg btn-block">
            {leaving
              ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Saving…</>
              : <>Save morning plan <ArrowRight size={18} aria-hidden /></>}
          </button>
        </div>
      )}

      {/* ---------------- Evening review ---------------- */}
      {tab === 'evening' && (
        <div className="anim-fade space-y-4">
          <EveningSteps step={eveningStep} />

          {!aiVerdict ? (
            <>
              {/* Step 1: morning priorities */}
              {tasks.length > 0 && (
                <section aria-labelledby="evening-tasks">
                  <div className="section-row">
                    <h2 id="evening-tasks" className="section-header">Did you do them?</h2>
                    <span className={cn('badge tabular-nums', allDone && 'badge-green')}>{doneCount}/{tasks.length}</span>
                  </div>
                  <div className="nafs-card list-group">
                    {tasks.map((task, i) => (
                      <button key={`${i}-${task.text}`} type="button" onClick={() => toggleTask(i)}
                        role="checkbox" aria-checked={task.done}
                        className={cn('list-row min-h-[52px]', task.done && 'bg-emerald-500/[0.06]')}>
                        <TaskCheck done={task.done} />
                        <span className={cn('min-w-0 flex-1 text-[15px] leading-snug transition-colors [overflow-wrap:anywhere]',
                          task.done ? 'text-muted-foreground line-through' : 'text-foreground')}>{task.text}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Step 2: the day in your words */}
              <section aria-labelledby="evening-notes">
                <div className="px-1">
                  <h2 id="evening-notes" className="section-title">Tell me about your day</h2>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    What you did, what you skipped, how it felt. The coach compares it to your habits and goals.
                  </p>
                </div>

                <div className="relative mt-3">
                  <textarea
                    value={eveningText}
                    onChange={(e) => { eveningDirty.current = true; setEveningText(e.target.value) }}
                    maxLength={MAX_EVENING_LENGTH}
                    placeholder="Today I worked on… I missed… The hardest part was…"
                    aria-labelledby="evening-notes"
                    rows={6}
                    disabled={submitting}
                    className={cn('log-input', speechSupported && 'pb-14')}
                  />
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={recording ? stopSpeech : startSpeech}
                      disabled={submitting}
                      aria-label={recording ? 'Stop dictation' : 'Dictate with your voice'}
                      aria-pressed={recording}
                      className={cn(
                        'pressable absolute bottom-2 right-2 flex h-11 items-center justify-center gap-2 rounded-xl transition-colors',
                        recording
                          ? 'bg-red-500 px-3.5 text-sm font-semibold text-white'
                          : 'w-11 border border-white/10 bg-white/[0.08] text-foreground active:bg-white/[0.14]',
                      )}>
                      {recording
                        ? <><Square size={14} fill="currentColor" aria-hidden /> Stop</>
                        : <Mic size={18} aria-hidden />}
                    </button>
                  )}
                </div>

                <div className="mt-1.5 flex min-h-[20px] items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
                  {recording ? (
                    <span role="status" className="flex items-center gap-2 font-medium text-red-300">
                      <span aria-hidden className="h-2 w-2 flex-shrink-0 animate-pulse rounded-full bg-red-400" />
                      Listening…
                    </span>
                  ) : <span />}
                  {eveningText.length > MAX_EVENING_LENGTH - 500 && (
                    <span className="tabular-nums">{eveningText.length} / {MAX_EVENING_LENGTH}</span>
                  )}
                </div>
              </section>

              <button
                type="button"
                onClick={submitEvening}
                disabled={!eveningText.trim() || submitting}
                aria-busy={submitting}
                className="btn btn-gold btn-lg btn-block">
                {submitting
                  ? <><Loader2 size={18} className="animate-spin" aria-hidden /> Reading your day…</>
                  : <>Get my verdict <ArrowRight size={18} aria-hidden /></>}
              </button>
              {submitting && (
                <p className="text-center text-xs text-muted-foreground" role="status">
                  This usually takes a few seconds. Keep the app open.
                </p>
              )}
            </>
          ) : (
            /* Step 3: the verdict */
            <div className="anim-up space-y-4">
              <article className="nafs-card-gold p-5">
                <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-gold">
                  <Scale size={18} aria-hidden /> Today&apos;s verdict
                </h2>
                <div className="selectable text-[15px] leading-relaxed text-foreground">
                  <RichText text={aiVerdict} />
                </div>
              </article>

              {tasks.length > 0 && (
                <div className="nafs-card flex items-center gap-4 p-4">
                  <ProgressRing value={doneCount} max={tasks.length} size={56}
                    color={allDone ? '#34d399' : '#C9A227'}
                    label={`${doneCount} of ${tasks.length} priorities done`}>
                    <span className="stat-value text-base">{Math.round((doneCount / tasks.length) * 100)}%</span>
                  </ProgressRing>
                  <div className="min-w-0 flex-1">
                    <p className="section-title tabular-nums">{doneCount} of {tasks.length} priorities done</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      {allDone ? 'A clean day.' : `${tasks.length - doneCount} carried into tomorrow's plan.`}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row-reverse">
                <button type="button" onClick={() => router.push('/dashboard')}
                  className="btn btn-gold btn-lg btn-block sm:flex-1">
                  Back to home
                </button>
                <button type="button" onClick={() => setAiVerdict(null)}
                  className="btn btn-secondary btn-lg btn-block sm:flex-1">
                  <PenLine size={16} aria-hidden /> Edit evening notes
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function TaskCheck({ done }: { done: boolean }) {
  return (
    <span aria-hidden className={cn(
      'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-150',
      done ? 'border-emerald-400 bg-emerald-400' : 'border-white/30',
    )}>
      {done && <Check size={14} strokeWidth={3} className="anim-pop text-[#0b1a2b]" />}
    </span>
  )
}

const EVENING_STEPS = ['Priorities', 'Reflect', 'Verdict'] as const

/** Where the evening review stands: three labelled steps. */
function EveningSteps({ step }: { step: number }) {
  return (
    <ol className="flex items-center gap-2 px-1" aria-label={`Step ${step} of 3: ${EVENING_STEPS[step - 1]}`}>
      {EVENING_STEPS.map((label, i) => {
        const n = i + 1
        const state = n < step ? 'done' : n === step ? 'current' : 'todo'
        return (
          <li key={label} className="flex min-w-0 flex-1 flex-col gap-1.5" aria-current={state === 'current' ? 'step' : undefined}>
            <span className={cn('h-1 rounded-full transition-colors duration-200',
              state === 'todo' ? 'bg-white/10' : 'bg-gold')} />
            <span className={cn('flex items-center gap-1 truncate text-[11px] font-semibold uppercase tracking-[0.08em]',
              state === 'current' ? 'text-gold' : state === 'done' ? 'text-foreground/80' : 'text-muted-foreground')}>
              {state === 'done' && <Check size={11} strokeWidth={3} aria-hidden />}
              <span className="truncate">{label}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
