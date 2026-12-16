import type { ReactNode } from 'react'

import { Badge } from '@/components/ui'
import type { Invoice, InvoiceItemType, InvoiceStatus, PaymentMethod } from '@/types/api'
import { formatRupees } from '@/utils/format'

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  unpaid: 'Unpaid',
  partial: 'Part paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
}

const STATUS_TONE: Record<InvoiceStatus, 'green' | 'amber' | 'red' | 'blue' | 'slate'> = {
  unpaid: 'amber',
  partial: 'blue',
  paid: 'green',
  overdue: 'red',
  void: 'slate',
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  cheque: 'Cheque',
}

export const ITEM_LABEL: Record<InvoiceItemType, string> = {
  rent: 'Rent',
  electricity: 'Electricity',
  mess: 'Mess',
  other: 'Other',
}

/** "2026-12-01" -> "December 2026". Parsed by hand so no timezone can shift the day. */
export function monthLabel(isoDate: string): string {
  const [year, month] = isoDate.split('-').map(Number)
  return new Date(year, month - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

export function formatDay(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** Today as YYYY-MM-DD in the browser's local calendar (what an owner means by "today"). */
export function todayISO(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function currentMonthISO(): string {
  return `${todayISO().slice(0, 7)}-01`
}

/**
 * The bill, laid out like the plan's example (Rent / Electricity / Other / Total /
 * Paid / Balance). The owner's invoice page and the tenant's bill page both
 * render this one component from the API's own figures, so the two cannot show
 * different layouts or different numbers.
 */
export function BillSummary({ invoice, footer }: { invoice: Invoice; footer?: ReactNode }) {
  return (
    <div>
      <ul className="divide-y divide-slate-100 text-sm">
        {invoice.items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-slate-700">
              {item.item_type === 'other' || item.label
                ? (item.label ?? ITEM_LABEL[item.item_type])
                : ITEM_LABEL[item.item_type]}
            </span>
            <span className="font-medium text-slate-900">{formatRupees(item.amount)}</span>
          </li>
        ))}
      </ul>

      <dl className="mt-1 space-y-2 border-t border-slate-200 pt-3 text-sm">
        <Row label="Total" value={formatRupees(invoice.total)} strong />
        <Row label="Paid" value={formatRupees(invoice.paid)} />
        <Row
          label="Balance"
          value={formatRupees(invoice.balance)}
          strong
          tone={Number(invoice.balance) > 0 ? 'owe' : 'clear'}
        />
      </dl>
      {footer}
    </div>
  )
}

function Row({
  label,
  value,
  strong,
  tone,
}: {
  label: string
  value: string
  strong?: boolean
  tone?: 'owe' | 'clear'
}) {
  const colour = tone === 'owe' ? 'text-red-700' : tone === 'clear' ? 'text-emerald-700' : 'text-slate-900'
  return (
    <div className="flex items-center justify-between">
      <dt className={strong ? 'font-semibold text-slate-900' : 'text-slate-600'}>{label}</dt>
      <dd className={`${strong ? 'text-base font-semibold' : 'font-medium'} ${colour}`}>{value}</dd>
    </div>
  )
}
