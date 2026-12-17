// Route skeleton for Home. Mirrors HomeClient block for block (header, today
// hero, next up, quick actions, areas, quote, history, coach) so nothing jumps
// when the server data lands.
export default function DashboardLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading home">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="skeleton h-3 w-36 opacity-70" />
          <div className="skeleton h-7 w-56 max-w-full" />
          <div className="skeleton h-4 w-40 opacity-70" />
        </div>
        <div className="skeleton skeleton-circle h-11 w-11 flex-shrink-0" />
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2 lg:items-start">
        <div className="page-stack min-w-0">
          {/* Today hero */}
          <div className="nafs-card p-4 min-[380px]:p-5">
            <div className="flex items-center gap-4 min-[380px]:gap-5">
              <div className="skeleton skeleton-circle h-[112px] w-[112px] flex-shrink-0" />
              <div className="min-w-0 flex-1 space-y-3">
                <div className="skeleton h-5 w-28 max-w-full rounded-full" />
                <div className="skeleton h-4 w-full" />
                <div className="skeleton h-3 w-2/3 opacity-70" />
              </div>
            </div>
            <div className="mt-3 flex gap-3 border-t border-white/[0.08] pt-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-7 flex-1 opacity-60" />
              ))}
            </div>
          </div>

          {/* Next up */}
          <div>
            <div className="section-row"><div className="skeleton h-3 w-16" /></div>
            <div className="nafs-card list-group">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex min-h-[56px] items-center gap-4 px-4 py-3">
                  <div className="skeleton skeleton-circle h-6 w-6 flex-shrink-0" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="skeleton h-3.5 w-1/2" />
                    <div className="skeleton h-3 w-1/3 opacity-70" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Quick actions */}
          <div className="nafs-card grid grid-cols-3 gap-1 p-2 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex min-h-[76px] flex-col items-center justify-center gap-2">
                <div className="skeleton h-10 w-10 rounded-xl" />
                <div className="skeleton h-2.5 w-10 opacity-70" />
              </div>
            ))}
          </div>
        </div>

        <div className="page-stack min-w-0">
          {/* Areas */}
          <div>
            <div className="section-row"><div className="skeleton h-3 w-20" /></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="nafs-card p-4">
                  <div className="skeleton skeleton-circle h-11 w-11" />
                  <div className="skeleton mt-3 h-4 w-20 max-w-full" />
                  <div className="skeleton mt-2 h-3 w-24 max-w-full opacity-70" />
                </div>
              ))}
            </div>
          </div>

          {/* Quote */}
          <div className="nafs-card space-y-2.5 px-4 py-3.5">
            <div className="skeleton h-3.5 w-full opacity-80" />
            <div className="skeleton h-3.5 w-3/4 opacity-80" />
            <div className="skeleton h-2.5 w-24 opacity-60" />
          </div>

          {/* History */}
          <div className="nafs-card space-y-3 p-4">
            <div className="flex items-center gap-3">
              <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-4 w-1/2" />
                <div className="skeleton h-3 w-2/3 opacity-70" />
              </div>
            </div>
            <div className="skeleton h-10 w-full opacity-60" />
          </div>

          {/* Coach */}
          <div className="nafs-card flex min-h-[64px] items-center gap-3 p-4">
            <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton h-4 w-28" />
              <div className="skeleton h-3 w-44 max-w-full opacity-70" />
            </div>
          </div>
        </div>
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
