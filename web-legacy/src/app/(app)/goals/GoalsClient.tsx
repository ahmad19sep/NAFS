'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  Plus, Minus, ChevronRight, Sparkles, Trash2, Target, Calendar, TrendingUp, Check, Compass,
  RefreshCw, AlertTriangle, Rocket, X, Flame, ArrowRight, Loader2, ArrowUpDown, ListChecks,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import Sheet from '@/components/ui/Sheet'
import SwipeRow from '@/components/ui/SwipeRow'
import ProgressRing from '@/components/ui/ProgressRing'
import { celebrate } from '@/components/ui/Celebration'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import {
  type GoalType, GOAL_TYPES, GOAL_TYPE_BY_KEY, GOAL_CATEGORIES,
  defaultDeadlineFor, daysUntilDeadline, progressFromMilestones,
} from '@/lib/goals'
import { usePersistentState } from '../habits/_lib/usePersistentState'
import { useUndoableDelete } from '../habits/_lib/useUndoableDelete'
import { formatDay } from '../habits/_lib/dates'

interface Milestone {
  id: string
  goal_id: string
  title: string
  done: boolean
  done_at: string | null
  target_date: string | null
  created_at?: string
}

interface AiAlignment {
  score: number
  doing_well: string
  missing: string
  suggested_action: string
  analyzed_at: string
}

interface AiStarterPack {
  summary: string
  suggested_tasks: Array<{ title: string; priority: 'low' | 'medium' | 'high' }>
  suggested_habits: Array<{
    name: string; emoji: string; type: 'simple' | 'counter' | 'duration'
    target_value?: number; unit?: string; time_target_mins?: number
  }>
  suggested_challenges?: Array<{
    title: string; emoji: string; reason: string
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'
    duration_days: number
  }>
  generated_at: string
}

interface Goal {
  id: string
  title: string
  emoji: string
  description: string
  goal_type: GoalType
  category: string | null
  start_date: string
  deadline: string | null
  progress_pct: number
  ai_plan: string | null
  ai_alignment: AiAlignment | null
  ai_starter_pack: AiStarterPack | null
  linked_habit_ids: string[]
  goal_milestones: Milestone[]
  target_value: number | null
  current_value: number | null
  unit: string | null
  created_at: string
}

interface Habit { id: string; name: string; emoji: string; current_streak: number }

interface Props {
  userId: string
  goals: Goal[]
  habits: Habit[]
  today: string
}

/** Local, not-yet-confirmed changes. Dropped as soon as fresh server data lands. */
interface Optimistic {
  milestones: Record<string, { done: boolean; done_at: string | null }>
  removedMilestones: string[]
  current: Record<string, number>
  pct: Record<string, number>
  starterDismissed: string[]
}
const NO_OPTIMISTIC: Optimistic = { milestones: {}, removedMilestones: [], current: {}, pct: {}, starterDismissed: [] }

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const next = { ...rec }
  delete next[key]
  return next
}

const TYPE_TONE: Record<GoalType, { card: string; label: string; ring: string }> = {
  weekly:    { card: 'from-cyan-500/10 via-white/[0.03] to-transparent border-cyan-400/20',       label: 'text-cyan-300',    ring: '#22d3ee' },
  monthly:   { card: 'from-gold/10 via-white/[0.03] to-transparent border-gold/25',                label: 'text-gold',        ring: '#C9A227' },
  quarterly: { card: 'from-pink-500/10 via-white/[0.03] to-transparent border-pink-400/20',       label: 'text-pink-300',    ring: '#f472b6' },
  yearly:    { card: 'from-emerald-500/10 via-white/[0.03] to-transparent border-emerald-400/20', label: 'text-emerald-300', ring: '#34d399' },
  long_term: { card: 'from-violet-500/10 via-white/[0.03] to-transparent border-violet-400/20',   label: 'text-violet-300',  ring: '#a78bfa' },
}

type TabKey = 'all' | GoalType
const TAB_KEYS: readonly TabKey[] = ['all', 'weekly', 'monthly', 'quarterly', 'yearly', 'long_term']
type StarterTask = AiStarterPack['suggested_tasks'][number]
type StarterHabit = AiStarterPack['suggested_habits'][number]

const SORTS = ['newest', 'deadline', 'progress'] as const
type Sort = typeof SORTS[number]
const SORT_LABEL: Record<Sort, string> = { newest: 'Newest', deadline: 'Deadline', progress: 'Progress' }

function clampPct(n: number | null | undefined): number {
  return Math.min(100, Math.max(0, Math.round(n ?? 0)))
}

function deadlineText(daysLeft: number | null): string {
  if (daysLeft === null) return ''
  if (daysLeft === 0) return 'due today'
  if (daysLeft > 0) return `${daysLeft} day${daysLeft !== 1 ? 's' : ''} left`
  return `${Math.abs(daysLeft)} day${Math.abs(daysLeft) !== 1 ? 's' : ''} overdue`
}

export default function GoalsClient({ userId, goals, habits, today }: Props) {
  const router = useRouter()
  const supabase = createClient()
  const toast = useToast()

  const [tab, setTab] = usePersistentState<TabKey>('nafs:goals:type', 'all', TAB_KEYS)
  const [sort, setSort] = usePersistentState<Sort>('nafs:goals:sort', 'newest', SORTS)

  // Create sheet. The form keeps its own state so typing never re-renders the list.
  const [showCreate, setShowCreate] = useState(false)
  const closeCreate = useCallback(() => setShowCreate(false), [])
  const openCreate = useCallback(() => setShowCreate(true), [])

  // Detail sheet. The id outlives `open` so the content is still there while
  // the sheet animates out.
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const openDetail = useCallback((id: string) => { setDetailId(id); setDetailOpen(true) }, [])
  const closeDetail = useCallback(() => setDetailOpen(false), [])

  // Per-goal UI
  const [generatingPlan, setGeneratingPlan] = useState<string | null>(null)
  const [analyzingAlignment, setAnalyzingAlignment] = useState<string | null>(null)
  const [generatingStarter, setGeneratingStarter] = useState<string | null>(null)
  const [addingItemKey, setAddingItemKey] = useState<string | null>(null)
  const [addedItemKeys, setAddedItemKeys] = useState<Set<string>>(new Set())

  const refresh = useCallback(() => router.refresh(), [router])
  const { hidden: deleted, remove } = useUndoableDelete(refresh)

  // ---- optimistic layer ----
  const [optimistic, setOptimistic] = useState<Optimistic>(NO_OPTIMISTIC)
  const pendingWrites = useRef(0)
  const writeChain = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    // Fresh server data arrived and nothing is in flight: it is the truth now.
    if (pendingWrites.current === 0) setOptimistic(NO_OPTIMISTIC)
  }, [goals])

  /**
   * Queue a write. Writes run strictly in order (so rapid taps cannot land
   * out of order) and the page refreshes once the queue is empty.
   */
  async function track(fn: () => Promise<void>) {
    pendingWrites.current += 1
    const run = writeChain.current.then(fn)
    writeChain.current = run.catch(() => {})
    try {
      await run
    } finally {
      pendingWrites.current -= 1
      if (pendingWrites.current === 0) router.refresh()
    }
  }

  const visibleGoals = useMemo(() => {
    const { milestones, removedMilestones, current, pct, starterDismissed } = optimistic
    return goals
      .filter((g) => !deleted.has(g.id))
      .map((g) => {
        const ms = (g.goal_milestones ?? [])
          .filter((m) => !removedMilestones.includes(m.id))
          .map((m) => (m.id in milestones ? { ...m, ...milestones[m.id] } : m))
          // Oldest first, so a restored milestone returns to where it was.
          .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
        return {
          ...g,
          goal_milestones: ms,
          current_value: g.id in current ? current[g.id] : g.current_value,
          progress_pct: clampPct(g.id in pct ? pct[g.id] : g.progress_pct),
          ai_starter_pack: starterDismissed.includes(g.id) ? null : g.ai_starter_pack,
        }
      })
  }, [goals, optimistic, deleted])

  // ---- update ----
  function toggleMilestone(milestoneId: string, currentlyDone: boolean, goal: Goal) {
    const newDone = !currentlyDone
    const doneAt = newDone ? new Date().toISOString() : null

    // Recompute progress
    const updated = goal.goal_milestones.map((m) =>
      m.id === milestoneId ? { ...m, done: newDone } : m
    )
    const pct = progressFromMilestones(updated)

    if (pct >= 100 && goal.progress_pct < 100) celebrate()
    else haptic(newDone ? 'success' : 'light')

    setOptimistic((o) => ({
      ...o,
      milestones: { ...o.milestones, [milestoneId]: { done: newDone, done_at: doneAt } },
      pct: { ...o.pct, [goal.id]: pct },
    }))

    return track(async () => {
      try {
        const { error: e1 } = await supabase.from('goal_milestones').update({
          done: newDone,
          done_at: doneAt,
        }).eq('id', milestoneId)
        if (e1) throw e1
        const { error: e2 } = await supabase.from('goals').update({ progress_pct: pct }).eq('id', goal.id)
        if (e2) throw e2
      } catch {
        setOptimistic((o) => ({
          ...o,
          milestones: without(o.milestones, milestoneId),
          pct: without(o.pct, goal.id),
        }))
        toast.error('Could not save that milestone', { description: 'Check your connection and try again.' })
      }
    })
  }

  /** Add a step to an existing goal. Resolves true once it is stored. */
  async function addMilestone(goal: Goal, title: string): Promise<boolean> {
    let ok = false
    await track(async () => {
      try {
        const { error } = await supabase.from('goal_milestones')
          .insert({ goal_id: goal.id, title, done: false })
        if (error) throw error
        ok = true
        // Milestones drive the percentage unless the goal tracks a number.
        if (goal.target_value == null) {
          const pct = progressFromMilestones([...goal.goal_milestones, { done: false }])
          if (pct !== goal.progress_pct) {
            await supabase.from('goals').update({ progress_pct: pct }).eq('id', goal.id)
          }
        }
      } catch {
        toast.error('Could not add that milestone', { description: 'Check your connection and try again.' })
      }
    })
    if (ok) haptic('light')
    return ok
  }

  function removeMilestone(m: Milestone, goal: Goal) {
    const rest = goal.goal_milestones.filter((x) => x.id !== m.id)
    const prevPct = goal.progress_pct
    const nextPct = goal.target_value == null && rest.length > 0 ? progressFromMilestones(rest) : prevPct

    haptic('medium')
    setOptimistic((o) => ({
      ...o,
      removedMilestones: [...o.removedMilestones, m.id],
      pct: { ...o.pct, [goal.id]: nextPct },
    }))

    let removed = false
    void track(async () => {
      try {
        const { error } = await supabase.from('goal_milestones').delete().eq('id', m.id)
        if (error) throw error
        removed = true
        if (nextPct !== prevPct) {
          await supabase.from('goals').update({ progress_pct: nextPct }).eq('id', goal.id)
        }
      } catch {
        setOptimistic((o) => ({
          ...o,
          removedMilestones: o.removedMilestones.filter((id) => id !== m.id),
          pct: without(o.pct, goal.id),
        }))
        toast.dismiss(`milestone-${m.id}`)
        toast.error('Could not remove that milestone', { description: 'Check your connection and try again.' })
      }
    })

    toast({
      id: `milestone-${m.id}`,
      title: 'Milestone removed',
      action: {
        label: 'Undo',
        // Queued behind the delete, so it always runs after it.
        onClick: () => {
          void track(async () => {
            if (!removed) return
            try {
              const { error } = await supabase.from('goal_milestones').insert({
                id: m.id,
                goal_id: m.goal_id,
                title: m.title,
                done: m.done,
                done_at: m.done_at,
                target_date: m.target_date,
                ...(m.created_at ? { created_at: m.created_at } : {}),
              })
              if (error) throw error
              if (nextPct !== prevPct) {
                await supabase.from('goals').update({ progress_pct: prevPct }).eq('id', goal.id)
              }
            } catch {
              toast.error('Could not bring that milestone back')
            }
          })
        },
      },
    })
  }

  function updateNumericProgress(goal: Goal, current: number) {
    const target = goal.target_value
    const pct = target ? Math.min(100, Math.round((current / target) * 100)) : null
    const update: any = { current_value: current }
    if (pct !== null) update.progress_pct = pct

    if (pct !== null && pct >= 100 && goal.progress_pct < 100) celebrate()

    setOptimistic((o) => ({
      ...o,
      current: { ...o.current, [goal.id]: current },
      pct: pct !== null ? { ...o.pct, [goal.id]: pct } : o.pct,
    }))

    return track(async () => {
      try {
        const { error } = await supabase.from('goals').update(update).eq('id', goal.id)
        if (error) throw error
      } catch {
        setOptimistic((o) => ({
          ...o,
          current: without(o.current, goal.id),
          pct: without(o.pct, goal.id),
        }))
        toast.error('Could not save your progress', { description: 'Check your connection and try again.' })
      }
    })
  }

  async function generateAIPlan(goal: Goal) {
    setGeneratingPlan(goal.id)
    try {
      const res = await fetch('/api/ai/goal-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: goal.title,
          description: goal.description,
          deadline: goal.deadline,
          linkedHabits: habits.filter((h) => goal.linked_habit_ids?.includes(h.id)).map((h) => h.name),
        }),
      })
      const { plan } = await res.json()
      if (plan) {
        await supabase.from('goals').update({ ai_plan: plan }).eq('id', goal.id)
        router.refresh()
      } else {
        toast.error('No plan came back', { description: 'Try again in a moment.' })
      }
    } catch {
      toast.error('Could not generate a plan', { description: 'Check your connection and try again.' })
    }
    setGeneratingPlan(null)
  }

  async function checkAlignment(goal: Goal) {
    setAnalyzingAlignment(goal.id)
    try {
      const res = await fetch('/api/ai/goal-alignment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goalId: goal.id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        toast.error('Alignment check failed', { description: b?.error || 'Try again in a moment.' })
      } else {
        router.refresh()
      }
    } catch (e: any) {
      toast.error('Alignment check failed', { description: e?.message || 'Network error' })
    }
    setAnalyzingAlignment(null)
  }

  async function generateStarterPack(goal: Goal) {
    setGeneratingStarter(goal.id)
    try {
      const res = await fetch('/api/ai/goal-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goalId: goal.id }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        toast.error('Starter pack failed', { description: b?.error || 'Try again in a moment.' })
      } else {
        router.refresh()
      }
    } catch (e: any) {
      toast.error('Starter pack failed', { description: e?.message || 'Network error' })
    }
    setGeneratingStarter(null)
  }

  function dismissStarterPack(goal: Goal) {
    setOptimistic((o) => ({ ...o, starterDismissed: [...o.starterDismissed, goal.id] }))
    return track(async () => {
      await supabase.from('goals').update({ ai_starter_pack: null }).eq('id', goal.id)
    })
  }

  async function addStarterTask(t: StarterTask, key: string) {
    setAddingItemKey(key)
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: t.title, priority: t.priority, type: 'daily' }),
      })
      if (res.ok) {
        setAddedItemKeys((s) => new Set(s).add(key))
        haptic('light')
      } else {
        toast.error('Could not add that task')
      }
    } catch {
      toast.error('Could not add that task', { description: 'Check your connection and try again.' })
    }
    setAddingItemKey(null)
  }

  async function addStarterHabit(h: StarterHabit, goal: Goal, key: string) {
    setAddingItemKey(key)
    try {
      const res = await fetch('/api/habits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          name: h.name,
          emoji: h.emoji || '⭐',
          type: h.type,
          target_value: h.target_value ?? 1,
          unit: h.unit ?? '',
          time_target_mins: h.time_target_mins ?? 0,
          category: goal.category || 'custom',
          score_weight: 2,
          schedule_kind: 'daily',
        }),
      })

      // Link the new habit to this goal so AI alignment sees the connection
      if (res.ok) {
        const body = await res.json().catch(() => ({}))
        const newHabitId: string | undefined = body?.habit?.id
        if (newHabitId) {
          const linked = Array.from(new Set([...(goal.linked_habit_ids ?? []), newHabitId]))
          await supabase.from('goals').update({ linked_habit_ids: linked }).eq('id', goal.id)
        }
        setAddedItemKeys((s) => new Set(s).add(key))
        haptic('light')
        router.refresh()
      } else {
        toast.error('Could not add that habit')
      }
    } catch {
      toast.error('Could not add that habit', { description: 'Check your connection and try again.' })
    }
    setAddingItemKey(null)
  }

  function deleteGoal(goal: Goal, fromSheet: boolean) {
    if (fromSheet) {
      setDetailOpen(false)
      // Let the sheet finish closing before the goal leaves the list.
      window.setTimeout(() => remove(goal.id, `/api/goals/${goal.id}`, 'Goal deleted'), 260)
    } else {
      remove(goal.id, `/api/goals/${goal.id}`, 'Goal deleted')
    }
  }

  // ---- Filter + counts ----
  const filtered = useMemo(() => {
    const list = tab === 'all' ? visibleGoals : visibleGoals.filter((g) => g.goal_type === tab)
    if (sort === 'progress') return [...list].sort((a, b) => b.progress_pct - a.progress_pct)
    if (sort === 'deadline') {
      // Soonest first; finished goals and goals with no date sink to the bottom.
      const rank = (g: Goal) => (g.progress_pct >= 100 ? 2 : g.deadline ? 0 : 1)
      return [...list].sort((a, b) =>
        rank(a) - rank(b) || (a.deadline ?? '').localeCompare(b.deadline ?? ''))
    }
    return list
  }, [visibleGoals, tab, sort])

  const tabCounts: Record<TabKey, number> = useMemo(() => {
    const c: any = { all: visibleGoals.length }
    GOAL_TYPES.forEach((t) => { c[t.key] = visibleGoals.filter((g) => g.goal_type === t.key).length })
    return c
  }, [visibleGoals])

  const summary = useMemo(() => {
    let done = 0
    let dueSoon = 0
    let overdue = 0
    let sum = 0
    for (const g of filtered) {
      sum += g.progress_pct
      if (g.progress_pct >= 100) { done++; continue }
      const left = daysUntilDeadline(g.deadline, today)
      if (left !== null && left < 0) overdue++
      else if (left !== null && left <= 7) dueSoon++
    }
    return {
      avg: filtered.length > 0 ? Math.round(sum / filtered.length) : 0,
      active: filtered.length - done,
      done,
      dueSoon,
      overdue,
    }
  }, [filtered, today])

  const tabMeta = tab === 'all' ? null : GOAL_TYPE_BY_KEY[tab]
  const detail = detailId ? visibleGoals.find((g) => g.id === detailId) : undefined

  function nextSort() {
    const next = SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length]
    haptic('light')
    setSort(next)
    toast({ id: 'goals-sort', title: `Sorted by ${SORT_LABEL[next].toLowerCase()}`, duration: 1600 })
  }

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Goals"
        subtitle={formatDay(today, { weekday: 'long', month: 'long', day: 'numeric' })}
        actions={
          <button type="button" onClick={openCreate} className="btn btn-gold">
            <Plus size={18} aria-hidden /> New
          </button>
        }
      />

      {/* Summary */}
      {visibleGoals.length > 0 && (
        <section aria-label="Goal progress" className="nafs-card flex items-center gap-4 p-4 anim-up">
          <ProgressRing value={summary.avg} size={76} strokeWidth={7}
            color={summary.avg >= 100 ? '#34d399' : '#C9A227'}
            label={`${summary.avg}% average progress`}>
            <span className="text-xl font-bold tabular-nums text-foreground">
              {summary.avg}<span className="text-xs font-semibold text-muted-foreground">%</span>
            </span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <p className="section-header truncate">
              {tabMeta ? `${tabMeta.label} goals` : 'All goals'} · average
            </p>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <SummaryStat value={summary.active} label="Active" />
              <SummaryStat value={summary.done} label="Done" tone={summary.done > 0 ? 'text-emerald-400' : undefined} />
              {summary.overdue > 0
                ? <SummaryStat value={summary.overdue} label="Overdue" tone="text-red-400" />
                : <SummaryStat value={summary.dueSoon} label="Due 7d" tone={summary.dueSoon > 0 ? 'text-orange-400' : undefined} />}
            </div>
          </div>
        </section>
      )}

      {/* Type filter + sort */}
      {visibleGoals.length > 0 && (
        <div className="flex items-center gap-2">
          <div className="scroll-x -ml-4 min-w-0 flex-1 pl-4 md:ml-0 md:pl-0" role="group" aria-label="Filter by goal type">
            <TabBtn label="All" count={tabCounts.all} active={tab === 'all'} onClick={() => setTab('all')} />
            {GOAL_TYPES.filter((t) => tabCounts[t.key] > 0 || tab === t.key).map((t) => (
              <TabBtn key={t.key} label={t.label}
                count={tabCounts[t.key]} active={tab === t.key} onClick={() => setTab(t.key)} />
            ))}
          </div>
          <button type="button" onClick={nextSort}
            aria-label={`Sorted by ${SORT_LABEL[sort]}. Change sort order`}
            className="btn btn-secondary flex-shrink-0 px-3">
            <ArrowUpDown size={15} aria-hidden />
            <span className="hidden text-[13px] sm:inline">{SORT_LABEL[sort]}</span>
          </button>
        </div>
      )}

      {/* Create sheet */}
      {showCreate && (
        <GoalFormSheet
          userId={userId}
          habits={habits}
          today={today}
          onClose={closeCreate}
          onCreated={openDetail}
        />
      )}

      {/* Empty state */}
      {filtered.length === 0 && (
        <EmptyState
          icon={<Target size={24} />}
          title={tabMeta ? `No ${tabMeta.label.toLowerCase()} goals` : 'No goals yet'}
          description={tabMeta && visibleGoals.length > 0
            ? 'Nothing with this time frame. Add one or look at all your goals.'
            : 'Name where you want to be, break it into milestones, and track it here.'}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {tabMeta && visibleGoals.length > 0 && (
                <button type="button" onClick={() => setTab('all')} className="btn btn-secondary">
                  Show all
                </button>
              )}
              <button type="button" onClick={openCreate} className="btn btn-gold">
                <Plus size={16} aria-hidden /> New goal
              </button>
            </div>
          }
        />
      )}

      {/* Goals list */}
      {filtered.length > 0 && (
        <>
          <div className="page-grid-2 items-start">
            {filtered.map((goal) => (
              <GoalCard key={goal.id} goal={goal} today={today}
                onOpen={() => openDetail(goal.id)}
                onDelete={() => deleteGoal(goal, false)}
              />
            ))}
          </div>
          <p className="px-1 text-xs text-muted-foreground md:hidden">
            Tap a goal to update it. Swipe left to delete.
          </p>
        </>
      )}

      {/* Detail sheet */}
      {detail && (
        <GoalDetailSheet
          open={detailOpen}
          goal={detail}
          habits={habits}
          today={today}
          onClose={closeDetail}
          generatingPlan={generatingPlan === detail.id}
          analyzingAlignment={analyzingAlignment === detail.id}
          generatingStarter={generatingStarter === detail.id}
          addingItemKey={addingItemKey}
          addedItemKeys={addedItemKeys}
          onToggleMilestone={(mId, done) => toggleMilestone(mId, done, detail)}
          onAddMilestone={(title) => addMilestone(detail, title)}
          onRemoveMilestone={(m) => removeMilestone(m, detail)}
          onUpdateNumeric={(v) => updateNumericProgress(detail, v)}
          onGeneratePlan={() => generateAIPlan(detail)}
          onCheckAlignment={() => checkAlignment(detail)}
          onGenerateStarter={() => generateStarterPack(detail)}
          onDismissStarter={() => dismissStarterPack(detail)}
          onAddStarterTask={(t, key) => addStarterTask(t, key)}
          onAddStarterHabit={(h, key) => addStarterHabit(h, detail, key)}
          onDelete={() => deleteGoal(detail, true)}
        />
      )}
    </div>
  )
}

function SummaryStat({ value, label, tone }: { value: number; label: string; tone?: string }) {
  return (
    <p className="flex min-w-0 flex-col gap-1.5">
      <span className={cn('stat-value', tone)}>{value}</span>
      <span className="stat-label">{label}</span>
    </p>
  )
}

// ============================================================
// Tab button
// ============================================================
function TabBtn({ label, count, active, onClick }: {
  label: string; count: number; active: boolean; onClick: () => void
}) {
  return (
    <button type="button" aria-pressed={active} className="chip min-h-[44px] font-semibold"
      onClick={() => { if (!active) { haptic('light'); onClick() } }}>
      {label}
      <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums leading-4',
        active ? 'bg-gold/20' : 'bg-white/10'
      )}>{count}</span>
    </button>
  )
}

// ============================================================
// Create sheet
// ============================================================
function GoalFormSheet({ userId, habits, today, onClose, onCreated }: {
  userId: string
  habits: Habit[]
  today: string
  onClose: () => void
  onCreated: (goalId: string) => void
}) {
  const router = useRouter()
  const supabase = createClient()

  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('⭐')
  const [description, setDescription] = useState('')
  const [goalType, setGoalType] = useState<GoalType>('monthly')
  const [category, setCategory] = useState<string | null>(null)
  const [deadline, setDeadline] = useState(() => defaultDeadlineFor('monthly', today))
  const [milestones, setMilestones] = useState([''])
  const [linkedHabits, setLinkedHabits] = useState<string[]>([])
  const [hasNumericTarget, setHasNumericTarget] = useState(false)
  const [targetValue, setTargetValue] = useState('')
  const [currentValue, setCurrentValue] = useState('')
  const [unit, setUnit] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function selectType(t: GoalType) {
    setGoalType(t)
    setDeadline(defaultDeadlineFor(t, today))
  }

  async function createGoal() {
    if (!title.trim()) return
    setCreating(true); setError(null)

    const { data: goal, error: insertError } = await supabase.from('goals').insert({
      user_id: userId,
      title: title.trim(),
      emoji,
      description: description.trim() || null,
      goal_type: goalType,
      category,
      start_date: today,
      deadline: deadline || null,
      progress_pct: 0,
      linked_habit_ids: linkedHabits,
      target_value: hasNumericTarget && targetValue ? Number(targetValue) : null,
      current_value: hasNumericTarget && currentValue ? Number(currentValue) : null,
      unit: hasNumericTarget && unit.trim() ? unit.trim() : null,
    }).select().single()

    if (!goal) {
      // Keep the form so nothing typed is lost.
      setCreating(false)
      setError(insertError?.message || 'Could not create the goal. Try again.')
      return
    }

    // Milestones
    const valid = milestones.filter((m) => m.trim())
    if (valid.length > 0) {
      await supabase.from('goal_milestones').insert(
        valid.map((m) => ({ goal_id: goal.id, title: m.trim(), done: false }))
      )
    }

    // Auto-expand the new goal and pre-fetch the starter pack
    // so user immediately sees suggestions with + Add buttons
    onCreated(goal.id)
    fetch('/api/ai/goal-starter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goalId: goal.id }),
    }).then(() => router.refresh()).catch(() => {})

    setCreating(false)
    onClose()
    router.refresh()
  }

  const typeMeta = GOAL_TYPE_BY_KEY[goalType]

  return (
    <Sheet
      open
      onClose={onClose}
      title="New goal"
      footer={
        <div className="flex w-full gap-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Cancel</button>
          <button type="button" onClick={createGoal} disabled={!title.trim() || creating}
            className="btn btn-gold flex-[2]">
            {creating && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {creating ? 'Creating…' : 'Create goal'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Emoji + title */}
        <div>
          <label htmlFor="goal-title" className="field-label">Goal</label>
          <div className="flex gap-2">
            <input value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="Emoji"
              className="log-input w-14 flex-shrink-0 px-0 text-center text-2xl" maxLength={2} />
            <input id="goal-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Memorize Surah Yaseen, Launch side project"
              enterKeyHint="next"
              className="log-input min-w-0 flex-1" />
          </div>
        </div>

        {/* Type selector */}
        <div>
          <p className="field-label" id="goal-type-label">Goal type</p>
          <div className="grid grid-cols-5 gap-1.5" role="group" aria-labelledby="goal-type-label">
            {GOAL_TYPES.map((t) => (
              <button type="button" key={t.key} onClick={() => selectType(t.key)}
                aria-pressed={goalType === t.key} aria-label={t.label}
                className={cn('pressable flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold transition-colors',
                  goalType === t.key
                    ? 'border-gold/50 bg-gold/10 text-gold'
                    : 'border-white/10 bg-white/5 text-muted-foreground'
                )}>
                <span className="text-base" aria-hidden>{t.emoji}</span>
                <span>{t.shortLabel}</span>
              </button>
            ))}
          </div>
          <p className="field-hint tabular-nums">
            {typeMeta.label} · default {typeMeta.defaultDays} days
          </p>
        </div>

        {/* Category */}
        <div>
          <p className="field-label" id="goal-category-label">Category (optional)</p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="goal-category-label">
            {GOAL_CATEGORIES.map((c) => (
              <button type="button" key={c.key} onClick={() => setCategory(category === c.key ? null : c.key)}
                aria-pressed={category === c.key} className="chip min-h-[44px]">
                <span aria-hidden>{c.emoji}</span>{c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Description */}
        <div>
          <label htmlFor="goal-description" className="field-label">Description</label>
          <textarea id="goal-description" value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder="What does success look like?" rows={2}
            className="log-input resize-none" />
        </div>

        {/* Deadline */}
        <div>
          <label htmlFor="goal-deadline" className="field-label flex items-center gap-1.5">
            <Calendar size={13} aria-hidden /> Deadline
          </label>
          <input id="goal-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)}
            className="log-input min-w-0" min={today} />
        </div>

        {/* Numeric target toggle */}
        <div className="space-y-2.5">
          <button type="button" role="switch" aria-checked={hasNumericTarget}
            onClick={() => setHasNumericTarget(!hasNumericTarget)}
            className={cn('pressable-dim flex min-h-[56px] w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors',
              hasNumericTarget ? 'border-gold/40 bg-gold/10 text-gold' : 'border-white/10 bg-white/5 text-muted-foreground'
            )}>
            <TrendingUp size={18} className="flex-shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Track a number</span>
              <span className="block truncate text-xs text-muted-foreground">e.g. Save $5,000 · Read 12 books · Lose 5kg</span>
            </span>
            <span className={cn('h-6 w-10 flex-shrink-0 rounded-full p-0.5 transition-colors',
              hasNumericTarget ? 'bg-gold' : 'bg-white/15'
            )} aria-hidden>
              <span className={cn('block h-5 w-5 rounded-full bg-white transition-transform',
                hasNumericTarget && 'translate-x-4'
              )} />
            </span>
          </button>

          {hasNumericTarget && (
            <div className="grid grid-cols-3 gap-2">
              <div className="min-w-0">
                <label htmlFor="goal-now" className="field-label">Now</label>
                <input id="goal-now" type="number" inputMode="decimal" value={currentValue}
                  onChange={(e) => setCurrentValue(e.target.value)}
                  placeholder="0" className="log-input px-3 tabular-nums" />
              </div>
              <div className="min-w-0">
                <label htmlFor="goal-target" className="field-label">Target</label>
                <input id="goal-target" type="number" inputMode="decimal" value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  placeholder="100" className="log-input px-3 tabular-nums" />
              </div>
              <div className="min-w-0">
                <label htmlFor="goal-unit" className="field-label">Unit</label>
                <input id="goal-unit" value={unit} onChange={(e) => setUnit(e.target.value)}
                  placeholder="$, books…" className="log-input px-3" />
              </div>
            </div>
          )}
        </div>

        {/* Milestones */}
        <div>
          <p className="field-label">Milestones</p>
          <div className="space-y-2">
            {milestones.map((m, i) => (
              <div key={i} className="flex gap-1">
                <input type="text" value={m} aria-label={`Milestone ${i + 1}`}
                  onChange={(e) => { const u = [...milestones]; u[i] = e.target.value; setMilestones(u) }}
                  placeholder={`Step ${i + 1}`}
                  className="log-input min-w-0 flex-1" />
                {milestones.length > 1 && (
                  <button type="button" onClick={() => setMilestones(milestones.filter((_, j) => j !== i))}
                    aria-label={`Remove milestone ${i + 1}`}
                    className="icon-btn h-12 text-red-300">
                    <X size={18} aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setMilestones([...milestones, ''])}
            className="btn btn-ghost -ml-3 mt-1 text-gold">
            <Plus size={15} aria-hidden /> Add milestone
          </button>
        </div>

        {/* AI suggestions appear AFTER the goal is created — auto-generated below */}

        {/* Link habits */}
        {habits.length > 0 && (
          <div>
            <p className="field-label" id="goal-habits-label">Link to habits</p>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="goal-habits-label">
              {habits.map((h) => {
                const on = linkedHabits.includes(h.id)
                return (
                  <button type="button" key={h.id} aria-pressed={on}
                    onClick={() => setLinkedHabits((prev) =>
                      prev.includes(h.id) ? prev.filter((id) => id !== h.id) : [...prev, h.id]
                    )}
                    className={cn('chip min-h-[44px] max-w-full',
                      on && 'border-primary bg-primary/20 text-primary'
                    )}>
                    <span aria-hidden>{h.emoji}</span>
                    <span className="truncate">{h.name}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {error && <div className="notice notice-error" role="alert">{error}</div>}
      </div>
    </Sheet>
  )
}

// ============================================================
// Goal card (compact; everything else lives in the detail sheet)
// ============================================================
function GoalCard({ goal, today, onOpen, onDelete }: {
  goal: Goal
  today: string
  onOpen: () => void
  onDelete: () => void
}) {
  const meta = GOAL_TYPE_BY_KEY[goal.goal_type]
  const tone = TYPE_TONE[goal.goal_type]
  const daysLeft = daysUntilDeadline(goal.deadline, today)
  const cat = GOAL_CATEGORIES.find((c) => c.key === goal.category)
  const total = goal.goal_milestones.length
  const doneCount = goal.goal_milestones.filter((m) => m.done).length
  const isComplete = goal.progress_pct >= 100

  return (
    // Delete is also in the detail sheet, for mouse and keyboard.
    <SwipeRow hideFallback className="min-w-0 rounded-2xl"
      end={{ label: 'Delete', icon: <Trash2 size={16} aria-hidden />, tone: 'red', onAction: onDelete }}>
      <article className={cn('rounded-2xl border bg-gradient-to-br', tone.card)}>
        <button type="button" onClick={onOpen} aria-haspopup="dialog"
          className="pressable-dim flex w-full items-center gap-3.5 p-4 text-left">
          <ProgressRing value={goal.progress_pct} size={56} strokeWidth={5}
            color={isComplete ? '#34d399' : tone.ring}
            label={`${goal.progress_pct}% complete`}>
            <span className="text-2xl leading-none" aria-hidden>{goal.emoji}</span>
          </ProgressRing>

          <span className="block min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <span className={tone.label}>{meta.label}</span>
              {cat && <span className="text-muted-foreground">{cat.label}</span>}
            </span>
            <span className="mt-1 block break-words text-[15px] font-semibold leading-tight text-foreground">
              {goal.title}
            </span>
            <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
              {isComplete ? (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                  <Check size={12} aria-hidden /> Complete
                </span>
              ) : goal.deadline && (
                <span className={cn('inline-flex items-center gap-1',
                  daysLeft !== null && daysLeft < 0 ? 'font-semibold text-red-400'
                    : daysLeft !== null && daysLeft < 7 ? 'font-semibold text-orange-400' : undefined)}>
                  <Calendar size={12} className="flex-shrink-0" aria-hidden />
                  {deadlineText(daysLeft)}
                </span>
              )}
              {goal.target_value != null && (
                <span className="inline-flex items-center gap-1">
                  <Target size={12} className="flex-shrink-0" aria-hidden />
                  {goal.current_value ?? 0} / {goal.target_value} {goal.unit ?? ''}
                </span>
              )}
              {total > 0 && (
                <span className="inline-flex items-center gap-1">
                  <ListChecks size={12} className="flex-shrink-0" aria-hidden />
                  {doneCount}/{total}
                  <span className="sr-only"> milestones done</span>
                </span>
              )}
              {goal.ai_alignment && (
                <span className={cn('inline-flex items-center gap-1',
                  goal.ai_alignment.score >= 75 ? 'text-emerald-400'
                    : goal.ai_alignment.score >= 50 ? 'text-gold'
                    : goal.ai_alignment.score >= 25 ? 'text-orange-400' : 'text-red-400')}>
                  <Compass size={12} className="flex-shrink-0" aria-hidden />
                  {goal.ai_alignment.score}%
                  <span className="sr-only"> aligned</span>
                </span>
              )}
            </span>
          </span>

          <span className="flex flex-shrink-0 items-center gap-0.5">
            <span className={cn('text-base font-bold tabular-nums',
              isComplete ? 'text-emerald-400' : goal.progress_pct >= 50 ? 'text-gold' : 'text-foreground')}>
              {goal.progress_pct}%
            </span>
            <ChevronRight size={16} className="text-muted-foreground" aria-hidden />
          </span>
        </button>
      </article>
    </SwipeRow>
  )
}

// ============================================================
// Goal detail sheet
// ============================================================
function GoalDetailSheet({
  open, goal, habits, today, onClose,
  generatingPlan, analyzingAlignment, generatingStarter, addingItemKey, addedItemKeys,
  onToggleMilestone, onAddMilestone, onRemoveMilestone, onUpdateNumeric, onGeneratePlan, onCheckAlignment,
  onGenerateStarter, onDismissStarter, onAddStarterTask, onAddStarterHabit, onDelete,
}: {
  open: boolean
  goal: Goal
  habits: Habit[]
  today: string
  onClose: () => void
  generatingPlan: boolean
  analyzingAlignment: boolean
  generatingStarter: boolean
  addingItemKey: string | null
  addedItemKeys: Set<string>
  onToggleMilestone: (id: string, done: boolean) => void
  onAddMilestone: (title: string) => Promise<boolean>
  onRemoveMilestone: (m: Milestone) => void
  onUpdateNumeric: (newCurrent: number) => void
  onGeneratePlan: () => void
  onCheckAlignment: () => void
  onGenerateStarter: () => void
  onDismissStarter: () => void
  onAddStarterTask: (t: StarterTask, key: string) => void
  onAddStarterHabit: (h: StarterHabit, key: string) => void
  onDelete: () => void
}) {
  const meta = GOAL_TYPE_BY_KEY[goal.goal_type]
  const tone = TYPE_TONE[goal.goal_type]
  const daysLeft = daysUntilDeadline(goal.deadline, today)
  const linkedHabitObjs = habits.filter((h) => goal.linked_habit_ids?.includes(h.id))
  const cat = GOAL_CATEGORIES.find((c) => c.key === goal.category)
  const total = goal.goal_milestones.length
  const doneCount = goal.goal_milestones.filter((m) => m.done).length
  const isComplete = goal.progress_pct >= 100

  const [newMilestone, setNewMilestone] = useState('')
  const [adding, setAdding] = useState(false)

  async function submitMilestone() {
    const title = newMilestone.trim()
    if (!title || adding) return
    setAdding(true)
    const ok = await onAddMilestone(title)
    setAdding(false)
    if (ok) setNewMilestone('')
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={<><span aria-hidden>{goal.emoji} </span>{goal.title}</>}
    >
      <div className="space-y-6">
        {/* Summary */}
        <div className="flex items-center gap-4">
          <ProgressRing value={goal.progress_pct} size={84} strokeWidth={8}
            color={isComplete ? '#34d399' : tone.ring}
            label={`${goal.progress_pct}% complete`}>
            <span className="text-xl font-bold tabular-nums text-foreground">
              {goal.progress_pct}<span className="text-xs font-semibold text-muted-foreground">%</span>
            </span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <span className={tone.label}>{meta.label}</span>
              {cat && <span className="text-muted-foreground">{cat.label}</span>}
              {isComplete && (
                <span className="badge badge-green normal-case tracking-normal">
                  <Check size={11} aria-hidden /> Complete
                </span>
              )}
            </p>
            {goal.deadline ? (
              <p className={cn('mt-1.5 flex items-start gap-1.5 text-sm tabular-nums',
                isComplete ? 'text-muted-foreground'
                  : daysLeft !== null && daysLeft < 0 ? 'text-red-400'
                  : daysLeft !== null && daysLeft < 7 ? 'text-orange-400'
                  : 'text-foreground')}>
                <Calendar size={14} className="mt-0.5 flex-shrink-0" aria-hidden />
                <span className="min-w-0">
                  {formatDay(goal.deadline, { month: 'short', day: 'numeric', year: 'numeric' })}
                  {!isComplete && daysLeft !== null && ` · ${deadlineText(daysLeft)}`}
                </span>
              </p>
            ) : (
              <p className="mt-1.5 text-sm text-muted-foreground">No deadline</p>
            )}
            {total > 0 && (
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {doneCount} of {total} milestone{total !== 1 ? 's' : ''} done
              </p>
            )}
          </div>
        </div>

        {goal.description && (
          <p className="selectable break-words text-sm leading-relaxed text-muted-foreground">{goal.description}</p>
        )}

        {/* Numeric progress editor */}
        {goal.target_value != null && (
          <div>
            <p className="section-header mb-2">Progress</p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => onUpdateNumeric(Math.max(0, (goal.current_value ?? 0) - 1))}
                disabled={(goal.current_value ?? 0) <= 0}
                aria-label="Decrease progress" className="icon-btn icon-btn-solid h-12 w-12">
                <Minus size={18} aria-hidden />
              </button>
              <input type="number" inputMode="decimal" value={goal.current_value ?? 0}
                aria-label="Current progress"
                onChange={(e) => onUpdateNumeric(Math.max(0, Number(e.target.value) || 0))}
                className="log-input min-w-0 flex-1 px-2 text-center font-bold tabular-nums" />
              <button type="button" onClick={() => onUpdateNumeric((goal.current_value ?? 0) + 1)}
                aria-label="Increase progress" className="icon-btn icon-btn-solid h-12 w-12">
                <Plus size={18} aria-hidden />
              </button>
            </div>
            <p className="mt-1.5 text-center text-xs tabular-nums text-muted-foreground">
              of {goal.target_value} {goal.unit}
            </p>
          </div>
        )}

        {/* Milestones */}
        <div>
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <p className="section-header">Milestones</p>
            {total > 0 && (
              <p className="text-xs text-muted-foreground sm:hidden">Swipe left to remove</p>
            )}
          </div>
          {total > 0 && (
            <div className="-mx-2">
              {goal.goal_milestones.map((m) => (
                <SwipeRow key={m.id} className="rounded-lg"
                  end={{
                    label: 'Remove', tone: 'red',
                    icon: <Trash2 size={15} aria-hidden />,
                    onAction: () => onRemoveMilestone(m),
                  }}>
                  <button type="button" role="checkbox" aria-checked={m.done}
                    onClick={() => onToggleMilestone(m.id, m.done)}
                    className="pressable-dim flex min-h-[48px] w-full items-center gap-3 rounded-lg px-2 py-2 text-left">
                    <span className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-200',
                      m.done ? 'border-emerald-400 bg-emerald-400 text-navy' : 'border-white/30'
                    )} aria-hidden>
                      {m.done && <Check size={14} strokeWidth={3} className="anim-pop" />}
                    </span>
                    <span className={cn('min-w-0 flex-1 break-words text-[15px] leading-snug',
                      m.done ? 'text-muted-foreground line-through' : 'text-foreground')}>
                      {m.title}
                    </span>
                    {m.done && m.done_at && (
                      <span className="flex-shrink-0 text-[11px] tabular-nums text-emerald-400/80" suppressHydrationWarning>
                        {new Date(m.done_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </span>
                    )}
                  </button>
                </SwipeRow>
              ))}
            </div>
          )}
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void submitMilestone() }}>
            <input type="text" value={newMilestone} onChange={(e) => setNewMilestone(e.target.value)}
              placeholder={total > 0 ? 'Add another step' : 'Break it into a first step'}
              aria-label="New milestone" enterKeyHint="done" autoComplete="off" maxLength={200}
              className="log-input min-w-0 flex-1" />
            <button type="submit" disabled={!newMilestone.trim() || adding}
              aria-label="Add milestone" className="icon-btn icon-btn-solid h-12 w-12 text-gold">
              {adding ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
            </button>
          </form>
        </div>

        {/* Linked habits */}
        {linkedHabitObjs.length > 0 && (
          <div>
            <p className="section-header mb-2">Linked habits</p>
            <div className="flex flex-wrap gap-2">
              {linkedHabitObjs.map((h) => (
                <div key={h.id} className="flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[13px]">
                  <span aria-hidden>{h.emoji}</span>
                  <span className="truncate text-foreground">{h.name}</span>
                  {h.current_streak > 0 && (
                    <span className="flex flex-shrink-0 items-center gap-0.5 tabular-nums text-orange-400">
                      <Flame size={12} aria-hidden /> {h.current_streak}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* AI Starter pack — suggested tasks + habits */}
        <StarterPackCard goal={goal}
          loading={generatingStarter}
          addingKey={addingItemKey} addedKeys={addedItemKeys}
          onGenerate={onGenerateStarter}
          onDismiss={onDismissStarter}
          onAddTask={onAddStarterTask}
          onAddHabit={onAddStarterHabit} />

        {/* AI Alignment */}
        <AlignmentCard alignment={goal.ai_alignment} loading={analyzingAlignment} onCheck={onCheckAlignment} />

        {/* AI Plan */}
        {goal.ai_plan ? (
          <div>
            <p className="section-header mb-2">AI plan</p>
            <div className="rounded-xl border border-primary/20 bg-primary/10 p-3">
              <p className="selectable whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{goal.ai_plan}</p>
            </div>
          </div>
        ) : (
          <button type="button" onClick={onGeneratePlan} disabled={generatingPlan}
            className="btn btn-block border border-gold/30 bg-gold/5 text-gold">
            {generatingPlan
              ? <Loader2 size={15} className="animate-spin" aria-hidden />
              : <Sparkles size={15} aria-hidden />}
            {generatingPlan ? 'Generating plan…' : 'Generate AI plan'}
          </button>
        )}

        <div className="flex justify-center border-t border-white/[0.08] pt-3">
          <button type="button" onClick={onDelete} className="btn btn-ghost text-red-300">
            <Trash2 size={15} aria-hidden /> Delete goal
          </button>
        </div>
      </div>
    </Sheet>
  )
}

// ============================================================
// AI Alignment card — shows whether real activity matches the goal
// ============================================================
function AlignmentCard({ alignment, loading, onCheck }: {
  alignment: AiAlignment | null
  loading: boolean
  onCheck: () => void
}) {
  if (!alignment) {
    return (
      <button type="button" onClick={onCheck} disabled={loading}
        className="btn btn-block border border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-300">
        {loading
          ? <Loader2 size={15} className="animate-spin" aria-hidden />
          : <Compass size={15} aria-hidden />}
        {loading ? 'Analyzing your activity…' : 'Check goal alignment'}
      </button>
    )
  }

  const score = alignment.score
  const tone =
    score >= 75 ? { txt: 'text-emerald-400', card: 'border-emerald-500/30 bg-emerald-500/[0.08]', verdict: 'Strong alignment' }
    : score >= 50 ? { txt: 'text-gold', card: 'border-gold/30 bg-gold/[0.08]', verdict: 'Some alignment' }
    : score >= 25 ? { txt: 'text-orange-400', card: 'border-orange-500/30 bg-orange-500/[0.08]', verdict: 'Weak alignment' }
    : { txt: 'text-red-400', card: 'border-red-500/30 bg-red-500/[0.08]', verdict: 'Drifting away' }

  const dt = new Date(alignment.analyzed_at)
  const timeStr = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
                  ' · ' + dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

  return (
    <div className={cn('space-y-3 rounded-xl border p-4', tone.card)}>
      <div className="flex items-start gap-3">
        <Compass size={18} className={cn('mt-0.5 flex-shrink-0', tone.txt)} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">AI alignment</p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className={cn('text-2xl font-bold tabular-nums', tone.txt)}>{score}%</p>
            <p className={cn('text-sm font-bold', tone.txt)}>{tone.verdict}</p>
          </div>
        </div>
        <button type="button" onClick={onCheck} disabled={loading}
          className="icon-btn icon-btn-solid -mr-1 -mt-1" aria-label="Re-analyze">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden />
        </button>
      </div>

      {alignment.doing_well && (
        <div>
          <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
            <Check size={11} aria-hidden /> Doing well
          </p>
          <p className="break-words text-sm leading-snug text-foreground">{alignment.doing_well}</p>
        </div>
      )}
      {alignment.missing && (
        <div>
          <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-red-400">
            <AlertTriangle size={11} aria-hidden /> What&apos;s missing
          </p>
          <p className="break-words text-sm leading-snug text-foreground">{alignment.missing}</p>
        </div>
      )}
      {alignment.suggested_action && (
        <div>
          <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-gold">
            <ArrowRight size={11} aria-hidden /> This week, do this
          </p>
          <p className="break-words text-sm font-medium leading-snug text-foreground">{alignment.suggested_action}</p>
        </div>
      )}
      <p className="border-t border-white/[0.08] pt-2 text-[11px] text-muted-foreground" suppressHydrationWarning>
        Last analyzed {timeStr}
      </p>
    </div>
  )
}

// ============================================================
// AI Starter pack card — suggested tasks + habits to start now
// ============================================================
function AddButton({ added, adding, onClick, label, tone }: {
  added: boolean; adding: boolean; onClick: () => void; label: string; tone: 'emerald' | 'cyan'
}) {
  return (
    <button type="button" onClick={onClick} disabled={added || adding}
      aria-label={added ? `${label} added` : `Add ${label}`}
      className={cn('btn min-h-[44px] flex-shrink-0 px-3 text-[13px] disabled:opacity-100',
        added ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
          : tone === 'emerald' ? 'bg-emerald-500 text-white' : 'bg-cyan-500 text-white'
      )}>
      {added ? <><Check size={13} aria-hidden /> Added</>
        : adding ? <Loader2 size={13} className="animate-spin" aria-hidden />
        : <><Plus size={13} aria-hidden /> Add</>}
    </button>
  )
}

function StarterPackCard({
  goal, loading, addingKey, addedKeys,
  onGenerate, onDismiss, onAddTask, onAddHabit,
}: {
  goal: Goal
  loading: boolean
  addingKey: string | null
  addedKeys: Set<string>
  onGenerate: () => void
  onDismiss: () => void
  onAddTask: (t: StarterTask, key: string) => void
  onAddHabit: (h: StarterHabit, key: string) => void
}) {
  const pack = goal.ai_starter_pack

  if (!pack && !loading) {
    return (
      <button type="button" onClick={onGenerate}
        className="btn btn-block border border-cyan-400/30 bg-gradient-to-br from-cyan-500/15 to-blue-700/10 text-cyan-300">
        <Rocket size={15} aria-hidden />
        Get AI starter pack
      </button>
    )
  }

  if (!pack) {
    // Skeleton in the shape of the pack that is about to land.
    return (
      <div className="space-y-3 rounded-xl border border-cyan-400/30 bg-cyan-500/[0.08] p-4" role="status" aria-busy="true">
        <p className="flex items-center gap-2 text-sm text-cyan-300">
          <Rocket size={15} aria-hidden /> Generating starter pack…
        </p>
        <div className="skeleton h-3 w-full opacity-70" />
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/10 via-blue-700/5 to-transparent p-4">
      {/* Header */}
      <div className="flex items-start gap-2">
        <Rocket size={16} className="mt-0.5 flex-shrink-0 text-cyan-400" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">AI starter pack</p>
          <p className="mt-0.5 break-words text-[13px] leading-snug text-foreground">{pack.summary}</p>
        </div>
        <div className="-mr-1.5 -mt-1.5 flex flex-shrink-0 items-center">
          <button type="button" onClick={onGenerate} disabled={loading} className="icon-btn -mr-1.5" aria-label="Re-generate">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden />
          </button>
          <button type="button" onClick={onDismiss} disabled={loading} className="icon-btn" aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>

      {/* Suggested tasks */}
      {pack.suggested_tasks.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">Daily tasks for today</p>
          <div className="space-y-1.5">
            {pack.suggested_tasks.map((t, i) => {
              const key = `t-${goal.id}-${i}-${t.title}`
              const dot =
                t.priority === 'high'   ? 'bg-red-500'
              : t.priority === 'medium' ? 'bg-gold' : 'bg-white/30'
              return (
                <div key={key} className="surface-inset flex items-center gap-2.5 py-1.5 pl-3 pr-1.5">
                  <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', dot)} title={`${t.priority} priority`} />
                  <p className="min-w-0 flex-1 break-words text-[13px] leading-snug text-foreground">{t.title}</p>
                  <AddButton label={t.title} tone="emerald"
                    added={addedKeys.has(key)} adding={addingKey === key}
                    onClick={() => onAddTask(t, key)} />
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Suggested habits */}
      {pack.suggested_habits.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Habits to build</p>
          <div className="space-y-1.5">
            {pack.suggested_habits.map((h, i) => {
              const key = `h-${goal.id}-${i}-${h.name}`
              return (
                <div key={key} className="surface-inset flex items-center gap-2.5 py-1.5 pl-3 pr-1.5">
                  <span className="text-base" aria-hidden>{h.emoji || '⭐'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-foreground">{h.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {h.type === 'simple' ? 'Yes/No · daily'
                        : h.type === 'counter' ? `${h.target_value ?? '?'} ${h.unit ?? ''} · daily`
                        : `${h.time_target_mins ?? '?'} min · daily`}
                    </p>
                  </div>
                  <AddButton label={h.name} tone="cyan"
                    added={addedKeys.has(key)} adding={addingKey === key}
                    onClick={() => onAddHabit(h, key)} />
                </div>
              )
            })}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
            Habits added here are auto-linked to this goal so AI alignment can track them.
          </p>
        </div>
      )}
    </div>
  )
}
