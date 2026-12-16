import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { Badge, Button, Card, CardTitle, EmptyState, ErrorNote, Spinner } from '@/components/ui'
import type { Payment } from '@/types/api'
import { formatRupees } from '@/utils/format'

import {
  useGetInvoiceQuery,
  useReversePaymentMutation,
  useVoidInvoiceMutation,
} from './billingApi'
import { BillSummary, formatDay, InvoiceStatusBadge, METHOD_LABEL, monthLabel } from './billingUi'
import { InvoiceFormDrawer } from './InvoiceFormDrawer'
import { ReasonDrawer, RecordPaymentDrawer } from './MoneyDrawers'

/** One invoice, owner's view: the bill, its payments, and what can be done to it. */
export default function InvoiceDetailPage() {
  const { pgId = '', invoiceId = '' } = useParams()
  const navigate = useNavigate()
  const { data: invoice, isLoading, isError } = useGetInvoiceQuery(invoiceId, { skip: !invoiceId })

  const [paying, setPaying] = useState(false)
  const [editing, setEditing] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const [reversing, setReversing] = useState<Payment | null>(null)
  const [voidInvoice, voidState] = useVoidInvoiceMutation()
  const [reversePayment, reverseState] = useReversePaymentMutation()

  if (isLoading) return <Spinner label="Loading invoice" />
  if (isError || !invoice) {
    return (
      <EmptyState
        title="Could not load this invoice"
        hint="It may have been removed, or you may not have access."
        action={
          <Link to={`/properties/${pgId}/bills`} className="text-sm font-medium text-brand-600 hover:underline">
            ← Back to bills
          </Link>
        }
      />
    )
  }

  const hasLivePayments = invoice.payments.some((p) => !p.reversed)
  const isVoid = invoice.status === 'void'
  const canEdit = !isVoid && !hasLivePayments
  const canPay = !isVoid && Number(invoice.balance) > 0

  return (
    <>
      <Link
        to={`/properties/${pgId}/bills`}
        className="mb-3 inline-block text-sm font-medium text-brand-600 hover:underline"
      >
        ← All bills
      </Link>

      <Card className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                {monthLabel(invoice.invoice_month)}
              </h2>
              <InvoiceStatusBadge status={invoice.status} />
            </div>
            <p className="mt-1 text-sm text-slate-600">
              <Link
                to={`/properties/${pgId}/tenants/${invoice.tenant_id}`}
                className="font-medium text-brand-600 hover:underline"
              >
                {invoice.tenant_name}
              </Link>{' '}
              · due {formatDay(invoice.due_date)}
            </p>
            {invoice.note ? <p className="mt-1 text-sm text-slate-500">{invoice.note}</p> : null}
            {isVoid ? (
              <p className="mt-2 text-sm text-slate-500">
                Voided{invoice.void_reason ? `: ${invoice.void_reason}` : '.'}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {canPay ? <Button onClick={() => setPaying(true)}>Record payment</Button> : null}
            {canEdit ? (
              <>
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                <Button variant="ghost" onClick={() => setVoiding(true)}>
                  Void
                </Button>
              </>
            ) : null}
          </div>
        </div>

        <div className="mt-4 border-t border-slate-100 pt-4">
          <BillSummary invoice={invoice} />
        </div>
        {!isVoid && hasLivePayments ? (
          <p className="mt-3 text-xs text-slate-500">
            To change or void this invoice, reverse its payments first.
          </p>
        ) : null}
      </Card>

      <Card>
        <CardTitle>Payments</CardTitle>
        {invoice.payments.length === 0 ? (
          <p className="text-sm text-slate-500">No payments recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {invoice.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <div className="min-w-0">
                  <p
                    className={`flex flex-wrap items-center gap-2 text-sm font-medium ${
                      payment.reversed ? 'text-slate-400 line-through' : 'text-slate-900'
                    }`}
                  >
                    {formatRupees(payment.amount)}
                    {payment.reversed ? <Badge tone="slate">Reversed</Badge> : null}
                  </p>
                  <p className="text-xs text-slate-500">
                    {METHOD_LABEL[payment.method]} · {formatDay(payment.paid_on)}
                    {payment.note ? ` · ${payment.note}` : ''}
                  </p>
                  {payment.reversed && payment.reverse_reason ? (
                    <p className="text-xs text-slate-500">Reason: {payment.reverse_reason}</p>
                  ) : null}
                </div>
                {!payment.reversed && !isVoid ? (
                  <button
                    type="button"
                    className="text-sm font-medium text-red-600 hover:underline"
                    onClick={() => setReversing(payment)}
                  >
                    Reverse
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {paying ? <RecordPaymentDrawer invoice={invoice} onClose={() => setPaying(false)} /> : null}

      {editing ? (
        <InvoiceFormDrawer
          pgId={invoice.pg_id}
          invoice={invoice}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}

      {voiding ? (
        <ReasonDrawer
          title="Void this invoice"
          description="It stays on record but is no longer owed, and the month can be billed again."
          confirmLabel="Void invoice"
          required={false}
          busy={voidState.isLoading}
          error={voidState.error}
          onClose={() => setVoiding(false)}
          onConfirm={async (reason) => {
            const ok = await voidInvoice({ id: invoice.id, reason: reason || undefined })
              .unwrap()
              .then(() => true)
              .catch(() => false)
            if (ok) {
              setVoiding(false)
              navigate(`/properties/${pgId}/bills`)
            }
          }}
        />
      ) : null}

      {reversing ? (
        <ReasonDrawer
          title="Reverse this payment"
          description={`${formatRupees(reversing.amount)} by ${METHOD_LABEL[reversing.method]}. It stays on record, marked reversed, and the balance goes back up.`}
          confirmLabel="Reverse payment"
          busy={reverseState.isLoading}
          error={reverseState.error}
          onClose={() => setReversing(null)}
          onConfirm={async (reason) => {
            const ok = await reversePayment({ paymentId: reversing.id, reason })
              .unwrap()
              .then(() => true)
              .catch(() => false)
            if (ok) setReversing(null)
          }}
        />
      ) : null}

      {voidState.error && !voiding ? <ErrorNote>Could not void the invoice.</ErrorNote> : null}
    </>
  )
}
