import { useState } from 'react'

import { EmptyState, Field, Select, Spinner } from '@/components/ui'
import { PageHeader } from '@/components/ui/AppShell'
import { useListPGsQuery } from '@/features/properties/propertiesApi'
import { usePGWorkspace } from '@/features/properties/workspace/context'

import { BillingPanel } from './BillingPanel'

/** The "Bills" tab inside a property. */
export function PGBillsTab() {
  const { pg } = usePGWorkspace()
  return <BillingPanel pgId={pg.id} />
}

/** "Bills & Payments" in the main menu: pick a property, then the same panel. */
export default function OwnerBillingPage() {
  const { data: pgs = [], isLoading } = useListPGsQuery()
  const [pgId, setPgId] = useState('')
  const active = pgId || pgs[0]?.id || ''

  if (isLoading) return <Spinner label="Loading" />

  return (
    <>
      <PageHeader title="Bills & Payments" description="Invoices, payments and what is still owed." />
      {pgs.length === 0 ? (
        <EmptyState title="No properties yet" hint="Add a property and some tenants before billing." />
      ) : (
        <>
          {pgs.length > 1 ? (
            <div className="mb-4 max-w-sm">
              <Field label="Property">
                <Select value={active} onChange={(e) => setPgId(e.target.value)}>
                  {pgs.map((pg) => (
                    <option key={pg.id} value={pg.id}>
                      {pg.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : null}
          <BillingPanel key={active} pgId={active} />
        </>
      )}
    </>
  )
}
