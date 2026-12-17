import { cn } from '@/lib/utils'

/** Pulsing placeholder block. Size it with Tailwind: <Skeleton className="h-4 w-32" /> */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('skeleton', className)} />
}

/** A card-shaped placeholder with a title and `lines` text rows. */
export function SkeletonCard({ lines = 2, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('nafs-card space-y-3 p-4', className)}>
      <div className="skeleton h-4 w-1/3" />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className={cn('skeleton h-3 opacity-70', i % 2 === 0 ? 'w-full' : 'w-2/3')} />
      ))}
    </div>
  )
}

/** Placeholder for a list inside a card: `rows` rows of icon + two lines. */
export function SkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('nafs-card list-group', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-[56px] items-center gap-3 px-4 py-3">
          <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-3.5 w-1/2" />
            <div className="skeleton h-3 w-3/4 opacity-70" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default Skeleton
