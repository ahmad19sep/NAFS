// Route skeleton for Home. Mirrors HomeClient block for block (header, score
// hero, quote, next up, feature grid, history, coach) so nothing jumps when
// the server data lands.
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
          <div className="nafs-card flex items-center gap-5 p-5">
            <div className="skeleton skeleton-circle h-[108px] w-[108px] flex-shrink-0" />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="skeleton h-5 w-28 rounded-full" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-3 w-2/3 opacity-70" />
            </div>
          </div>

          <div className="nafs-card space-y-2.5 px-4 py-3.5">
            <div className="skeleton h-3.5 w-full opacity-80" />
            <div className="skeleton h-3.5 w-3/4 opacity-80" />
            <div className="skeleton h-2.5 w-24 opacity-60" />
          </div>

          <div>
            <div className="section-row"><div className="skeleton h-3 w-16" /></div>
            <div className="nafs-card list-group">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex min-h-[56px] items-center gap-3 px-4 py-3">
                  <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="skeleton h-3.5 w-1/2" />
                    <div className="skeleton h-3 w-1/3 opacity-70" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="page-stack min-w-0">
          <div>
            <div className="section-row"><div className="skeleton h-3 w-20" /></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="nafs-card p-4">
                  <div className="skeleton h-10 w-10 rounded-xl" />
                  <div className="skeleton mt-3 h-4 w-20" />
                  <div className="skeleton mt-2 h-3 w-24 max-w-full opacity-70" />
                  <div className="skeleton mt-3 h-1.5 w-full rounded-full opacity-60" />
                </div>
              ))}
            </div>
          </div>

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
