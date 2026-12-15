import { Badge, Select } from '@/components/ui'
import { usePgRoomsQuery } from '@/features/properties/propertiesApi'
import type { TenantStatus } from '@/types/api'
import { formatRupees } from '@/utils/format'

export const STATUS_LABEL: Record<TenantStatus, string> = {
  lead_booked: 'Booked',
  move_in: 'Moving in',
  active: 'Active',
  notice_given: 'Notice given',
  move_out: 'Moving out',
  settled: 'Settled',
  exited: 'Exited',
}

const STATUS_TONE: Record<TenantStatus, 'green' | 'amber' | 'red' | 'blue' | 'slate'> = {
  lead_booked: 'amber',
  move_in: 'blue',
  active: 'green',
  notice_given: 'amber',
  move_out: 'amber',
  settled: 'slate',
  exited: 'slate',
}

export function StatusBadge({ status }: { status: TenantStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}

export interface BedOption {
  id: string
  label: string
  rent: string | null
}

/** Every vacant bed in the PG, labelled so you can tell rooms and floors apart. */
export function useVacantBeds(pgId: string): BedOption[] {
  const { data } = usePgRoomsQuery(pgId, { skip: !pgId })
  return (data?.rooms ?? []).flatMap((room) =>
    room.beds
      .filter((bed) => bed.status === 'vacant')
      .map((bed) => ({
        id: bed.id,
        rent: bed.monthly_rent,
        label: `Room ${room.room_number} · ${room.floor_label} — ${bed.bed_label} (${formatRupees(bed.monthly_rent)})`,
      })),
  )
}

export function BedSelect({
  value,
  onChange,
  options,
  noneLabel,
  disabled,
}: {
  value: string
  onChange: (bedId: string) => void
  options: BedOption[]
  /** Text of the empty choice; omit when a bed must be picked. */
  noneLabel?: string
  disabled?: boolean
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      <option value="">{noneLabel ?? 'Select a vacant bed'}</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}
