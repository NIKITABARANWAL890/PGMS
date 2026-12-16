import { Link, Outlet } from 'react-router-dom'

import { Card, CardTitle, EmptyState, ErrorNote, MetricCard, Spinner } from '@/components/ui'
import { AppShell, PageHeader, type NavItem } from '@/components/ui/AppShell'
import { IconBed, IconDashboard, IconFolder, IconReceipt } from '@/components/ui/icons'
import { useAppSelector } from '@/hooks/redux'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import { useMyInvoicesQuery } from '@/features/billing/billingApi'
import { InvoiceStatusBadge, monthLabel } from '@/features/billing/billingUi'
import { pickCurrentBill } from '@/features/billing/TenantBillsPage'
import { DocumentsPanel } from './DocumentsPanel'
import { StatusBadge } from './tenantUi'
import { useGetMyTenantQuery } from './tenantsApi'

// The tenant's own shell. Deliberately small: a tenant sees their stay and their
// bills and documents. Complaints arrive in a later phase and are not listed yet.
const TENANT_NAV: NavItem[] = [
  { label: 'My stay', to: '/', icon: <IconDashboard /> },
  { label: 'Bills', to: '/bills', icon: <IconReceipt /> },
  { label: 'Documents', to: '/documents', icon: <IconFolder /> },
]

export default function TenantLayout() {
  return (
    <AppShell brand="My PG" navItems={TENANT_NAV}>
      <Outlet />
    </AppShell>
  )
}

const formatDate = (value: string | null) =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

export function TenantHomePage() {
  const user = useAppSelector((state) => state.auth.user)
  const { data: tenant, isLoading, error } = useGetMyTenantQuery()

  if (isLoading) return <Spinner label="Loading your stay" />
  if (error || !tenant) {
    return (
      <>
        <PageHeader title={`Welcome, ${user?.full_name ?? 'there'}`} />
        <ErrorNote>
          {apiErrorMessage(error, 'We could not find your stay details. Please contact your PG owner.')}
        </ErrorNote>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={`Welcome, ${tenant.full_name}`}
        description={tenant.pg_name}
        action={<StatusBadge status={tenant.status} />}
      />

      {tenant.bed ? (
        <Card className="mb-4">
          <CardTitle>Your bed</CardTitle>
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 [&>svg]:h-6 [&>svg]:w-6">
              <IconBed />
            </span>
            <div>
              <p className="text-lg font-semibold text-slate-900">
                Room {tenant.bed.room_number} · {tenant.bed.bed_label}
              </p>
              <p className="text-sm text-slate-600">
                {tenant.bed.floor_label}, {tenant.bed.building_name}
              </p>
            </div>
          </div>
        </Card>
      ) : (
        <div className="mb-4">
          <EmptyState title="No bed assigned yet" hint="Your PG owner will assign one soon." />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3">
        <MetricCard label="Monthly rent" value={formatRupees(tenant.monthly_rent)} />
        <MetricCard label="Security deposit" value={formatRupees(tenant.security_deposit)} />
        <MetricCard label="Move-in date" value={formatDate(tenant.move_in_date)} />
      </div>

      <BillGlance />

      <Card className="mt-4">
        <CardTitle>My details</CardTitle>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-slate-500">Phone</dt>
            <dd className="font-medium text-slate-800">{tenant.phone}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Email</dt>
            <dd className="font-medium text-slate-800">{tenant.email ?? '—'}</dd>
          </div>
        </dl>
      </Card>
    </>
  )
}

export function TenantDocumentsPage() {
  const { data: tenant, isLoading } = useGetMyTenantQuery()

  if (isLoading) return <Spinner label="Loading" />
  if (!tenant) return <EmptyState title="No stay details found" hint="Please contact your PG owner." />

  return (
    <>
      <PageHeader
        title="My documents"
        description="Upload your ID so your PG owner can verify it."
      />
      <div className="grid gap-4">
        <DocumentsPanel tenantId={tenant.id} canUpload canVerify={false} canDelete />
      </div>
    </>
  )
}

/** A one-line look at the bill that matters most, linking to the full page. */
function BillGlance() {
  const { data: invoices = [] } = useMyInvoicesQuery()
  const bill = pickCurrentBill(invoices)
  if (!bill) return null
  const owing = Number(bill.balance) > 0
  return (
    <Link to="/bills" className="mt-4 block">
      <Card className="transition-shadow hover:shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              {owing ? 'Current bill' : 'Latest bill'} · {monthLabel(bill.invoice_month)}
            </p>
            <p className={`mt-1 text-xl font-semibold ${owing ? 'text-red-700' : 'text-emerald-700'}`}>
              {owing ? `${formatRupees(bill.balance)} to pay` : 'All paid'}
            </p>
          </div>
          <InvoiceStatusBadge status={bill.status} />
        </div>
      </Card>
    </Link>
  )
}
