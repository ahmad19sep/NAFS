import { Skeleton, SkeletonCard } from '@/components/ui/Skeleton'

// Mirrors CoachClient: header, growth review card, tab bar, first panel.
export default function CoachLoading() {
  return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading coach">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-44 opacity-70" />
        </div>
      </div>
      <SkeletonCard lines={3} className="p-5" />
      <Skeleton className="h-[58px] w-full rounded-xl" />
      <SkeletonCard lines={5} className="p-5" />
    </div>
  )
}
