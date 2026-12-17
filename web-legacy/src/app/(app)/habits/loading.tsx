import { Skeleton } from '@/components/ui/Skeleton'

export default function HabitsLoading() {
  return (
    <div className="page-shell page-stack" aria-busy="true" aria-label="Loading habits">
      <div className="page-header">
        <div className="space-y-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3.5 w-40 opacity-70" />
        </div>
        <Skeleton className="h-11 w-24 rounded-xl" />
      </div>
      <div className="page-grid-2 items-start">
        <div className="nafs-card flex items-center gap-4 p-4">
          <div className="skeleton h-[76px] w-[76px] flex-shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="skeleton h-3 w-20 opacity-70" />
            <div className="skeleton h-5 w-32" />
            <div className="skeleton h-3 w-40 opacity-70" />
          </div>
        </div>
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
      <div>
        <Skeleton className="mb-3 h-3 w-24" />
        <div className="page-grid-2 items-start">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="flex items-center gap-3">
                <Skeleton className="h-11 w-11 flex-shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-2/3 opacity-70" />
                </div>
              </div>
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
