import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import {
  Button,
  Card,
  CardTitle,
  ConfirmDelete,
  EmptyState,
  ErrorNote,
  Spinner,
} from '@/components/ui'
import type { Tenant, TenantLogin } from '@/types/api'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import { DepositCard } from '@/features/billing/DepositCard'
import { DocumentsPanel } from './DocumentsPanel'
import { BedSelect, StatusBadge, useVacantBeds } from './tenantUi'
import { TenantFormDrawer } from './TenantFormDrawer'
import {
  useAssignBedMutation,
  useChangeTenantStatusMutation,
  useCreateOrResetLoginMutation,
  useDeleteTenantMutation,
  useGetTenantQuery,
  useRemoveFromBedMutation,
} from './tenantsApi'

const formatDate = (value: string | null) =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

/** One tenant: profile, where they sleep, where they are in the lifecycle, and their login. */
export default function TenantDetailPage() {
  const { tenantId = '' } = useParams()
  const navigate = useNavigate()
  const { data: tenant, isLoading, isError } = useGetTenantQuery(tenantId, { skip: !tenantId })
  const [editing, setEditing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleteTenant, deleting] = useDeleteTenantMutation()

  if (isLoading) return <Spinner label="Loading tenant" />
  if (isError || !tenant) {
    return (
      <EmptyState
        title="Could not load this tenant"
        hint="They may have been removed, or you may not have access."
        action={
          <Link to=".." className="text-sm font-medium text-brand-600 hover:underline">
            ← Back to tenants
          </Link>
        }
      />
    )
  }

  return (
    <>
      <Link to=".." relative="path" className="mb-3 inline-block text-sm font-medium text-brand-600 hover:underline">
        ← All tenants
      </Link>

      <Card className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">{tenant.full_name}</h2>
              <StatusBadge status={tenant.status} />
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {tenant.phone}
              {tenant.email ? ` · ${tenant.email}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
            {tenant.status === 'lead_booked' ? (
              <Button variant="ghost" onClick={() => setConfirmingDelete(true)}>
                Delete
              </Button>
            ) : null}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-4">
          <Item label="Monthly rent" value={formatRupees(tenant.monthly_rent)} />
          <Item label="Security deposit" value={formatRupees(tenant.security_deposit)} />
          <Item label="Move-in date" value={formatDate(tenant.move_in_date)} />
          <Item label="Date of birth" value={formatDate(tenant.date_of_birth)} />
          <Item
            label="Emergency contact"
            value={
              tenant.emergency_contact_name || tenant.emergency_contact_phone
                ? [tenant.emergency_contact_name, tenant.emergency_contact_phone].filter(Boolean).join(' · ')
                : '—'
            }
          />
        </dl>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <LifecycleCard tenant={tenant} />
        <BedCard tenant={tenant} />
        <DepositCard tenantId={tenant.id} />
        <BillsCard tenant={tenant} />
        <LoginCard tenant={tenant} />
        <DocumentsPanel tenantId={tenant.id} canUpload canVerify canDelete />
      </div>

      {editing ? (
        <TenantFormDrawer
          pgId={tenant.pg_id}
          tenant={tenant}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}

      {confirmingDelete ? (
        <ConfirmDelete
          open
          itemKind="tenant"
          itemName={tenant.full_name}
          consequence="will be removed, and their bed (if any) freed."
          requireTyping={false}
          busy={deleting.isLoading}
          error={deleting.error}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={async () => {
            const ok = await deleteTenant(tenant.id).unwrap().then(() => true).catch(() => false)
            if (ok) navigate('..', { relative: 'path' })
          }}
        />
      ) : null}
    </>
  )
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-medium text-slate-800">{value}</dd>
    </div>
  )
}

function LifecycleCard({ tenant }: { tenant: Tenant }) {
  const [change, state] = useChangeTenantStatusMutation()

  return (
    <Card>
      <CardTitle>Status</CardTitle>
      {state.error ? (
        <div className="mb-3">
          <ErrorNote>{apiErrorMessage(state.error)}</ErrorNote>
        </div>
      ) : null}

      {tenant.status === 'lead_booked' ? (
        <>
          <p className="mb-3 text-sm text-slate-600">
            Booked. Mark them as moved in on the day they arrive.
          </p>
          <Button
            onClick={() => change({ id: tenant.id, status: 'move_in' })}
            disabled={!tenant.bed || state.isLoading}
          >
            Mark as moved in
          </Button>
          {!tenant.bed ? (
            <p className="mt-2 text-xs text-amber-700">Assign a bed first.</p>
          ) : null}
        </>
      ) : null}

      {tenant.status === 'move_in' ? (
        <>
          <p className="mb-3 text-sm text-slate-600">
            Moved in on {formatDate(tenant.move_in_date)}. Mark them active once they have settled in.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => change({ id: tenant.id, status: 'active' })} disabled={state.isLoading}>
              Mark as active
            </Button>
            <Button
              variant="secondary"
              onClick={() => change({ id: tenant.id, status: 'lead_booked' })}
              disabled={state.isLoading}
            >
              Undo move-in
            </Button>
          </div>
        </>
      ) : null}

      {tenant.status === 'active' ? (
        <p className="text-sm text-slate-600">
          Staying here. Notice and move-out arrive in a later phase.
        </p>
      ) : null}
    </Card>
  )
}

function BedCard({ tenant }: { tenant: Tenant }) {
  const beds = useVacantBeds(tenant.pg_id)
  const [bedId, setBedId] = useState('')
  const [assign, assigning] = useAssignBedMutation()
  const [removeFromBed, removing] = useRemoveFromBedMutation()
  const error = assigning.error ?? removing.error
  const canChange = ['lead_booked', 'move_in', 'active'].includes(tenant.status)

  return (
    <Card>
      <CardTitle>Bed</CardTitle>
      {error ? (
        <div className="mb-3">
          <ErrorNote>{apiErrorMessage(error)}</ErrorNote>
        </div>
      ) : null}

      {tenant.bed ? (
        <p className="mb-3 text-sm text-slate-800">
          <span className="font-medium">
            Room {tenant.bed.room_number} · {tenant.bed.bed_label}
          </span>
          <span className="block text-xs text-slate-500">
            {tenant.bed.floor_label}, {tenant.bed.building_name}
          </span>
        </p>
      ) : (
        <p className="mb-3 text-sm text-slate-500">No bed assigned yet.</p>
      )}

      {canChange ? (
        <div className="space-y-2">
          <BedSelect
            value={bedId}
            onChange={setBedId}
            options={beds}
            noneLabel={beds.length === 0 ? 'No vacant beds' : tenant.bed ? 'Move to another bed…' : 'Choose a bed…'}
            disabled={beds.length === 0}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                const ok = await assign({ id: tenant.id, bed_id: bedId }).unwrap().then(() => true).catch(() => false)
                if (ok) setBedId('')
              }}
              disabled={!bedId || assigning.isLoading}
            >
              {tenant.bed ? 'Move tenant' : 'Assign bed'}
            </Button>
            {tenant.bed && tenant.status === 'lead_booked' ? (
              <Button variant="secondary" onClick={() => removeFromBed(tenant.id)} disabled={removing.isLoading}>
                Remove from bed
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  )
}

function LoginCard({ tenant }: { tenant: Tenant }) {
  const [createOrReset, state] = useCreateOrResetLoginMutation()
  const [issued, setIssued] = useState<TenantLogin | null>(null)

  const run = async () => {
    const result = await createOrReset(tenant.id).unwrap().catch(() => null)
    if (result) setIssued(result)
  }

  return (
    <Card className="lg:col-span-2">
      <CardTitle>Tenant login</CardTitle>
      {state.error ? (
        <div className="mb-3">
          <ErrorNote>{apiErrorMessage(state.error)}</ErrorNote>
        </div>
      ) : null}

      {issued ? (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
          <p className="font-medium text-emerald-900">
            {issued.created ? 'Login created' : 'Password reset'} — share these with {tenant.full_name}:
          </p>
          <p className="mt-2 text-slate-800">
            Email: <span className="font-medium">{issued.email}</span>
          </p>
          <p className="text-slate-800">
            Temporary password:{' '}
            <span className="font-mono font-semibold tracking-wide select-all">{issued.temporary_password}</span>
          </p>
          <p className="mt-2 text-xs text-emerald-800">Shown once. It cannot be retrieved later, only reset.</p>
        </div>
      ) : null}

      <p className="mb-3 text-sm text-slate-600">
        {tenant.has_login
          ? 'They can sign in with their email address.'
          : tenant.email
            ? 'Give them a login so they can see their own bed and details.'
            : 'Add an email address (Edit) to give them a login.'}
      </p>
      <Button
        variant={tenant.has_login ? 'secondary' : 'primary'}
        onClick={run}
        disabled={state.isLoading || !tenant.email}
      >
        {tenant.has_login ? 'Reset password' : 'Create login'}
      </Button>
    </Card>
  )
}

function BillsCard({ tenant }: { tenant: Tenant }) {
  const billable = tenant.status === 'move_in' || tenant.status === 'active'
  return (
    <Card>
      <CardTitle>Bills</CardTitle>
      <p className="mb-3 text-sm text-slate-600">
        {billable
          ? 'Create this tenant\'s monthly invoice and record what they pay.'
          : 'Bills start once the tenant has moved in.'}
      </p>
      {billable ? (
        <Link
          to={`/properties/${tenant.pg_id}/bills`}
          className="text-sm font-medium text-brand-600 hover:underline"
        >
          Open bills &amp; payments →
        </Link>
      ) : null}
    </Card>
  )
}
