import { t } from "../lib/i18n";
import LatticeLoader from "./LatticeLoader";

/** Esqueleto de la app completa mientras se cargan proyectos, ajustes y estado del servidor. */
function Bar({ w, h = "h-3.5", className = "" }: { w: string; h?: string; className?: string }) {
  return <div className={`skeleton-shimmer rounded-full ${h} ${className}`} style={{ width: w }} />;
}

export function AppSkeleton() {
  return (
    <div className="flex h-full bg-bg text-zinc-200" aria-busy="true" aria-label={t("Cargando PlvsVltra")}>
      <aside className="hidden w-[264px] shrink-0 flex-col gap-5 border-r border-line bg-panel/60 p-4 md:flex">
        <div className="flex items-center gap-2.5">
          <div className="skeleton-shimmer h-7 w-7 rounded-lg" />
          <Bar w="96px" />
        </div>
        <div className="skeleton-shimmer h-9 w-full rounded-xl" />
        <div className="skeleton-shimmer h-8 w-full rounded-lg" />
        <div className="flex flex-col gap-3 pt-2">
          <Bar w="52px" h="h-2.5" />
          <Bar w="80%" />
          <Bar w="64%" />
          <Bar w="72%" />
        </div>
        <div className="mt-auto flex flex-col gap-2.5">
          <Bar w="70%" />
          <Bar w="48%" />
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-6">
          <Bar w="180px" />
          <div className="flex gap-2">
            <div className="skeleton-shimmer h-7 w-16 rounded-full" />
            <div className="skeleton-shimmer h-7 w-24 rounded-full" />
          </div>
        </header>

        <div className="flex flex-1 flex-col items-center px-8 pt-24">
          <LatticeLoader label={t("Cargando")} status="working" showTimer={false} className="text-zinc-400" />
          <div className="skeleton-shimmer mt-6 h-20 w-[min(520px,80%)] rounded-2xl" />
          <Bar w="min(420px,70%)" h="h-5" className="mt-6" />
          <Bar w="min(320px,55%)" h="h-5" className="mt-3" />
          <div className="mt-14 grid w-full max-w-[860px] grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton-shimmer h-28 rounded-2xl" style={{ animationDelay: `${i * 140}ms` }} />
            ))}
          </div>
        </div>

        <div className="px-6 pb-6">
          <div className="skeleton-shimmer mx-auto h-[110px] w-full max-w-[860px] rounded-2xl" />
        </div>
      </main>
    </div>
  );
}
