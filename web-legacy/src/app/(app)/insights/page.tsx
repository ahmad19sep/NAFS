import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/require-user'
import { todayString } from '@/lib/utils'
import InsightsClient from './InsightsClient'
import { buildInsightDays, windowStart } from './compute'

const PAGE = 1000

type PageResult = { data: any[] | null; error: unknown }

/**
 * Supabase returns at most 1000 rows per request, and six months of habit
 * logs passes that quickly. Reads page by page until a short page comes back.
 * Returns null when any page fails, so the caller can say data is missing
 * instead of drawing a calendar with silent holes in it.
 */
async function fetchAll(page: (from: number, to: number) => PromiseLike<PageResult>): Promise<any[] | null> {
  const rows: any[] = []
  try {
    for (let i = 0; i < 20; i++) {
      const { data, error } = await page(i * PAGE, i * PAGE + PAGE - 1)
      if (error || !data) return null
      rows.push(...data)
      if (data.length < PAGE) break
    }
    return rows
  } catch {
    return null
  }
}

export default async function InsightsPage() {
  const supabase = await createClient()
  const user = await requireUser(supabase)

  const today = todayString()
  const start = windowStart(today)

  const [profileRes, habits, habitLogs, prayerLogs, tasks, checkins] = await Promise.all([
    Promise.resolve(supabase.from('users').select('deen_enabled').eq('id', user.id).single())
      .then((r) => r.data, () => null),
    fetchAll((from, to) =>
      supabase.from('habits').select('*').eq('user_id', user.id).eq('is_active', true)
        .order('id').range(from, to)),
    fetchAll((from, to) =>
      supabase.from('habit_logs').select('*').eq('user_id', user.id)
        .gte('date', start).lte('date', today).order('date').order('id').range(from, to)),
    fetchAll((from, to) =>
      supabase.from('prayer_logs').select('*').eq('user_id', user.id)
        .gte('date', start).lte('date', today).order('date').range(from, to)),
    fetchAll((from, to) =>
      supabase.from('tasks').select('*').eq('user_id', user.id).eq('type', 'daily')
        .gte('period_date', start).lte('period_date', today).order('period_date').order('id').range(from, to)),
    fetchAll((from, to) =>
      supabase.from('daily_checkins').select('date, evening_text').eq('user_id', user.id)
        .gte('date', start).lte('date', today).order('date').range(from, to)),
  ])

  const deenEnabled = ((profileRes as any)?.deen_enabled ?? true) as boolean
  const partial = [habits, habitLogs, tasks, checkins, deenEnabled ? prayerLogs : []].some((r) => r === null)

  const { days, habits: habitList } = buildInsightDays({
    today,
    deenEnabled,
    habits: habits ?? [],
    habitLogs: habitLogs ?? [],
    tasks: tasks ?? [],
    prayerLogs: prayerLogs ?? [],
    checkins: checkins ?? [],
  })

  return (
    <InsightsClient
      today={today}
      deenEnabled={deenEnabled}
      days={days}
      habits={habitList}
      partial={partial}
    />
  )
}
