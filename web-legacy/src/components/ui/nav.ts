import {
  Home, ClipboardCheck, Repeat, ListTodo, Timer, NotebookPen,
  Target, Mountain, Trophy, Sparkles,
  MoonStar, CircleDot,
  HeartPulse, Smartphone,
  TrendingUp, BarChart3, FileText, BookOpen,
  User, Lightbulb, Search,
  type LucideIcon,
} from 'lucide-react'

/**
 * Every destination in the app, in one place. The dock's "More" sheet, the
 * desktop sidebar and global search all read from this list — add a new
 * route here and it becomes reachable everywhere.
 */
export interface NavItem {
  href: string
  /** Short label (fits a 4-column tile). */
  label: string
  icon: LucideIcon
  /** Extra words global search can match on. */
  keywords?: string
  /** Hidden when the user has turned faith features off. */
  deen?: boolean
}

export interface NavSection {
  id: string
  title: string
  items: NavItem[]
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'today',
    title: 'Today',
    items: [
      { href: '/dashboard', label: 'Home', icon: Home, keywords: 'dashboard today overview' },
      { href: '/checkin', label: 'Check-in', icon: ClipboardCheck, keywords: 'daily check in mood review' },
      { href: '/habits', label: 'Habits', icon: Repeat, keywords: 'routine streak' },
      { href: '/tasks', label: 'Tasks', icon: ListTodo, keywords: 'todo to-do list' },
      { href: '/focus', label: 'Focus', icon: Timer, keywords: 'timer pomodoro deep work' },
      { href: '/log', label: 'Daily log', icon: NotebookPen, keywords: 'journal diary write' },
    ],
  },
  {
    id: 'grow',
    title: 'Grow',
    items: [
      { href: '/goals', label: 'Goals', icon: Target, keywords: 'targets milestones' },
      { href: '/dreams', label: 'Dreams', icon: Mountain, keywords: 'vision long term' },
      { href: '/challenges', label: 'Challenges', icon: Trophy, keywords: 'challenge streak' },
      { href: '/coach', label: 'Coach', icon: Sparkles, keywords: 'ai chat advice' },
    ],
  },
  {
    id: 'deen',
    title: 'Deen',
    items: [
      { href: '/deen', label: 'Deen', icon: MoonStar, keywords: 'prayer salah quran', deen: true },
      { href: '/tasbih', label: 'Tasbih', icon: CircleDot, keywords: 'dhikr zikr counter', deen: true },
    ],
  },
  {
    id: 'body',
    title: 'Body and mind',
    items: [
      { href: '/health', label: 'Health', icon: HeartPulse, keywords: 'weight sleep meals water' },
      { href: '/screentime', label: 'Screen time', icon: Smartphone, keywords: 'phone usage apps' },
    ],
  },
  {
    id: 'review',
    title: 'Review',
    items: [
      { href: '/insights', label: 'Insights', icon: TrendingUp, keywords: 'heatmap weekly trends streaks' },
      { href: '/history', label: 'History', icon: BarChart3, keywords: 'calendar past days graph' },
      { href: '/reports', label: 'Reports', icon: FileText, keywords: 'weekly monthly report' },
      { href: '/logs', label: 'Past logs', icon: BookOpen, keywords: 'journal archive' },
    ],
  },
  {
    id: 'you',
    title: 'You',
    items: [
      { href: '/profile', label: 'Profile', icon: User, keywords: 'settings account notifications theme' },
      { href: '/improve', label: 'Bugs and ideas', icon: Lightbulb, keywords: 'feedback improve' },
      { href: '/search', label: 'Search', icon: Search, keywords: 'find' },
    ],
  },
]

/** Sections with faith-only items removed when `deenEnabled` is false; empty sections dropped. */
export function navSections(deenEnabled = true): NavSection[] {
  return NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((i) => deenEnabled || !i.deen) }))
    .filter((s) => s.items.length > 0)
}

/** Flat list of every destination. */
export function navItems(deenEnabled = true): NavItem[] {
  return navSections(deenEnabled).flatMap((s) => s.items)
}

export function isNavActive(pathname: string | null | undefined, href: string): boolean {
  if (!pathname) return false
  return pathname === href || pathname.startsWith(href + '/')
}
