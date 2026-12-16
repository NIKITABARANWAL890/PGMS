import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'

import {
  IconActivity,
  IconBed,
  IconDashboard,
  IconDoor,
  IconFolder,
  IconInfo,
  IconLayers,
  IconReceipt,
  IconUsers,
} from '@/components/ui/icons'

interface WorkspaceNavItem {
  label: string
  to: string
  icon: React.ReactNode
  /** Needs a table that arrives in a later phase. Shown, but not reachable. */
  phase?: number
  /**
   * Extra path segments (beyond `to` itself) that should still highlight this
   * tab. Only "Rooms" needs this: a floor's own detail page lives at
   * `floors/:floorId`, a sibling route rather than nested under `rooms`, but
   * it is still conceptually part of the Rooms tab.
   */
  alsoActiveFor?: string[]
}

const NAV: WorkspaceNavItem[] = [
  { label: 'Dashboard', to: '', icon: <IconDashboard /> },
  { label: 'Details', to: 'details', icon: <IconInfo /> },
  { label: 'Buildings & Floors', to: 'buildings', icon: <IconLayers /> },
  { label: 'Rooms', to: 'rooms', icon: <IconDoor />, alsoActiveFor: ['floors'] },
  { label: 'Beds', to: 'beds', icon: <IconBed /> },
  { label: 'Tenants', to: 'tenants', icon: <IconUsers /> },
  { label: 'Bills', to: 'bills', icon: <IconReceipt /> },
  { label: 'Staff', to: 'staff', icon: <IconUsers /> },
  { label: 'Documents', to: 'documents', icon: <IconFolder />, phase: 6 },
  { label: 'Activity', to: 'activity', icon: <IconActivity />, phase: 6 },
]

/**
 * The property sub-sidebar — the guide's second, PG-scoped navigation column.
 *
 * It sits immediately to the right of the global sidebar, spans the same full
 * height, and carries only links: no PG name, and no owner/staff role text.
 * The PG's identity lives in exactly one place in the workspace chrome — the
 * `PropertyBanner` on the page itself — rather than being repeated here too,
 * where a rename or a long name would just as easily go stale-looking or wrap
 * awkwardly in a column this narrow.
 */
export function WorkspaceSidebar({ pgId }: { pgId: string }) {
  const location = useLocation()
  const activeSegment =
    location.pathname.split(`/properties/${pgId}`)[1]?.replace(/^\//, '').split('/')[0] ?? ''

  const activeRef = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeSegment])

  return (
    <aside className="shrink-0 overflow-x-auto border-b border-slate-200 bg-white md:flex md:w-56 md:flex-col md:overflow-x-hidden md:overflow-y-auto md:border-r md:border-b-0 lg:w-64">
      <nav className="flex w-max gap-1 px-3 py-2 md:block md:w-auto md:flex-1 md:space-y-0.5 md:py-3">
        {NAV.map((item) => {
          const isActive =
            activeSegment === item.to || item.alsoActiveFor?.includes(activeSegment)

          if (item.phase) {
            return (
              <span
                key={item.label}
                title={`Arrives in Phase ${item.phase}`}
                className="hidden cursor-not-allowed items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-slate-300 md:flex"
              >
                <span className="flex items-center gap-2.5 [&>svg]:h-4.5 [&>svg]:w-4.5">
                  {item.icon}
                  {item.label}
                </span>
                <span className="text-[10px] tracking-wide uppercase">soon</span>
              </span>
            )
          }

          return (
            <Link
              key={item.label}
              ref={isActive ? activeRef : undefined}
              to={`/properties/${pgId}${item.to ? `/${item.to}` : ''}`}
              aria-current={isActive ? 'page' : undefined}
              className={[
                'flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors md:min-h-0 md:gap-2.5',
                isActive
                  ? 'bg-brand-50 font-medium text-brand-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
              ].join(' ')}
            >
              <span className="shrink-0 [&>svg]:h-4.5 [&>svg]:w-4.5">{item.icon}</span>
              {item.label}
            </Link>
          )
        })}
      </nav>
    </aside>
  )
}

/** Label for whichever tab a workspace path resolves to — for headings/breadcrumbs. */
export function workspaceTabLabel(pathAfterPgId: string): string {
  const segment = pathAfterPgId.split('/').filter(Boolean)[0] ?? ''
  const match = NAV.find((item) => item.to === segment || item.alsoActiveFor?.includes(segment))
  return match?.label ?? 'Dashboard'
}
