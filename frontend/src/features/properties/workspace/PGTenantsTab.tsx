import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { Button, EmptyState, Field, Select, Spinner, TextInput } from '@/components/ui'
import { DataTable, type Column } from '@/components/tables/DataTable'
import { StatusBadge, STATUS_LABEL } from '@/features/tenants/tenantUi'
import { TenantFormDrawer } from '@/features/tenants/TenantFormDrawer'
import { useListTenantsQuery } from '@/features/tenants/tenantsApi'
import type { Tenant, TenantStatus } from '@/types/api'
import { formatRupees } from '@/utils/format'

import { usePGWorkspace } from './context'

const FILTERABLE: TenantStatus[] = ['lead_booked', 'move_in', 'active']

/** Phase 2 — everyone staying (or about to stay) in this PG. */
export default function PGTenantsTab() {
  const { pg } = usePGWorkspace()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<TenantStatus | ''>('')
  const [adding, setAdding] = useState(false)

  const { data: tenants = [], isLoading, isFetching } = useListTenantsQuery({
    pgId: pg.id,
    status: status || undefined,
    q: search.trim() || undefined,
  })

  const columns: Column<Tenant>[] = [
    {
      header: 'Tenant',
      cell: (t) => (
        <div>
          <Link to={t.id} className="font-medium text-brand-600 hover:underline">
            {t.full_name}
          </Link>
          <p className="text-xs text-slate-500">{t.phone}</p>
        </div>
      ),
    },
    {
      header: 'Bed',
      cell: (t) =>
        t.bed ? (
          <span>
            Room {t.bed.room_number} · {t.bed.bed_label}
          </span>
        ) : (
          <span className="text-slate-400">No bed yet</span>
        ),
    },
    { header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
    { header: 'Rent', align: 'right', cell: (t) => formatRupees(t.monthly_rent) },
  ]

  const filtering = Boolean(status || search.trim())

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-slate-600">
          {isLoading ? 'Loading…' : `${tenants.length} tenant(s)${filtering ? ' match' : ` in ${pg.name}`}.`}
        </p>
        <Button onClick={() => setAdding(true)}>+ Add tenant</Button>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Field label="Search">
          <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or phone" />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as TenantStatus | '')}>
            <option value="">All</option>
            {FILTERABLE.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {isLoading ? (
        <Spinner label="Loading tenants" />
      ) : tenants.length === 0 && !filtering ? (
        <EmptyState
          title="No tenants yet"
          hint="Add your first tenant, or assign one to a bed from the Beds tab."
          action={<Button onClick={() => setAdding(true)}>+ Add tenant</Button>}
        />
      ) : (
        <div className={isFetching ? 'opacity-70 transition-opacity' : ''}>
          <DataTable
            columns={columns}
            rows={tenants}
            rowKey={(t) => t.id}
            emptyMessage="No tenants match."
          />
        </div>
      )}

      {adding ? (
        <TenantFormDrawer
          pgId={pg.id}
          onClose={() => setAdding(false)}
          onSaved={(tenant) => {
            setAdding(false)
            navigate(tenant.id)
          }}
        />
      ) : null}
    </>
  )
}
