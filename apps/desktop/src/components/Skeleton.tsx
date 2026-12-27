/** Loading placeholder shaped like the real content: a folder with lines of tabs. */
export function CardSkeletons({ count = 12 }: { count?: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading tabs">
      <div className="overflow-hidden">
        <div className="folder-tab w-44" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-1.5 rounded-b-folder rounded-tr-folder bg-elev p-2">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="relative flex h-[54px] items-center gap-3 overflow-hidden px-2.5">
              <div className="h-5 w-5 rounded bg-line/10" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-4/5 rounded bg-line/10" />
                <div className="h-2.5 w-2/5 rounded bg-line/[0.07]" />
              </div>
              <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-line/[0.05] to-transparent" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
