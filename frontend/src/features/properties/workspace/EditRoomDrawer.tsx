import { useState } from 'react'

import { Button, Drawer, ErrorNote, Field, Select, TextInput } from '@/components/ui'
import type { RoomType, RoomWithBeds } from '@/types/api'
import { apiErrorMessage } from '@/utils/format'

import { useUpdateRoomMutation } from '../propertiesApi'
import { ROOM_TYPES } from '../setup/ConfigureFloorDrawer'

/**
 * Change one room after it was saved — the odd single or the pricier corner
 * room on a floor that was created with "Save all".
 */
export function EditRoomDrawer({
  room,
  pgId,
  onClose,
}: {
  room: RoomWithBeds
  pgId: string
  onClose: () => void
}) {
  const [updateRoom, { isLoading, error }] = useUpdateRoomMutation()
  const [number, setNumber] = useState(room.room_number)
  const [type, setType] = useState<RoomType>(room.room_type)
  const [beds, setBeds] = useState(String(room.total_beds))
  const [rent, setRent] = useState(room.monthly_rent ?? '')
  const [description, setDescription] = useState(room.description ?? '')

  const bedCount = Number(beds)
  const canSave =
    number.trim() !== '' &&
    String(rent).trim() !== '' &&
    Number.isInteger(bedCount) &&
    bedCount >= 1

  const save = async () => {
    const ok = await updateRoom({
      roomId: room.id,
      pgId,
      room_number: number.trim(),
      room_type: type,
      total_beds: bedCount,
      monthly_rent: String(rent).trim(),
      description: description.trim() || null,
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
      title={`Edit room ${room.room_number}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave || isLoading}>
            {isLoading ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      }
    >
      {error ? (
        <div className="mb-4">
          <ErrorNote>{apiErrorMessage(error, 'Could not save')}</ErrorNote>
        </div>
      ) : null}

      <div className="grid gap-4">
        <Field label="Room number" required>
          <TextInput value={number} onChange={(e) => setNumber(e.target.value)} />
        </Field>
        <Field label="Room type" required>
          <Select
            value={type}
            onChange={(e) => {
              const next = e.target.value as RoomType
              setType(next)
              const preset = ROOM_TYPES.find((t) => t.value === next)
              if (preset && next !== 'sharing') setBeds(String(preset.beds))
            }}
          >
            {ROOM_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Total beds"
          required
          hint="To lower this, first remove the extra beds with ×."
        >
          <TextInput value={beds} inputMode="numeric" onChange={(e) => setBeds(e.target.value)} />
        </Field>
        <Field label="Monthly rent" required hint="Per bed. Custom bed rents are kept.">
          <TextInput value={rent} inputMode="decimal" onChange={(e) => setRent(e.target.value)} />
        </Field>
        <Field label="Description">
          <TextInput value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  )
}
