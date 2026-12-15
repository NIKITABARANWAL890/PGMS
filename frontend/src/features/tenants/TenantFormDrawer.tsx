import { useState } from 'react'

import { Button, Drawer, ErrorNote, Field, TextInput } from '@/components/ui'
import type { Tenant } from '@/types/api'
import { apiErrorMessage } from '@/utils/format'

import { BedSelect, useVacantBeds } from './tenantUi'
import {
  useCreateTenantMutation,
  useUpdateTenantMutation,
  type TenantBody,
} from './tenantsApi'

interface FormState {
  full_name: string
  phone: string
  email: string
  date_of_birth: string
  emergency_contact_name: string
  emergency_contact_phone: string
  monthly_rent: string
  security_deposit: string
  bed_id: string
}

function initial(tenant: Tenant | undefined, bedId: string): FormState {
  return {
    full_name: tenant?.full_name ?? '',
    phone: tenant?.phone ?? '',
    email: tenant?.email ?? '',
    date_of_birth: tenant?.date_of_birth ?? '',
    emergency_contact_name: tenant?.emergency_contact_name ?? '',
    emergency_contact_phone: tenant?.emergency_contact_phone ?? '',
    monthly_rent: tenant ? String(Number(tenant.monthly_rent)) : '',
    security_deposit: tenant ? String(Number(tenant.security_deposit)) : '',
    bed_id: bedId,
  }
}

const orNull = (value: string) => (value.trim() === '' ? null : value.trim())

/**
 * Add a tenant, or edit one. In add mode a bed can be chosen right away, and
 * choosing one fills in that bed's rent — so the common case (a tenant for a
 * specific empty bed) needs no rent typing at all.
 */
export function TenantFormDrawer({
  pgId,
  tenant,
  presetBedId = '',
  onClose,
  onSaved,
}: {
  pgId: string
  /** Present = edit mode. */
  tenant?: Tenant
  presetBedId?: string
  onClose: () => void
  onSaved: (tenant: Tenant) => void
}) {
  const editing = Boolean(tenant)
  const beds = useVacantBeds(pgId)
  const [create, creating] = useCreateTenantMutation()
  const [update, updating] = useUpdateTenantMutation()
  const [form, setForm] = useState<FormState>(() => initial(tenant, presetBedId))
  const [rentTouched, setRentTouched] = useState(editing)
  const [problem, setProblem] = useState<string | null>(null)

  const busy = creating.isLoading || updating.isLoading
  const apiError = creating.error ?? updating.error
  const set = (field: keyof FormState) => (value: string) =>
    setForm((current) => ({ ...current, [field]: value }))

  const pickBed = (bedId: string) => {
    const bed = beds.find((option) => option.id === bedId)
    setForm((current) => ({
      ...current,
      bed_id: bedId,
      monthly_rent:
        !rentTouched && bed?.rent ? String(Number(bed.rent)) : current.monthly_rent,
    }))
  }

  // Beds can arrive after the drawer opens; fill the preset bed's rent once.
  const presetBed = beds.find((option) => option.id === presetBedId)
  if (!editing && presetBed?.rent && !rentTouched && form.monthly_rent === '') {
    setForm((current) => ({ ...current, monthly_rent: String(Number(presetBed.rent)) }))
  }

  const validate = (): string | null => {
    if (!form.full_name.trim()) return 'Full name is required'
    if (!/^[0-9]{10,15}$/.test(form.phone.trim())) return 'Enter a 10-digit phone number'
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) {
      return 'Enter a valid email address'
    }
    if (form.emergency_contact_phone.trim() && !/^[0-9]{10,15}$/.test(form.emergency_contact_phone.trim())) {
      return 'Enter a 10-digit emergency contact number'
    }
    if (form.monthly_rent.trim() === '' || Number(form.monthly_rent) < 0 || Number.isNaN(Number(form.monthly_rent))) {
      return 'Enter the monthly rent'
    }
    if (Number(form.security_deposit || '0') < 0 || Number.isNaN(Number(form.security_deposit || '0'))) {
      return 'Enter a valid security deposit'
    }
    return null
  }

  const submit = async () => {
    const message = validate()
    setProblem(message)
    if (message) return

    const body: TenantBody = {
      full_name: form.full_name.trim(),
      phone: form.phone.trim(),
      email: orNull(form.email),
      date_of_birth: orNull(form.date_of_birth),
      emergency_contact_name: orNull(form.emergency_contact_name),
      emergency_contact_phone: orNull(form.emergency_contact_phone),
      monthly_rent: form.monthly_rent.trim(),
      security_deposit: form.security_deposit.trim() || '0',
    }
    try {
      const saved = tenant
        ? await update({ id: tenant.id, ...body }).unwrap()
        : await create({ pgId, bed_id: form.bed_id || null, ...body }).unwrap()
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
      title={editing ? 'Edit tenant' : 'Add tenant'}
      description={editing ? tenant?.full_name : 'Basic details, rent, and optionally a bed.'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add tenant'}
          </Button>
        </div>
      }
    >
      {problem || apiError ? (
        <div className="mb-4">
          <ErrorNote>{problem ?? apiErrorMessage(apiError, 'Could not save the tenant')}</ErrorNote>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" required>
          <TextInput value={form.full_name} onChange={(e) => set('full_name')(e.target.value)} placeholder="Ravi Kumar" />
        </Field>
        <Field label="Phone number" required>
          <TextInput value={form.phone} inputMode="numeric" onChange={(e) => set('phone')(e.target.value)} placeholder="9876543210" />
        </Field>
        <Field label="Email" hint="Needed later to give them a login.">
          <TextInput type="email" value={form.email} onChange={(e) => set('email')(e.target.value)} placeholder="ravi@example.com" />
        </Field>
        <Field label="Date of birth">
          <TextInput type="date" value={form.date_of_birth} onChange={(e) => set('date_of_birth')(e.target.value)} />
        </Field>

        {!editing ? (
          <div className="sm:col-span-2">
            <Field label="Bed" hint={beds.length === 0 ? 'No vacant beds right now.' : 'Optional. You can assign one later.'}>
              <BedSelect value={form.bed_id} onChange={pickBed} options={beds} noneLabel="No bed yet" />
            </Field>
          </div>
        ) : null}

        <Field label="Monthly rent" required hint="Per month, in ₹.">
          <TextInput
            value={form.monthly_rent}
            inputMode="decimal"
            onChange={(e) => {
              setRentTouched(true)
              set('monthly_rent')(e.target.value)
            }}
          />
        </Field>
        <Field label="Security deposit" hint="In ₹.">
          <TextInput value={form.security_deposit} inputMode="decimal" onChange={(e) => set('security_deposit')(e.target.value)} placeholder="0" />
        </Field>

        <Field label="Emergency contact name">
          <TextInput value={form.emergency_contact_name} onChange={(e) => set('emergency_contact_name')(e.target.value)} />
        </Field>
        <Field label="Emergency contact phone">
          <TextInput value={form.emergency_contact_phone} inputMode="numeric" onChange={(e) => set('emergency_contact_phone')(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}
