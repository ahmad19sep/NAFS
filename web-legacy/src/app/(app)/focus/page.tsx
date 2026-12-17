import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/require-user'
import { todayString } from '@/lib/utils'
import { addDays, isCurrentOrGrace, periodAnchorFor, PRIORITY_RANK, type Task } from '@/lib/tasks'
import FocusClient, { type FocusTask } from './FocusClient'

const TYPE_RANK: Record<Task['type'], number> = { daily: 0, weekly: 1, monthly: 2 }

export default async function FocusPage({
  searchParams,
}: {
  searchParams: Promise<{ task?: string | string[] }>
}) {
  const supabase = await createClient()
  const user = await requireUser(supabase)
  const today = todayString()
  const params = await searchParams
  const requested = Array.isArray(params.task) ? params.task[0] : params.task

  // Open tasks that are still in play: today's, this week's, this month's and
  // the one-period grace window behind each.
  const since = addDays(periodAnchorFor('monthly', today), -32)
  const { data } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .gte('period_date', since)

  const rows = (data ?? []) as Task[]
  const tasks: FocusTask[] = rows
    .filter((t) => isCurrentOrGrace(t, today))
    .sort((a, b) => {
      const aNow = a.period_date === periodAnchorFor(a.type, today) ? 0 : 1
      const bNow = b.period_date === periodAnchorFor(b.type, today) ? 0 : 1
      return (
        TYPE_RANK[a.type] - TYPE_RANK[b.type] ||
        aNow - bNow ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        (a.created_at < b.created_at ? 1 : -1)
      )
    })
    .map((t) => ({ id: t.id, title: t.title, type: t.type, priority: t.priority }))

  return <FocusClient tasks={tasks} initialTaskId={requested ?? null} />
}
