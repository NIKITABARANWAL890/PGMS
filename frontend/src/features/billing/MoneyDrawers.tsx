import { useState } from 'react'

import { Button, Drawer, ErrorNote, Field, Select, TextInput } from '@/components/ui'
import type { Invoice, PaymentMethod } from '@/types/api'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import { useRecordPaymentMutation } from './billingApi'
import { METHOD_LABEL, todayISO } from './billingUi'

const METHODS = Object.keys(METHOD_LABEL) as PaymentMethod[]

/**
 * Record money received against an invoice. The amount starts at the full
 * balance (the common case) and the server refuses anything above it, so a
 * typo cannot overpay.
 */
export function RecordPaymentDrawer({
  invoice,
  onClose,
}: {
  invoice: Invoice
  onClose: () => void
}) {
  const [record, state] = useRecordPaymentMutation()
  const [amount, setAmount] = useState(String(Number(invoice.balance)))
  const [method, setMethod] = useState<PaymentMethod>('upi')
  const [paidOn, setPaidOn] = useState(todayISO())
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const submit = async () => {
    const value = Number(amount)
    if (amount.trim() === '' || Number.isNaN(value) || value <= 0) {
      return setProblem('Enter the amount received')
    }
    if (value > Number(invoice.balance)) {
      return setProblem(`That is more than the balance (${formatRupees(invoice.balance)}).`)
    }
    if (!paidOn) return setProblem('Choose the date it was paid')
    setProblem(null)
    const ok = await record({
      invoiceId: invoice.id,
      amount: amount.trim(),
      method,
      paid_on: paidOn,
      note: note.trim() || null,
    })
      .unwrap()
      .then(() => true)
      .catch(() => false)
    if (ok) onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="md"
      title="Record a payment"
      description={`${invoice.tenant_name} · balance ${formatRupees(invoice.balance)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={state.isLoading}>
            {state.isLoading ? 'Saving…' : 'Record payment'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {problem || state.error ? <ErrorNote>{problem ?? apiErrorMessage(state.error)}</ErrorNote> : null}
        <Field label="Amount received (₹)" required hint="A partial payment is fine.">
          <TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="How was it paid?" required>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date paid" required>
          <TextInput type="date" max={todayISO()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Reference" hint="Optional: UPI transaction ID or cheque number.">
          <TextInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}

/**
 * Ask for a reason before something is reversed or voided. These actions keep
 * the record rather than deleting it, so the reason is what makes the trail
 * useful later.
 */
export function ReasonDrawer({
  title,
  description,
  confirmLabel,
  required = true,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  confirmLabel: string
  required?: boolean
  busy?: boolean
  error?: unknown
  onConfirm: (reason: string) => void
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  return (
    <Drawer
      open
      onClose={onClose}
      width="md"
      title={title}
      description={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              if (required && reason.trim().length < 3) {
                return setProblem('Give a short reason (at least 3 characters)')
              }
              setProblem(null)
              onConfirm(reason.trim())
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {problem || error ? <ErrorNote>{problem ?? apiErrorMessage(error)}</ErrorNote> : null}
        <Field label={required ? 'Reason' : 'Reason (optional)'} required={required}>
          <TextInput value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}
