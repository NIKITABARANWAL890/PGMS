import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderWithProviders } from '@/test/renderWithProviders'

import { DocumentsPanel } from './DocumentsPanel'

const doc = (id: string, status: 'pending' | 'verified' | 'rejected') => ({
  id,
  tenant_id: 't1',
  document_type: 'aadhaar',
  filename: `${id}.jpg`,
  content_type: 'image/jpeg',
  size_bytes: 2048,
  verification_status: status,
  uploaded_at: '2026-12-01T00:00:00Z',
  verified_at: null,
})

function stub(docs: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(docs), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  )
}

describe('DocumentsPanel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('gives staff a read-only view', async () => {
    stub([doc('a', 'pending')])
    renderWithProviders(<DocumentsPanel tenantId="t1" canUpload={false} canVerify={false} canDelete={false} />)

    expect(await screen.findByText('a.jpg', { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument()
    for (const name of [/upload a file/i, /^verify$/i, /^reject$/i, /^delete$/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('lets the owner verify or reject pending documents, and only verify a rejected one', async () => {
    stub([doc('p', 'pending'), doc('r', 'rejected'), doc('v', 'verified')])
    renderWithProviders(<DocumentsPanel tenantId="t1" canUpload canVerify canDelete />)

    await screen.findByText('p.jpg', { exact: false })
    expect(screen.getAllByRole('button', { name: /^verify$/i })).toHaveLength(2) // pending + rejected
    expect(screen.getAllByRole('button', { name: /^reject$/i })).toHaveLength(1) // pending only
    expect(screen.getAllByRole('button', { name: /^delete$/i })).toHaveLength(3)
  })

  it("stops a tenant deleting a document once it is verified", async () => {
    stub([doc('p', 'pending'), doc('v', 'verified')])
    renderWithProviders(<DocumentsPanel tenantId="t1" canUpload canVerify={false} canDelete />)

    await screen.findByText('p.jpg', { exact: false })
    expect(screen.getAllByRole('button', { name: /^delete$/i })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^verify$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /upload a file/i })).toBeInTheDocument()
  })
})
