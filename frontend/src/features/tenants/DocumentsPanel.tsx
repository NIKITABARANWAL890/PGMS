import { useRef, useState } from 'react'

import { Badge, Button, Card, CardTitle, ErrorNote, Select } from '@/components/ui'
import type { DocumentType, TenantDocument, VerificationStatus } from '@/types/api'
import { apiErrorMessage } from '@/utils/format'

import {
  useDeleteDocumentMutation,
  useLazyDownloadDocumentQuery,
  useListDocumentsQuery,
  useUploadDocumentMutation,
  useVerifyDocumentMutation,
} from './tenantsApi'

const TYPE_LABEL: Record<DocumentType, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  student_id: 'Student ID',
  other: 'Other',
}

const STATUS: Record<VerificationStatus, { label: string; tone: 'amber' | 'green' | 'red' }> = {
  pending: { label: 'Pending', tone: 'amber' },
  verified: { label: 'Verified', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
}

const MAX_BYTES = 2 * 1024 * 1024
const ACCEPTED = ['image/jpeg', 'image/png', 'application/pdf']

const size = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/**
 * KYC documents for one tenant. The same panel serves everyone; what each
 * person can do is passed in, and the server enforces it again regardless.
 *
 *   owner  -> upload, verify / reject, delete
 *   tenant -> upload, delete their own until it is verified
 *   staff  -> view only
 */
export function DocumentsPanel({
  tenantId,
  canUpload,
  canVerify,
  canDelete,
}: {
  tenantId: string
  canUpload: boolean
  canVerify: boolean
  canDelete: boolean
}) {
  const { data: documents = [], isLoading } = useListDocumentsQuery(tenantId)
  const [upload, uploading] = useUploadDocumentMutation()
  const [verify, verifying] = useVerifyDocumentMutation()
  const [remove, removing] = useDeleteDocumentMutation()
  const [download] = useLazyDownloadDocumentQuery()

  const fileInput = useRef<HTMLInputElement>(null)
  const [type, setType] = useState<DocumentType>('aadhaar')
  const [problem, setProblem] = useState<string | null>(null)
  const apiError = uploading.error ?? verifying.error ?? removing.error

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setProblem(null)
    if (!ACCEPTED.includes(file.type)) return setProblem('Upload a JPG, PNG or PDF file.')
    if (file.size > MAX_BYTES) return setProblem('The file is larger than 2 MB.')
    await upload({ tenantId, document_type: type, file }).unwrap().catch(() => undefined)
    if (fileInput.current) fileInput.current.value = ''
  }

  const view = async (doc: TenantDocument) => {
    const url = await download({ tenantId, docId: doc.id }).unwrap().catch(() => null)
    if (url) window.open(url, '_blank', 'noopener')
  }

  return (
    <Card className="lg:col-span-2">
      <CardTitle>Documents</CardTitle>

      {problem || apiError ? (
        <div className="mb-3">
          <ErrorNote>{problem ?? apiErrorMessage(apiError, 'Something went wrong')}</ErrorNote>
        </div>
      ) : null}

      {isLoading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : documents.length === 0 ? (
        <p className="mb-3 text-sm text-slate-500">No documents uploaded yet.</p>
      ) : (
        <ul className="mb-4 divide-y divide-slate-100">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                  {TYPE_LABEL[doc.document_type]}
                  <Badge tone={STATUS[doc.verification_status].tone}>
                    {STATUS[doc.verification_status].label}
                  </Badge>
                </p>
                <p className="truncate text-xs text-slate-500">
                  {doc.filename} · {size(doc.size_bytes)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium">
                <button type="button" className="text-brand-600 hover:underline" onClick={() => view(doc)}>
                  View
                </button>
                {canVerify && doc.verification_status !== 'verified' ? (
                  <button
                    type="button"
                    className="text-emerald-700 hover:underline"
                    disabled={verifying.isLoading}
                    onClick={() => verify({ tenantId, docId: doc.id, verification_status: 'verified' })}
                  >
                    Verify
                  </button>
                ) : null}
                {canVerify && doc.verification_status === 'pending' ? (
                  <button
                    type="button"
                    className="text-amber-700 hover:underline"
                    disabled={verifying.isLoading}
                    onClick={() => verify({ tenantId, docId: doc.id, verification_status: 'rejected' })}
                  >
                    Reject
                  </button>
                ) : null}
                {canDelete && (canVerify || doc.verification_status !== 'verified') ? (
                  <button
                    type="button"
                    className="text-red-600 hover:underline"
                    disabled={removing.isLoading}
                    onClick={() => remove({ tenantId, docId: doc.id })}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canUpload ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4">
          <div className="w-full sm:w-44">
            <Select
              aria-label="Document type"
              value={type}
              onChange={(e) => setType(e.target.value as DocumentType)}
            >
              {Object.entries(TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            className="hidden"
            aria-label="Choose a file"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button variant="secondary" disabled={uploading.isLoading} onClick={() => fileInput.current?.click()}>
            {uploading.isLoading ? 'Uploading…' : 'Upload a file'}
          </Button>
          <p className="w-full text-xs text-slate-500">JPG, PNG or PDF, up to 2 MB.</p>
        </div>
      ) : null}
    </Card>
  )
}
