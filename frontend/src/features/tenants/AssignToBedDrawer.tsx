import { useState } from 'react'

import { Button, Drawer, ErrorNote, Field, Select } from '@/components/ui'
import { apiErrorMessage } from '@/utils/format'

import { TenantFormDrawer } from './TenantFormDrawer'
import { useAssignBedMutation, useListTenantsQuery } from './tenantsApi'

/**
 * Fill one empty bed: pick someone who has no bed yet, or add a new tenant
 * straight into it. Opened from the Beds tab, where the bed is already known.
 */
export function AssignToBedDrawer({
  pgId,
  bedId,
  bedName,
  onClose,
}: {
  pgId: string
  bedId: string
  bedName: string
  onClose: () => void
}) {
  const { data: tenants = [] } = useListTenantsQuery({ pgId })
  const [assign, state] = useAssignBedMutation()
  const [tenantId, setTenantId] = useState('')
  const [adding, setAdding] = useState(false)

  // Anyone still on the way in who has no bed. Moving a tenant who already has
  // one is done from their own page, where both beds are visible.
  const waiting = tenants.filter(
    (t) => !t.bed && (t.status === 'lead_booked' || t.status === 'move_in' || t.status === 'active'),
  )

  if (adding) {
    return <TenantFormDrawer pgId={pgId} presetBedId={bedId} onClose={onClose} onSaved={onClose} />
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="md"
      title="Assign a tenant"
      description={bedName}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!tenantId || state.isLoading}
            onClick={async () => {
              const ok = await assign({ id: tenantId, bed_id: bedId }).unwrap().then(() => true).catch(() => false)
              if (ok) onClose()
            }}
          >
            {state.isLoading ? 'Assigning…' : 'Assign to this bed'}
          </Button>
        </div>
      }
    >
      {state.error ? (
        <div className="mb-4">
          <ErrorNote>{apiErrorMessage(state.error)}</ErrorNote>
        </div>
      ) : null}

      <Field label="Existing tenant without a bed" hint={waiting.length === 0 ? 'Everyone already has a bed.' : undefined}>
        <Select value={tenantId} onChange={(e) => setTenantId(e.target.value)} disabled={waiting.length === 0}>
          <option value="">{waiting.length === 0 ? 'No one waiting' : 'Choose a tenant…'}</option>
          {waiting.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name} · {t.phone}
            </option>
          ))}
        </Select>
      </Field>

      <p className="my-4 text-center text-xs tracking-wide text-slate-400 uppercase">or</p>
      <Button variant="secondary" className="w-full" onClick={() => setAdding(true)}>
        + Add a new tenant to this bed
      </Button>
    </Drawer>
  )
}
