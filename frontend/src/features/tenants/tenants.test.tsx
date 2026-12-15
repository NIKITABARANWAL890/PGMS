import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderWithProviders } from '@/test/renderWithProviders'
import type { Tenant } from '@/types/api'

import TenantDetailPage from './TenantDetailPage'
import { TenantFormDrawer } from './TenantFormDrawer'

const ROOMS = {
  pg_id: 'pg-1',
  pg_name: 'Sunrise PG',
  total_beds: 3,
  occupied_beds: 1,
  vacant_beds: 2,
  maintenance_beds: 0,
  rooms: [
    {
      id: 'r1',
      floor_id: 'f1',
      room_number: '101',
      room_type: 'double',
      total_beds: 3,
      monthly_rent: '8000.00',
      description: null,
      floor_label: 'Floor 1',
      building_name: 'Main',
      occupied_beds: 1,
      vacant_beds: 2,
      maintenance_beds: 0,
      beds: [
        { id: 'bed-a', room_id: 'r1', bed_label: 'Bed A', status: 'occupied', monthly_rent: '8000.00' },
        { id: 'bed-b', room_id: 'r1', bed_label: 'Bed B', status: 'vacant', monthly_rent: '8500.00' },
        { id: 'bed-c', room_id: 'r1', bed_label: 'Bed C', status: 'maintenance', monthly_rent: '8000.00' },
      ],
    },
  ],
}

const TENANT: Tenant = {
  id: 't1',
  pg_id: 'pg-1',
  pg_name: 'Sunrise PG',
  full_name: 'Ravi Kumar',
  phone: '9000000001',
  email: 'ravi@example.com',
  date_of_birth: null,
  emergency_contact_name: null,
  emergency_contact_phone: null,
  monthly_rent: '8000.00',
  security_deposit: '0.00',
  status: 'lead_booked',
  move_in_date: null,
  has_login: false,
  bed: null,
  created_at: '2026-12-01T00:00:00Z',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function stubServer(tenant: Tenant = TENANT, posts: { url: string; body: unknown }[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url).pathname
      if (request.method === 'POST') {
        posts.push({ url, body: await request.json().catch(() => ({})) })
        return json(tenant, 201)
      }
      if (url === '/pgs/pg-1/rooms') return json(ROOMS)
      if (url === '/tenants/t1') return json(tenant)
      return json([])
    }),
  )
}

describe('TenantFormDrawer', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('offers only vacant beds, and fills in the chosen bed\'s rent', async () => {
    stubServer()
    const user = userEvent.setup()
    renderWithProviders(
      <TenantFormDrawer pgId="pg-1" onClose={() => {}} onSaved={() => {}} />,
    )

    // Occupied (Bed A) and maintenance (Bed C) beds are not offered.
    expect(await screen.findByRole('option', { name: /Bed B/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Bed A/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Bed C/ })).not.toBeInTheDocument()

    await user.selectOptions(screen.getByRole('combobox'), 'bed-b')
    expect(screen.getByLabelText(/monthly rent/i)).toHaveValue('8500')
  })

  it('keeps a rent the owner typed instead of overwriting it with the bed\'s', async () => {
    stubServer()
    const user = userEvent.setup()
    renderWithProviders(<TenantFormDrawer pgId="pg-1" onClose={() => {}} onSaved={() => {}} />)

    await screen.findByRole('option', { name: /Bed B/ })
    await user.type(screen.getByLabelText(/monthly rent/i), '7000')
    await user.selectOptions(screen.getByRole('combobox'), 'bed-b')

    expect(screen.getByLabelText(/monthly rent/i)).toHaveValue('7000')
  })

  it('refuses a bad phone number before calling the server', async () => {
    const posts: { url: string; body: unknown }[] = []
    stubServer(TENANT, posts)
    const user = userEvent.setup()
    renderWithProviders(<TenantFormDrawer pgId="pg-1" onClose={() => {}} onSaved={() => {}} />)

    await user.type(screen.getByLabelText(/full name/i), 'Ravi')
    await user.type(screen.getByLabelText(/phone number/i), '123')
    await user.type(screen.getByLabelText(/monthly rent/i), '5000')
    await user.click(screen.getByRole('button', { name: /^add tenant$/i }))

    expect(await screen.findByText(/10-digit phone/i)).toBeInTheDocument()
    expect(posts).toEqual([])
  })

  it('sends the bed and rent when adding a tenant', async () => {
    const posts: { url: string; body: unknown }[] = []
    stubServer(TENANT, posts)
    const onSaved = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<TenantFormDrawer pgId="pg-1" onClose={() => {}} onSaved={onSaved} />)

    await screen.findByRole('option', { name: /Bed B/ })
    await user.type(screen.getByLabelText(/full name/i), 'Ravi Kumar')
    await user.type(screen.getByLabelText(/phone number/i), '9000000001')
    await user.selectOptions(screen.getByRole('combobox'), 'bed-b')
    await user.click(screen.getByRole('button', { name: /^add tenant$/i }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posts[0].url).toBe('/pgs/pg-1/tenants')
    expect(posts[0].body).toMatchObject({ bed_id: 'bed-b', monthly_rent: '8500', full_name: 'Ravi Kumar' })
  })
})

describe('TenantDetailPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  const renderDetail = () =>
    renderWithProviders(
      <Routes>
        <Route path="/tenants/:tenantId" element={<TenantDetailPage />} />
      </Routes>,
      { route: '/tenants/t1' },
    )

  it('will not mark a tenant as moved in until they have a bed', async () => {
    stubServer({ ...TENANT, bed: null })
    renderDetail()

    expect(await screen.findByRole('button', { name: /mark as moved in/i })).toBeDisabled()
    expect(screen.getByText(/assign a bed first/i)).toBeInTheDocument()
  })

  it('lets a tenant with a bed move in, and shows where they sleep', async () => {
    stubServer({
      ...TENANT,
      bed: {
        bed_id: 'bed-a',
        bed_label: 'Bed A',
        room_id: 'r1',
        room_number: '101',
        floor_label: 'Floor 1',
        building_name: 'Main',
      },
    })
    renderDetail()

    expect(await screen.findByRole('button', { name: /mark as moved in/i })).toBeEnabled()
    expect(screen.getByText(/Room 101 · Bed A/)).toBeInTheDocument()
  })

  it('only offers "Remove from bed" and delete to someone who has not moved in', async () => {
    const bed = { bed_id: 'bed-a', bed_label: 'Bed A', room_id: 'r1', room_number: '101', floor_label: 'Floor 1', building_name: 'Main' }
    stubServer({ ...TENANT, status: 'active', bed })
    renderDetail()

    await screen.findByText('Ravi Kumar')
    expect(screen.queryByRole('button', { name: /remove from bed/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument()
  })

  it('shows the temporary password once, after creating a login', async () => {
    const posts: { url: string; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        const url = new URL(request.url).pathname
        if (request.method === 'POST' && url === '/tenants/t1/login') {
          posts.push({ url, body: {} })
          return json({ email: 'ravi@example.com', temporary_password: 'Abc123xyz789', created: true })
        }
        if (url === '/tenants/t1') return json(TENANT)
        if (url === '/pgs/pg-1/rooms') return json(ROOMS)
        return json([])
      }),
    )
    const user = userEvent.setup()
    renderDetail()

    await user.click(await screen.findByRole('button', { name: /create login/i }))

    expect(await screen.findByText('Abc123xyz789')).toBeInTheDocument()
    expect(screen.getByText(/shown once/i)).toBeInTheDocument()
  })
})
