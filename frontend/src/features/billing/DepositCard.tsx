import { useState } from 'react'

import { Badge, Button, Card, CardTitle, Drawer, ErrorNote, Field, Select, TextInput } from '@/components/ui'
import type { Deposit, DepositEntry, PaymentMethod } from '@/types/api'
import { apiErrorMessage, formatRupees } from '@/utils/format'

import {
  useCollectDepositMutation,
  useGetDepositQuery,
  useMyDepositQuery,
  useReverseDepositMutation,
} from './billingApi'
import { formatDay, METHOD_LABEL, todayISO } from './billingUi'
import { ReasonDrawer } from './MoneyDrawers'

const METHODS = Object.keys(METHOD_LABEL) as PaymentMethod[]

function Figures({ deposit }: { deposit: Deposit }) {
  return (
    <dl className="grid grid-cols-3 gap-3 text-sm">
      <div>
        <dt className="text-xs text-slate-500">Required</dt>
        <dd className="font-semibold text-slate-900">{formatRupees(deposit.required)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Collected</dt>
        <dd className="font-semibold text-emerald-700">{formatRupees(deposit.collected)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Pending</dt>
        <dd className={`font-semibold ${Number(deposit.pending) > 0 ? 'text-red-700' : 'text-slate-900'}`}>
          {formatRupees(deposit.pending)}
        </dd>
      </div>
    </dl>
  )
}

function Entries({
  entries,
  onReverse,
}: {
  entries: DepositEntry[]
  onReverse?: (entry: DepositEntry) => void
}) {
  if (entries.length === 0) return <p className="mt-3 text-sm text-slate-500">Nothing collected yet.</p>
  return (
    <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
          <div className="min-w-0">
            <p
              className={`flex flex-wrap items-center gap-2 text-sm font-medium ${
                entry.reversed ? 'text-slate-400 line-through' : 'text-slate-900'
              }`}
            >
              {formatRupees(entry.amount)}
              {entry.reversed ? <Badge tone="slate">Reversed</Badge> : null}
            </p>
            <p className="text-xs text-slate-500">
              {METHOD_LABEL[entry.method]} · {formatDay(entry.collected_on)}
              {entry.note ? ` · ${entry.note}` : ''}
            </p>
          </div>
          {onReverse && !entry.reversed ? (
            <button
              type="button"
              className="text-sm font-medium text-red-600 hover:underline"
              onClick={() => onReverse(entry)}
            >
              Reverse
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** Owner: required / collected / pending, the collections so far, and a way to add one. */
export function DepositCard({ tenantId }: { tenantId: string }) {
  const { data: deposit } = useGetDepositQuery(tenantId)
  const [collecting, setCollecting] = useState(false)
  const [reversing, setReversing] = useState<DepositEntry | null>(null)
  const [reverse, reverseState] = useReverseDepositMutation()

  if (!deposit) return null
  const required = Number(deposit.required)

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Security deposit</CardTitle>
        <Button
          variant="secondary"
          onClick={() => setCollecting(true)}
          disabled={required <= 0 || Number(deposit.pending) <= 0}
        >
          Collect deposit
        </Button>
      </div>
      {required <= 0 ? (
        <p className="mb-2 text-sm text-slate-500">
          No deposit amount is set for this tenant. Use Edit to set one, then collect it here.
        </p>
      ) : null}
      <Figures deposit={deposit} />
      <Entries entries={deposit.entries} onReverse={setReversing} />

      {collecting ? <CollectDrawer tenantId={tenantId} pending={deposit.pending} onClose={() => setCollecting(false)} /> : null}

      {reversing ? (
        <ReasonDrawer
          title="Reverse this deposit entry"
          description={`${formatRupees(reversing.amount)} by ${METHOD_LABEL[reversing.method]}. It stays on record and goes back to pending.`}
          confirmLabel="Reverse entry"
          busy={reverseState.isLoading}
          error={reverseState.error}
          onClose={() => setReversing(null)}
          onConfirm={async (reason) => {
            const ok = await reverse({ depositId: reversing.id, reason })
              .unwrap()
              .then(() => true)
              .catch(() => false)
            if (ok) setReversing(null)
          }}
        />
      ) : null}
    </Card>
  )
}

function CollectDrawer({ tenantId, pending, onClose }: { tenantId: string; pending: string; onClose: () => void }) {
  const [collect, state] = useCollectDepositMutation()
  const [amount, setAmount] = useState(String(Number(pending)))
  const [method, setMethod] = useState<PaymentMethod>('upi')
  const [on, setOn] = useState(todayISO())
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const submit = async () => {
    const value = Number(amount)
    if (amount.trim() === '' || Number.isNaN(value) || value <= 0) return setProblem('Enter the amount collected')
    if (value > Number(pending)) return setProblem(`That is more than the deposit still pending (${formatRupees(pending)}).`)
    setProblem(null)
    const ok = await collect({ tenantId, amount: amount.trim(), method, collected_on: on, note: note.trim() || null })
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
      title="Collect security deposit"
      description={`Pending ${formatRupees(pending)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={state.isLoading}>
            {state.isLoading ? 'Saving…' : 'Record deposit'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {problem || state.error ? <ErrorNote>{problem ?? apiErrorMessage(state.error)}</ErrorNote> : null}
        <Field label="Amount collected (₹)" required hint="Part of the deposit is fine.">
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
        <Field label="Date collected" required>
          <TextInput type="date" max={todayISO()} value={on} onChange={(e) => setOn(e.target.value)} />
        </Field>
        <Field label="Reference" hint="Optional.">
          <TextInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}

/** Tenant: the same three figures and entries, read only. */
export function MyDepositCard() {
  const { data: deposit } = useMyDepositQuery()
  if (!deposit || (Number(deposit.required) <= 0 && deposit.entries.length === 0)) return null
  return (
    <Card className="mt-4">
      <CardTitle>Security deposit</CardTitle>
      <Figures deposit={deposit} />
      <Entries entries={deposit.entries} />
    </Card>
  )
}
