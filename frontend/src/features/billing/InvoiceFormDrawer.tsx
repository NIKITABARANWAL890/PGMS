import { useMemo, useState } from 'react'

import { Button, Drawer, ErrorNote, Field, Select, TextInput } from '@/components/ui'
import { useListTenantsQuery } from '@/features/tenants/tenantsApi'
import type { Invoice, InvoiceItemType } from '@/types/api'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import { useCreateInvoiceMutation, useUpdateInvoiceMutation, type ItemBody } from './billingApi'
import { currentMonthISO, ITEM_LABEL } from './billingUi'

interface Line {
  key: number
  type: InvoiceItemType
  label: string
  amount: string
}

let nextKey = 1
const newLine = (type: InvoiceItemType, amount = '', label = ''): Line => ({
  key: nextKey++,
  type,
  amount,
  label,
})

/** Rupees typed by a person -> whole paise, for a live total only. The server
 *  does the real arithmetic (in Decimal); this preview never gets saved. */
const toPaise = (value: string) => {
  const n = Number(value)
  return value.trim() === '' || Number.isNaN(n) ? 0 : Math.round(n * 100)
}

const ADDABLE: InvoiceItemType[] = ['electricity', 'mess', 'other']

/**
 * Create an invoice for one tenant, or edit one that has no payments yet.
 * The rent line is prefilled from the tenant's rent and stays editable, because
 * a tenant who moved in mid-month owes part of a month and proration is the
 * owner's call.
 */
export function InvoiceFormDrawer({
  pgId,
  invoice,
  presetTenantId = '',
  presetMonth,
  onClose,
  onSaved,
}: {
  pgId: string
  /** Present = edit mode. */
  invoice?: Invoice
  presetTenantId?: string
  /** First day of the month, YYYY-MM-01. */
  presetMonth?: string
  onClose: () => void
  onSaved: (invoice: Invoice) => void
}) {
  const editing = Boolean(invoice)
  const { data: tenants = [] } = useListTenantsQuery({ pgId })
  const billable = tenants.filter((t) => t.status === 'move_in' || t.status === 'active')

  const [create, creating] = useCreateInvoiceMutation()
  const [update, updating] = useUpdateInvoiceMutation()

  const [tenantId, setTenantId] = useState(invoice?.tenant_id ?? presetTenantId)
  const [month, setMonth] = useState((invoice?.invoice_month ?? presetMonth ?? currentMonthISO()).slice(0, 7))
  const [due, setDue] = useState(invoice?.due_date ?? '')
  const [note, setNote] = useState(invoice?.note ?? '')
  const [lines, setLines] = useState<Line[]>(() =>
    invoice
      ? invoice.items.map((i) => newLine(i.item_type, String(Number(i.amount)), i.label ?? ''))
      : [newLine('rent')],
  )
  const [rentTouched, setRentTouched] = useState(editing)
  const [problem, setProblem] = useState<string | null>(null)

  const busy = creating.isLoading || updating.isLoading
  const apiError = creating.error ?? updating.error
  const tenant = billable.find((t) => t.id === tenantId)

  // Fill the rent line from the tenant's rent until the owner types their own.
  const rentLine = lines.find((l) => l.type === 'rent')
  if (!editing && tenant && !rentTouched && rentLine && rentLine.amount === '' && Number(tenant.monthly_rent) > 0) {
    setLines((current) =>
      current.map((l) => (l.type === 'rent' ? { ...l, amount: String(Number(tenant.monthly_rent)) } : l)),
    )
  }

  const setLine = (key: number, patch: Partial<Line>) =>
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const totalPaise = useMemo(() => lines.reduce((sum, l) => sum + toPaise(l.amount), 0), [lines])

  const validate = (): string | null => {
    if (!editing && !tenantId) return 'Choose a tenant'
    if (!month) return 'Choose the billing month'
    const filled = lines.filter((l) => l.amount.trim() !== '' || l.type === 'rent')
    for (const l of filled) {
      if (l.amount.trim() === '' || Number.isNaN(Number(l.amount))) {
        return `Enter an amount for ${ITEM_LABEL[l.type].toLowerCase()}`
      }
      if (l.type !== 'other' && Number(l.amount) < 0) {
        return 'Only an "Other" line can be negative (a discount)'
      }
      if (l.type === 'other' && !l.label.trim()) return 'Describe each "Other" charge, for example Laundry'
    }
    if (totalPaise <= 0) return 'The invoice total must be more than zero'
    return null
  }

  const submit = async () => {
    const message = validate()
    setProblem(message)
    if (message) return

    const items: ItemBody[] = lines
      .filter((l) => l.amount.trim() !== '')
      .map((l) => ({
        item_type: l.type,
        label: l.type === 'other' ? l.label.trim() : null,
        amount: l.amount.trim(),
      }))
    const monthISO = `${month}-01`
    try {
      const saved = invoice
        ? await update({ id: invoice.id, due_date: due || undefined, note: note || null, items }).unwrap()
        : await create({
            tenantId,
            invoice_month: monthISO,
            due_date: due || null,
            note: note.trim() || null,
            items,
          }).unwrap()
      onSaved(saved)
    } catch {
      /* shown through apiError */
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={editing ? 'Edit invoice' : 'New invoice'}
      description={editing ? `${invoice?.tenant_name}` : 'Rent plus any extra charges for one month.'}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            Total <span className="text-base font-semibold text-slate-900">{formatRupees(totalPaise / 100)}</span>
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Create invoice'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {problem || apiError ? <ErrorNote>{problem ?? apiErrorMessage(apiError)}</ErrorNote> : null}

        {!editing ? (
          <Field label="Tenant" required hint={billable.length === 0 ? 'Only tenants who have moved in can be billed.' : undefined}>
            <Select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">{billable.length === 0 ? 'No one to bill yet' : 'Choose a tenant…'}</option>
              {billable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                  {t.bed ? ` · Room ${t.bed.room_number}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Billing month" required>
            <TextInput type="month" value={month} disabled={editing} onChange={(e) => setMonth(e.target.value)} />
          </Field>
          <Field label="Due date" hint="Leave empty for the default">
            <TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Charges</p>
          <div className="space-y-3">
            {lines.map((line) => (
              <div key={line.key} className="rounded-lg border border-slate-200 p-3">
                <div className="grid grid-cols-[1fr_auto] items-end gap-3">
                  {line.type === 'rent' ? (
                    <p className="pb-2 text-sm font-medium text-slate-800">Rent</p>
                  ) : (
                    <Select
                      aria-label="Charge type"
                      value={line.type}
                      onChange={(e) => setLine(line.key, { type: e.target.value as InvoiceItemType })}
                    >
                      {ADDABLE.map((t) => (
                        <option key={t} value={t}>
                          {ITEM_LABEL[t]}
                        </option>
                      ))}
                    </Select>
                  )}
                  <div className="w-32">
                    <TextInput
                      aria-label={`${ITEM_LABEL[line.type]} amount`}
                      inputMode="decimal"
                      placeholder="₹ amount"
                      value={line.amount}
                      onChange={(e) => {
                        if (line.type === 'rent') setRentTouched(true)
                        setLine(line.key, { amount: e.target.value })
                      }}
                    />
                  </div>
                </div>
                {line.type === 'other' ? (
                  <div className="mt-2">
                    <TextInput
                      aria-label="Describe the charge"
                      placeholder="What is it for? e.g. Laundry, or Discount (enter a negative amount)"
                      value={line.label}
                      onChange={(e) => setLine(line.key, { label: e.target.value })}
                    />
                  </div>
                ) : null}
                {line.type !== 'rent' ? (
                  <button
                    type="button"
                    className="mt-2 text-xs font-medium text-red-600 hover:underline"
                    onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => setLines((current) => [...current, newLine('electricity')])}
          >
            + Add a charge
          </Button>
        </div>

        <Field label="Note" hint="Optional. Shown on the invoice.">
          <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}
