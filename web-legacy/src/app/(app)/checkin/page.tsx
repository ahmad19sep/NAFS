'use client'

export const dynamic = 'force-dynamic'

import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Mic, MicOff, Plus, Check, X, Sun, Moon, Scale, ArrowRight, Loader2, ListChecks } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'
import { cn, todayString } from '@/lib/utils'

export default function CheckinPage() {
  const router = useRouter()
  const supabase = createClient()

  const [tab, setTab] = useState<'morning' | 'evening'>(() =>
    new Date().getHours() >= 15 ? 'evening' : 'morning'
  )

  const today = todayString()
  const [loading, setLoading] = useState(true)
  const [checkin, setCheckin] = useState<any>(null)

  // Morning state
  const [tasks, setTasks] = useState<{ text: string; done: boolean }[]>([])
  const [newTask, setNewTask] = useState('')

  // Evening state
  const [eveningText, setEveningText] = useState('')
  const [recording, setRecording] = useState(false)
  const [aiVerdict, setAiVerdict] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  useEffect(() => {
    router.prefetch('/dashboard')
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/auth'); return }

      const { data } = await supabase
        .from('daily_checkins')
        .select('*')
        .eq('user_id', user.id)
        .eq('date', today)
        .single()

      if (data) {
        setCheckin(data)
        setTasks(data.tasks ?? [])
        setEveningText(data.evening_text ?? '')
        setAiVerdict(data.ai_verdict ?? null)
      }
      setLoading(false)
    }
    load()
  }, [])

  async function persistTasks(updated: { text: string; done: boolean }[]) {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    await supabase.from('daily_checkins').upsert({
      user_id: user.id,
      date: today,
      tasks: updated,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,date' })
  }

  async function saveMorning() {
    await persistTasks(tasks)
    router.push('/dashboard')
  }

  function addTask() {
    if (!newTask.trim()) return
    const updated = [...tasks, { text: newTask.trim(), done: false }]
    setTasks(updated)
    setNewTask('')
    persistTasks(updated)   // auto-save immediately
  }

  function toggleTask(i: number) {
    const updated = [...tasks]
    updated[i] = { ...updated[i], done: !updated[i].done }
    setTasks(updated)
    persistTasks(updated)   // auto-save immediately
  }

  function removeTask(i: number) {
    const updated = tasks.filter((_, j) => j !== i)
    setTasks(updated)
    persistTasks(updated)
  }

  async function submitEvening() {
    if (!eveningText.trim()) return
    setSubmitting(true)

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    // Get AI verdict
    try {
      const res = await fetch('/api/ai/evening-verdict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, eveningText, tasks, date: today }),
      })
      const { verdict } = await res.json()
      setAiVerdict(verdict)

      await supabase.from('daily_checkins').upsert({
        user_id: user.id,
        date: today,
        tasks,
        evening_text: eveningText,
        ai_verdict: verdict,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,date' })
    } catch {}

    setSubmitting(false)
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data)
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        // Convert voice to text using Web Speech API (already captured via SpeechRecognition below)
      }
      mediaRef.current = recorder
      recorder.start()
      setRecording(true)
    } catch {}
  }

  function stopRecording() {
    mediaRef.current?.stop()
    setRecording(false)
  }

  function startSpeechRecognition() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      alert('Speech recognition not supported on this browser. Try Chrome on Android.')
      return
    }
    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = false
    recognition.lang = 'en-US'
    recognition.onresult = (e: any) => {
      const transcript = Array.from(e.results).map((r: any) => r[0].transcript).join(' ')
      setEveningText((prev) => prev + (prev ? ' ' : '') + transcript)
    }
    recognition.onend = () => setRecording(false)
    recognition.start()
    setRecording(true)
    ;(window as any)._nafsRecognition = recognition
  }

  function stopSpeech() {
    ;(window as any)._nafsRecognition?.stop()
    setRecording(false)
  }

  const doneCount = tasks.filter((t) => t.done).length

  if (loading) return (
    <div className="page-shell-narrow page-stack" aria-busy="true" aria-label="Loading check-in">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-56 opacity-70" />
        </div>
      </div>
      <Skeleton className="h-[46px] w-full rounded-xl" />
      <div className="space-y-2">
        <Skeleton className="h-5 w-60" />
        <Skeleton className="h-3.5 w-48 opacity-70" />
      </div>
      <SkeletonList rows={3} />
      <Skeleton className="h-[52px] w-full rounded-2xl" />
    </div>
  )

  return (
    <div className="page-shell-narrow page-stack">
      {/* Header */}
      <PageHeader
        title="Daily Check-in"
        subtitle={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
        actions={
          <span className="badge tabular-nums">
            {new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
          </span>
        }
      />

      {/* Tab switcher */}
      <div className="segmented" role="tablist" aria-label="Check-in">
        <button type="button" role="tab" id="checkin-tab-morning" aria-controls="checkin-panel"
          aria-selected={tab === 'morning'} onClick={() => setTab('morning')}
          className="segmented-item min-h-[44px] px-2 text-sm">
          <Sun size={16} aria-hidden className={tab === 'morning' ? 'text-gold' : undefined} /> Morning plan
        </button>
        <button type="button" role="tab" id="checkin-tab-evening" aria-controls="checkin-panel"
          aria-selected={tab === 'evening'} onClick={() => setTab('evening')}
          className="segmented-item min-h-[44px] px-2 text-sm">
          <Moon size={16} aria-hidden className={tab === 'evening' ? 'text-gold' : undefined} /> Evening review
        </button>
      </div>

      <div id="checkin-panel" role="tabpanel" aria-labelledby={`checkin-tab-${tab}`}>

        {/* Morning plan */}
        {tab === 'morning' && (
          <div className="space-y-4">
            <div className="px-1">
              <h2 className="section-title">What are your top tasks today?</h2>
              <p className="mt-1 text-[13px] text-muted-foreground">Keep it to 3–5. You&apos;ll review them tonight.</p>
            </div>

            {/* Task list */}
            {tasks.length > 0 ? (
              <ul className="nafs-card list-group">
                {tasks.map((task, i) => (
                  <li key={i} className="flex items-stretch">
                    <button type="button" onClick={() => toggleTask(i)}
                      role="checkbox" aria-checked={task.done}
                      className={cn('list-row min-w-0 flex-1 pr-1', task.done && 'bg-emerald-500/[0.06]')}>
                      <span aria-hidden className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                        task.done ? 'border-emerald-400 bg-emerald-400' : 'border-white/30'
                      )}>
                        {task.done && <Check size={14} strokeWidth={3} className="text-[#0b1a2b]" />}
                      </span>
                      <span className={cn('min-w-0 flex-1 text-[15px] leading-snug [overflow-wrap:anywhere]',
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
            ) : (
              <EmptyState
                icon={<ListChecks size={24} />}
                title="No tasks yet"
                description="Add at least one task to plan your day."
              />
            )}

            {/* Add task */}
            {tasks.length < 7 && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newTask}
                  onChange={(e) => setNewTask(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addTask() }}
                  placeholder="Add a task…"
                  aria-label="Add a task"
                  enterKeyHint="done"
                  className="log-input min-w-0 flex-1"
                />
                <button type="button" onClick={addTask} disabled={!newTask.trim()} aria-label="Add task"
                  className="btn btn-teal h-12 w-12 flex-shrink-0 px-0">
                  <Plus size={20} aria-hidden />
                </button>
              </div>
            )}

            <button type="button" onClick={saveMorning}
              className="btn btn-gold btn-lg btn-block">
              Save morning plan <ArrowRight size={18} aria-hidden />
            </button>
          </div>
        )}

        {/* Evening review */}
        {tab === 'evening' && (
          <div className="space-y-4">
            {!aiVerdict ? (
              <>
                <div className="px-1">
                  <h2 className="section-title">Tell me about your day</h2>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    Speak or type — what did you do, what did you skip, how did you feel?
                    AI will compare it to your goals and habits.
                  </p>
                </div>

                {/* Tasks review */}
                {tasks.length > 0 && (
                  <section>
                    <div className="section-row">
                      <h3 className="section-header">Morning tasks — did you do them?</h3>
                      <span className="badge tabular-nums">{doneCount}/{tasks.length}</span>
                    </div>
                    <div className="nafs-card list-group">
                      {tasks.map((task, i) => (
                        <button key={i} type="button" onClick={() => toggleTask(i)}
                          role="checkbox" aria-checked={task.done}
                          className="list-row min-h-[48px]">
                          <span aria-hidden className={cn('flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                            task.done ? 'border-emerald-400 bg-emerald-400' : 'border-white/30'
                          )}>
                            {task.done && <Check size={12} strokeWidth={3} className="text-[#0b1a2b]" />}
                          </span>
                          <span className={cn('min-w-0 flex-1 text-[15px] leading-snug [overflow-wrap:anywhere]',
                            task.done ? 'text-muted-foreground line-through' : 'text-foreground')}>{task.text}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {/* Voice / text input */}
                <div className="relative">
                  <textarea
                    value={eveningText}
                    onChange={(e) => setEveningText(e.target.value)}
                    placeholder="Today I worked on… I missed… I felt… The hardest part was…"
                    aria-label="Tell me about your day"
                    rows={6}
                    className="log-input pb-14"
                  />
                  <button
                    type="button"
                    onClick={recording ? stopSpeech : startSpeechRecognition}
                    aria-label={recording ? 'Stop recording' : 'Dictate with your voice'}
                    aria-pressed={recording}
                    className={cn(
                      'pressable absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-xl transition-colors',
                      recording
                        ? 'bg-red-500 text-white'
                        : 'border border-white/10 bg-white/[0.08] text-foreground active:bg-white/[0.14]'
                    )}>
                    {recording ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
                  </button>
                </div>

                {recording && (
                  <div role="status" className="notice notice-error items-center">
                    <span aria-hidden className="h-2 w-2 flex-shrink-0 animate-pulse rounded-full bg-red-400" />
                    Recording… tap mic to stop
                  </div>
                )}

                <button
                  type="button"
                  onClick={submitEvening}
                  disabled={!eveningText.trim() || submitting}
                  aria-busy={submitting}
                  className="btn btn-gold btn-lg btn-block">
                  {submitting
                    ? <><Loader2 size={18} className="animate-spin" aria-hidden /> AI is analyzing your day…</>
                    : <>Get AI verdict <ArrowRight size={18} aria-hidden /></>}
                </button>
              </>
            ) : (
              /* AI verdict */
              <div className="anim-fade space-y-4">
                <article className="nafs-card-gold p-5">
                  <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-gold">
                    <Scale size={18} aria-hidden /> Today&apos;s Verdict
                  </h2>
                  <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">{aiVerdict}</p>
                </article>

                {tasks.length > 0 && (
                  <div className="nafs-card p-4">
                    <p className="section-header mb-3">Task completion</p>
                    <div className="flex items-center gap-4">
                      <div className="stat-value text-3xl text-gold">
                        {doneCount}/{tasks.length}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="progress-track h-2">
                          <div className="progress-fill"
                            style={{ width: `${tasks.length ? (doneCount / tasks.length) * 100 : 0}%` }} />
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground">tasks completed</p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row-reverse">
                  <button type="button" onClick={() => router.push('/dashboard')}
                    className="btn btn-gold btn-block sm:flex-1">
                    Back to home
                  </button>
                  <button type="button" onClick={() => setAiVerdict(null)}
                    className="btn btn-secondary btn-block sm:flex-1">
                    Edit evening notes
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
