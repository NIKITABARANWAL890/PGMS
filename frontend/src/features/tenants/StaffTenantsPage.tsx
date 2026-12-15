import { useState } from 'react'

import { DataTable, type Column } from '@/components/tables/DataTable'
import { Button, EmptyState, Field, Select, Spinner, TextInput } from '@/components/ui'
import { PageHeader } from '@/components/ui/AppShell'
import { Link, useNavigate } from 'react-router-dom'

import { useListMyAssignedPGsQuery, useListPGsQuery } from '@/features/properties/propertiesApi'
import type { Tenant } from '@/types/api'
import { formatRupees } from '@/utils/format'

import { StatusBadge } from './tenantUi'
import { TenantFormDrawer } from './TenantFormDrawer'
import { useListTenantsQuery } from './tenantsApi'

/**
 * Tenants across properties. Staff see only the PGs they are assigned to and
 * cannot change anything; owners see all theirs and click through to manage.
 */
export default function StaffTenantsPage({ owner = false }: { owner?: boolean }) {
  const assigned = useListMyAssignedPGsQuery(undefined, { skip: owner })
  const owned = useListPGsQuery(undefined, { skip: !owner })
  const { data: pgs = [], isLoading: loadingPGs } = owner ? owned : assigned
  const [pgId, setPgId] = useState('')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()
  const activePg = pgId || pgs[0]?.id || ''

  const { data: tenants = [], isLoading } = useListTenantsQuery(
    { pgId: activePg, q: search.trim() || undefined },
    { skip: !activePg },
  )

  const columns: Column<Tenant>[] = [
    {
      header: 'Tenant',
      cell: (t) => (
        <div>
          {owner ? (
            <Link
              to={`/properties/${t.pg_id}/tenants/${t.id}`}
              className="font-medium text-brand-600 hover:underline"
            >
              {t.full_name}
            </Link>
          ) : (
            <p className="font-medium text-slate-900">{t.full_name}</p>
          )}
          <p className="text-xs text-slate-500">{t.phone}</p>
        </div>
      ),
    },
    {
      header: 'Bed',
      cell: (t) =>
        t.bed ? `Room ${t.bed.room_number} · ${t.bed.bed_label}` : <span className="text-slate-400">No bed yet</span>,
    },
    { header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
    { header: 'Rent', align: 'right', cell: (t) => formatRupees(t.monthly_rent) },
  ]

  if (loadingPGs) return <Spinner label="Loading" />

  return (
    <>
      <PageHeader
        title="Tenants"
        action={owner && pgs.length > 0 ? <Button onClick={() => setAdding(true)}>+ Add tenant</Button> : undefined}
        description={owner ? 'Everyone staying across your properties.' : 'Tenants of the properties assigned to you. View only.'} />

      {pgs.length === 0 ? (
        <EmptyState title="No PGs assigned yet" hint="The owner needs to assign you to a property first." />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <Field label="Property">
              <Select value={activePg} onChange={(e) => setPgId(e.target.value)}>
                {pgs.map((pg) => (
                  <option key={pg.id} value={pg.id}>
                    {pg.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Search">
              <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or phone" />
            </Field>
          </div>
          {isLoading ? (
            <Spinner label="Loading tenants" />
          ) : (
            <DataTable columns={columns} rows={tenants} rowKey={(t) => t.id} emptyMessage="No tenants yet." />
          )}
        </>
      )}

      {adding ? (
        <TenantFormDrawer
          pgId={activePg}
          onClose={() => setAdding(false)}
          onSaved={(tenant) => {
            setAdding(false)
            navigate(`/properties/${tenant.pg_id}/tenants/${tenant.id}`)
          }}
        />
      ) : null}
    </>
  )
}
