import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { DataTable, type Column } from '@/components/tables/DataTable'
import {
  Button,
  Card,
  CardTitle,
  Drawer,
  EmptyState,
  ErrorNote,
  Field,
  MetricCard,
  Spinner,
  TextInput,
} from '@/components/ui'
import type { InvoiceRow, TenantDues } from '@/types/api'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import {
  useBulkCreateInvoicesMutation,
  useGetDuesQuery,
  useListInvoicesQuery,
} from './billingApi'
import { currentMonthISO, formatDay, InvoiceStatusBadge, monthLabel } from './billingUi'
import { InvoiceFormDrawer } from './InvoiceFormDrawer'

/**
 * Bills for one property and one month: what was billed, what came in, what is
 * still owed, and who is late. Shared by the property's "Bills" tab and the main
 * Bills & Payments page. Every figure is the API's own.
 */
export function BillingPanel({ pgId }: { pgId: string }) {
  const navigate = useNavigate()
  const [month, setMonth] = useState(currentMonthISO().slice(0, 7))
  const [creating, setCreating] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const monthISO = `${month}-01`

  const dues = useGetDuesQuery({ pgId, month: monthISO })
  const invoices = useListInvoicesQuery({ pgId, month: monthISO })

  const columns: Column<InvoiceRow>[] = [
    {
      header: 'Tenant',
      cell: (row) => (
        <Link
          to={`/properties/${pgId}/bills/${row.id}`}
          className="font-medium text-brand-600 hover:underline"
        >
          {row.tenant_name}
        </Link>
      ),
    },
    { header: 'Total', align: 'right', cell: (row) => formatRupees(row.total) },
    { header: 'Paid', align: 'right', cell: (row) => formatRupees(row.paid) },
    {
      header: 'Balance',
      align: 'right',
      cell: (row) => (
        <span className={Number(row.balance) > 0 ? 'font-medium text-red-700' : 'text-slate-500'}>
          {formatRupees(row.balance)}
        </span>
      ),
    },
    { header: 'Due', cell: (row) => formatDay(row.due_date) },
    { header: 'Status', cell: (row) => <InvoiceStatusBadge status={row.status} /> },
  ]

  const dueColumns: Column<TenantDues>[] = [
    {
      header: 'Tenant',
      cell: (row) => (
        <div>
          <Link
            to={`/properties/${pgId}/tenants/${row.tenant_id}`}
            className="font-medium text-brand-600 hover:underline"
          >
            {row.tenant_name}
          </Link>
          <p className="text-xs text-slate-500">{row.phone}</p>
        </div>
      ),
    },
    {
      header: 'Owes',
      align: 'right',
      cell: (row) => <span className="font-medium text-slate-900">{formatRupees(row.outstanding)}</span>,
    },
    {
      header: 'Overdue',
      align: 'right',
      cell: (row) =>
        Number(row.overdue) > 0 ? (
          <span className="font-medium text-red-700">{formatRupees(row.overdue)}</span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    { header: 'Oldest due', cell: (row) => formatDay(row.oldest_due_date) },
    { header: 'Open bills', align: 'right', cell: (row) => row.open_invoices },
  ]

  const summary = dues.data?.month_summary

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:w-48">
          <Field label="Month">
            <TextInput type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setBulkOpen(true)}>
            Generate rent for all
          </Button>
          <Button onClick={() => setCreating(true)}>+ New invoice</Button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <MetricCard label={`Billed · ${monthLabel(monthISO)}`} value={formatRupees(summary?.billed)} />
        <MetricCard label="Collected" value={formatRupees(summary?.collected)} tone="positive" />
        <MetricCard label="Still to collect" value={formatRupees(summary?.outstanding)} tone="warning" />
        <MetricCard
          label="Overdue, all months"
          value={formatRupees(dues.data?.overdue_total)}
          tone={Number(dues.data?.overdue_total ?? 0) > 0 ? 'warning' : 'muted'}
        />
      </div>

      <Card className="mb-4">
        <CardTitle>Invoices · {monthLabel(monthISO)}</CardTitle>
        {invoices.isLoading ? (
          <Spinner label="Loading invoices" />
        ) : (invoices.data?.length ?? 0) === 0 ? (
          <EmptyState
            title="No invoices for this month"
            hint="Create one, or generate rent for everyone staying here."
            action={<Button onClick={() => setBulkOpen(true)}>Generate rent for all</Button>}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={invoices.data ?? []}
            rowKey={(row) => row.id}
            emptyMessage="No invoices."
          />
        )}
      </Card>

      <Card>
        <CardTitle>Who owes money</CardTitle>
        {dues.isLoading ? (
          <Spinner label="Loading dues" />
        ) : (dues.data?.tenants.length ?? 0) === 0 ? (
          <p className="text-sm text-slate-500">Nobody owes anything right now.</p>
        ) : (
          <>
            <p className="mb-3 text-sm text-slate-600">
              {formatRupees(dues.data?.outstanding_total)} outstanding across all months, most overdue first.
            </p>
            <DataTable
              columns={dueColumns}
              rows={dues.data?.tenants ?? []}
              rowKey={(row) => row.tenant_id}
              emptyMessage="Nobody owes anything."
            />
          </>
        )}
      </Card>

      {creating ? (
        <InvoiceFormDrawer
          pgId={pgId}
          presetMonth={monthISO}
          onClose={() => setCreating(false)}
          onSaved={(invoice) => {
            setCreating(false)
            navigate(`/properties/${pgId}/bills/${invoice.id}`)
          }}
        />
      ) : null}

      {bulkOpen ? <BulkDrawer pgId={pgId} monthISO={monthISO} onClose={() => setBulkOpen(false)} /> : null}
    </>
  )
}

function BulkDrawer({ pgId, monthISO, onClose }: { pgId: string; monthISO: string; onClose: () => void }) {
  const [generate, state] = useBulkCreateInvoicesMutation()
  const [due, setDue] = useState('')
  const result = state.data

  return (
    <Drawer
      open
      onClose={onClose}
      width="md"
      title="Generate rent for all"
      description={monthLabel(monthISO)}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {result ? 'Done' : 'Cancel'}
          </Button>
          {!result ? (
            <Button
              disabled={state.isLoading}
              onClick={() => generate({ pgId, invoice_month: monthISO, due_date: due || null })}
            >
              {state.isLoading ? 'Generating…' : 'Generate'}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4">
        {state.error ? <ErrorNote>{apiErrorMessage(state.error)}</ErrorNote> : null}
        {result ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <p className="font-medium">
              {result.created} invoice{result.created === 1 ? '' : 's'} created.
            </p>
            {result.skipped_existing > 0 ? (
              <p className="mt-1">{result.skipped_existing} already had one for this month.</p>
            ) : null}
            {result.skipped_not_billable > 0 ? (
              <p className="mt-1">{result.skipped_not_billable} skipped: not moved in yet, or no rent set.</p>
            ) : null}
            <p className="mt-2 text-xs text-emerald-800">
              Add electricity or other charges by opening an invoice and choosing Edit.
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              Creates one rent-only invoice for every tenant who has moved in, using their monthly
              rent. Anyone who already has an invoice for this month is skipped, so it is safe to
              press twice. It does not run by itself: you decide when.
            </p>
            <Field label="Due date" hint="Leave empty for the default.">
              <TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
          </>
        )}
      </div>
    </Drawer>
  )
}
