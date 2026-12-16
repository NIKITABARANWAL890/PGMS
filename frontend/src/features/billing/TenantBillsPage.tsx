import { Badge, Card, CardTitle, EmptyState, Spinner } from '@/components/ui'
import { PageHeader } from '@/components/ui/AppShell'
import type { Invoice } from '@/types/api'
import { formatRupees } from '@/utils/format'

import { useMyInvoicesQuery } from './billingApi'
import { BillSummary, formatDay, InvoiceStatusBadge, METHOD_LABEL, monthLabel } from './billingUi'
import { MyDepositCard } from './DepositCard'

/**
 * The bill the tenant should look at first: the oldest one still owing money
 * (that is the one that is, or will be, late), otherwise the newest.
 */
export function pickCurrentBill(invoices: Invoice[]): Invoice | undefined {
  const owing = invoices.filter((i) => Number(i.balance) > 0)
  if (owing.length > 0) return owing[owing.length - 1] // list is newest first
  return invoices[0]
}

function CurrentBill({ invoice }: { invoice: Invoice }) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{monthLabel(invoice.invoice_month)}</h2>
          <p className="text-sm text-slate-600">Due {formatDay(invoice.due_date)}</p>
        </div>
        <InvoiceStatusBadge status={invoice.status} />
      </div>
      <div className="mt-3 border-t border-slate-100 pt-3">
        <BillSummary invoice={invoice} />
      </div>
      {invoice.note ? <p className="mt-3 text-sm text-slate-500">{invoice.note}</p> : null}
    </Card>
  )
}

export default function TenantBillsPage() {
  const { data: invoices = [], isLoading } = useMyInvoicesQuery()

  if (isLoading) return <Spinner label="Loading your bills" />

  const current = pickCurrentBill(invoices)
  const earlier = invoices.filter((i) => i.id !== current?.id)
  const payments = invoices
    .flatMap((invoice) => invoice.payments.map((payment) => ({ payment, invoice })))
    .sort((a, b) => b.payment.paid_on.localeCompare(a.payment.paid_on))

  return (
    <>
      <PageHeader title="My bills" description="Your rent and charges, and what you have paid." />

      {!current ? (
        <EmptyState title="No bills yet" hint="Your PG owner has not sent a bill. It will show up here." />
      ) : (
        <>
          <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
            {Number(current.balance) > 0 ? 'Current bill' : 'Latest bill'}
          </p>
          <CurrentBill invoice={current} />
        </>
      )}

      {earlier.length > 0 ? (
        <Card className="mt-4">
          <CardTitle>Earlier bills</CardTitle>
          <ul className="divide-y divide-slate-100">
            {earlier.map((invoice) => (
              <li key={invoice.id} className="py-2">
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 py-1">
                    <span className="text-sm font-medium text-slate-900">{monthLabel(invoice.invoice_month)}</span>
                    <span className="flex items-center gap-3 text-sm">
                      <span className="text-slate-600">{formatRupees(invoice.total)}</span>
                      <InvoiceStatusBadge status={invoice.status} />
                    </span>
                  </summary>
                  <div className="mt-3 rounded-lg bg-slate-50 p-3">
                    <BillSummary invoice={invoice} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardTitle>Payment history</CardTitle>
        {payments.length === 0 ? (
          <p className="text-sm text-slate-500">No payments recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {payments.map(({ payment, invoice }) => (
              <li key={payment.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div>
                  <p
                    className={`flex flex-wrap items-center gap-2 text-sm font-medium ${
                      payment.reversed ? 'text-slate-400 line-through' : 'text-slate-900'
                    }`}
                  >
                    {formatRupees(payment.amount)}
                    {payment.reversed ? <Badge tone="slate">Reversed</Badge> : null}
                  </p>
                  <p className="text-xs text-slate-500">
                    {METHOD_LABEL[payment.method]} · {formatDay(payment.paid_on)} · {monthLabel(invoice.invoice_month)} bill
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <MyDepositCard />
    </>
  )
}
