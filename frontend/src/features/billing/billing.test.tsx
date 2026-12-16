import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderWithProviders } from '@/test/renderWithProviders'
import type { Invoice, Tenant } from '@/types/api'
import { formatRupees } from '@/utils/format'

import InvoiceDetailPage from './InvoiceDetailPage'
import { InvoiceFormDrawer } from './InvoiceFormDrawer'
import { RecordPaymentDrawer } from './MoneyDrawers'
import TenantBillsPage, { pickCurrentBill } from './TenantBillsPage'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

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
  status: 'active',
  move_in_date: null,
  has_login: true,
  bed: null,
  created_at: '2026-12-01T00:00:00Z',
}

const payment = (id: string, amount: string, reversed = false) => ({
  id,
  amount,
  method: 'upi' as const,
  paid_on: '2026-12-10',
  note: null,
  created_at: '2026-12-10T00:00:00Z',
  reversed,
  reversed_at: reversed ? '2026-12-11T00:00:00Z' : null,
  reverse_reason: null,
})

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv-1',
  tenant_id: 't1',
  tenant_name: 'Ravi Kumar',
  pg_id: 'pg-1',
  invoice_month: '2026-12-01',
  due_date: '2026-12-20',
  status: 'partial',
  total: '8650.00',
  paid: '5000.00',
  balance: '3650.00',
  note: null,
  created_at: '2026-12-01T00:00:00Z',
  void_reason: null,
  items: [
    { id: 'i1', item_type: 'rent', label: null, amount: '8000.00' },
    { id: 'i2', item_type: 'electricity', label: null, amount: '650.00' },
  ],
  payments: [payment('p1', '5000.00')],
  ...over,
})

function stub(routes: Record<string, unknown>, posts: { url: string; body: unknown }[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const url = new URL(request.url).pathname
      if (request.method !== 'GET') {
        posts.push({ url, body: await request.json().catch(() => ({})) })
        return json(invoice({ status: 'unpaid' }), 201)
      }
      return json(routes[url] ?? [])
    }),
  )
}

describe('formatRupees', () => {
  it('shows whole rupees plainly and paise only when there are some', () => {
    expect(formatRupees('8650.00')).toBe('₹ 8,650')
    expect(formatRupees('300.30')).toBe('₹ 300.3')
    expect(formatRupees('1250000')).toBe('₹ 12,50,000')
  })
})

describe('InvoiceFormDrawer', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('fills the rent from the chosen tenant and keeps a running total', async () => {
    stub({ '/pgs/pg-1/tenants': [TENANT] })
    const user = userEvent.setup()
    renderWithProviders(<InvoiceFormDrawer pgId="pg-1" onClose={() => {}} onSaved={() => {}} />)

    await screen.findByRole('option', { name: /Ravi Kumar/ })
    await user.selectOptions(screen.getAllByRole('combobox')[0], 't1')
    expect(await screen.findByLabelText(/rent amount/i)).toHaveValue('8000')

    await user.click(screen.getByRole('button', { name: /add a charge/i }))
    await user.type(screen.getByLabelText(/electricity amount/i), '650')
    expect(screen.getByText('₹ 8,650')).toBeInTheDocument()
  })

  it('will not save an "Other" charge without a description, or a total of zero', async () => {
    const posts: { url: string; body: unknown }[] = []
    stub({ '/pgs/pg-1/tenants': [TENANT] }, posts)
    const user = userEvent.setup()
    renderWithProviders(<InvoiceFormDrawer pgId="pg-1" presetTenantId="t1" onClose={() => {}} onSaved={() => {}} />)

    await waitFor(() => expect(screen.getByLabelText(/rent amount/i)).toHaveValue('8000'))
    await user.clear(screen.getByLabelText(/rent amount/i))
    await user.click(screen.getByRole('button', { name: /^create invoice$/i }))
    expect(await screen.findByText(/enter an amount for rent/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /add a charge/i }))
    await user.selectOptions(screen.getByLabelText(/charge type/i), 'other')
    await user.type(screen.getByLabelText(/other amount/i), '200')
    await user.type(screen.getByLabelText(/rent amount/i), '8000')
    await user.click(screen.getByRole('button', { name: /^create invoice$/i }))
    expect(await screen.findByText(/describe each "other" charge/i)).toBeInTheDocument()
    expect(posts).toEqual([])
  })

  it('sends the lines to the server and lets it do the arithmetic', async () => {
    const posts: { url: string; body: unknown }[] = []
    stub({ '/pgs/pg-1/tenants': [TENANT] }, posts)
    const onSaved = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<InvoiceFormDrawer pgId="pg-1" presetTenantId="t1" onClose={() => {}} onSaved={onSaved} />)

    await waitFor(() => expect(screen.getByLabelText(/rent amount/i)).toHaveValue('8000'))
    await user.click(screen.getByRole('button', { name: /add a charge/i }))
    await user.type(screen.getByLabelText(/electricity amount/i), '650')
    await user.click(screen.getByRole('button', { name: /^create invoice$/i }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posts[0].url).toBe('/tenants/t1/invoices')
    expect(posts[0].body).toMatchObject({
      items: [
        { item_type: 'rent', amount: '8000' },
        { item_type: 'electricity', amount: '650' },
      ],
    })
    // The client sends lines only. It does not send a total for the server to trust.
    expect(posts[0].body).not.toHaveProperty('total')
  })
})

describe('RecordPaymentDrawer', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('starts at the full balance and refuses more than is owed before calling the server', async () => {
    const posts: { url: string; body: unknown }[] = []
    stub({}, posts)
    const user = userEvent.setup()
    renderWithProviders(<RecordPaymentDrawer invoice={invoice()} onClose={() => {}} />)

    const amount = screen.getByLabelText(/amount received/i)
    expect(amount).toHaveValue('3650')

    await user.clear(amount)
    await user.type(amount, '3651')
    await user.click(screen.getByRole('button', { name: /^record payment$/i }))
    expect(await screen.findByText(/more than the balance/i)).toBeInTheDocument()
    expect(posts).toEqual([])

    await user.clear(amount)
    await user.type(amount, '1000')
    await user.click(screen.getByRole('button', { name: /^record payment$/i }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].url).toBe('/invoices/inv-1/payments')
    expect(posts[0].body).toMatchObject({ amount: '1000', method: 'upi' })
  })
})

describe('InvoiceDetailPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  const renderDetail = (inv: Invoice) => {
    stub({ '/invoices/inv-1': inv })
    return renderWithProviders(
      <Routes>
        <Route path="/properties/:pgId/bills/:invoiceId" element={<InvoiceDetailPage />} />
      </Routes>,
      { route: '/properties/pg-1/bills/inv-1' },
    )
  }

  it('shows the figures the server worked out, not its own', async () => {
    renderDetail(invoice())
    expect(await screen.findByText('₹ 3,650')).toBeInTheDocument() // balance
    expect(screen.getAllByText('₹ 5,000').length).toBeGreaterThan(0) // paid
    expect(screen.getByText('₹ 8,650')).toBeInTheDocument() // total
  })

  it('offers payment but not edit or void once money has been paid', async () => {
    renderDetail(invoice())
    expect(await screen.findByRole('button', { name: /record payment/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^void$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^reverse$/i })).toBeInTheDocument()
  })

  it('offers edit and void on an invoice with no payments', async () => {
    renderDetail(invoice({ status: 'unpaid', paid: '0.00', balance: '8650.00', payments: [] }))
    expect(await screen.findByRole('button', { name: /^edit$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^void$/i })).toBeInTheDocument()
  })

  it('offers nothing on a paid or voided invoice, and shows reversed payments struck through', async () => {
    const { unmount } = renderDetail(
      invoice({ status: 'paid', paid: '8650.00', balance: '0.00', payments: [payment('p1', '8650.00')] }),
    )
    await screen.findAllByText('Paid')
    expect(screen.queryByRole('button', { name: /record payment/i })).not.toBeInTheDocument()
    unmount()

    renderDetail(
      invoice({ status: 'void', paid: '0.00', balance: '8650.00', payments: [payment('p2', '500.00', true)] }),
    )
    await screen.findAllByText('Void')
    expect(screen.getByText('Reversed')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /record payment/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^reverse$/i })).not.toBeInTheDocument()
  })
})

describe('TenantBillsPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  const older = invoice({
    id: 'inv-old',
    invoice_month: '2026-11-01',
    due_date: '2026-11-05',
    status: 'overdue',
    total: '8000.00',
    paid: '0.00',
    balance: '8000.00',
    items: [{ id: 'a', item_type: 'rent', label: null, amount: '8000.00' }],
    payments: [],
  })
  const newer = invoice()

  it('puts the oldest unpaid bill first, because that is the one that is late', () => {
    expect(pickCurrentBill([newer, older])?.id).toBe('inv-old')
    expect(pickCurrentBill([invoice({ balance: '0.00', status: 'paid' })])?.status).toBe('paid')
    expect(pickCurrentBill([])).toBeUndefined()
  })

  it('shows the bill in the plan\'s format and the payment history', async () => {
    stub({ '/tenants/me/invoices': [newer, older], '/tenants/me/deposit': { required: '0', collected: '0', pending: '0', entries: [] } })
    renderWithProviders(<TenantBillsPage />)

    expect(await screen.findByText('Current bill')).toBeInTheDocument()
    // The oldest bill that still owes money is the current one.
    expect(screen.getByText('November 2026')).toBeInTheDocument()
    expect(screen.getAllByText('₹ 8,000').length).toBeGreaterThan(0)
    expect(screen.getByText(/payment history/i)).toBeInTheDocument()
    expect(screen.getByText(/UPI · 10 Dec 2026 · December 2026 bill/)).toBeInTheDocument()
  })

  it('says so plainly when there is no bill yet', async () => {
    stub({ '/tenants/me/invoices': [], '/tenants/me/deposit': { required: '0', collected: '0', pending: '0', entries: [] } })
    renderWithProviders(<TenantBillsPage />)
    expect(await screen.findByText(/no bills yet/i)).toBeInTheDocument()
  })
})
