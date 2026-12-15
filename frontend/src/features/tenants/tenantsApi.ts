import { apiSlice } from '@/services/api/apiSlice'
import type {
  DocumentType,
  Tenant,
  TenantDocument,
  TenantLogin,
  TenantStatus,
  VerificationStatus,
} from '@/types/api'

export interface TenantBody {
  full_name: string
  phone: string
  email?: string | null
  date_of_birth?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  monthly_rent?: string | null
  security_deposit?: string
}

// A bed assignment changes what the Rooms, Beds and Properties screens show,
// so every bed-touching mutation also refreshes those caches.
const BED_TAGS = ['PG', 'PGRooms'] as const

export const tenantsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    listTenants: builder.query<Tenant[], { pgId: string; status?: TenantStatus; q?: string }>({
      query: ({ pgId, status, q }) => ({
        url: `/pgs/${pgId}/tenants`,
        params: { ...(status ? { status_filter: status } : {}), ...(q ? { q } : {}) },
      }),
      providesTags: ['Tenant'],
    }),

    getTenant: builder.query<Tenant, string>({
      query: (id) => `/tenants/${id}`,
      providesTags: ['Tenant'],
    }),

    createTenant: builder.mutation<Tenant, { pgId: string; bed_id?: string | null } & TenantBody>({
      query: ({ pgId, ...body }) => ({ url: `/pgs/${pgId}/tenants`, method: 'POST', body }),
      invalidatesTags: ['Tenant', ...BED_TAGS],
    }),

    updateTenant: builder.mutation<
      Tenant,
      { id: string } & Partial<TenantBody> & { move_in_date?: string | null }
    >({
      query: ({ id, ...body }) => ({ url: `/tenants/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Tenant'],
    }),

    deleteTenant: builder.mutation<void, string>({
      query: (id) => ({ url: `/tenants/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Tenant', ...BED_TAGS],
    }),

    assignBed: builder.mutation<Tenant, { id: string; bed_id: string }>({
      query: ({ id, bed_id }) => ({ url: `/tenants/${id}/bed`, method: 'POST', body: { bed_id } }),
      invalidatesTags: ['Tenant', ...BED_TAGS],
    }),

    removeFromBed: builder.mutation<Tenant, string>({
      query: (id) => ({ url: `/tenants/${id}/bed`, method: 'DELETE' }),
      invalidatesTags: ['Tenant', ...BED_TAGS],
    }),

    changeTenantStatus: builder.mutation<Tenant, { id: string; status: TenantStatus }>({
      query: ({ id, status }) => ({ url: `/tenants/${id}/status`, method: 'POST', body: { status } }),
      invalidatesTags: ['Tenant'],
    }),

    /** The signed-in tenant's own record. */
    getMyTenant: builder.query<Tenant, void>({
      query: () => '/tenants/me',
      providesTags: ['Tenant'],
    }),

    listDocuments: builder.query<TenantDocument[], string>({
      query: (tenantId) => `/tenants/${tenantId}/documents`,
      providesTags: ['TenantDoc'],
    }),

    uploadDocument: builder.mutation<
      TenantDocument,
      { tenantId: string; document_type: DocumentType; file: File }
    >({
      query: ({ tenantId, document_type, file }) => {
        const body = new FormData()
        body.append('document_type', document_type)
        body.append('file', file)
        return { url: `/tenants/${tenantId}/documents`, method: 'POST', body }
      },
      invalidatesTags: ['TenantDoc'],
    }),

    verifyDocument: builder.mutation<
      TenantDocument,
      { tenantId: string; docId: string; verification_status: VerificationStatus }
    >({
      query: ({ tenantId, docId, verification_status }) => ({
        url: `/tenants/${tenantId}/documents/${docId}`,
        method: 'PATCH',
        body: { verification_status },
      }),
      invalidatesTags: ['TenantDoc'],
    }),

    deleteDocument: builder.mutation<void, { tenantId: string; docId: string }>({
      query: ({ tenantId, docId }) => ({
        url: `/tenants/${tenantId}/documents/${docId}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['TenantDoc'],
    }),

    /**
     * The file itself, as a temporary browser URL. It goes through the same
     * authenticated client as everything else (so an expired session refreshes
     * itself); a plain <a href> could not send the login token.
     */
    downloadDocument: builder.query<string, { tenantId: string; docId: string }>({
      query: ({ tenantId, docId }) => ({
        url: `/tenants/${tenantId}/documents/${docId}/file`,
        responseHandler: (response) => response.blob(),
      }),
      transformResponse: (blob: Blob) => URL.createObjectURL(blob),
      keepUnusedDataFor: 0,
    }),

    createOrResetLogin: builder.mutation<TenantLogin, string>({
      query: (id) => ({ url: `/tenants/${id}/login`, method: 'POST' }),
      invalidatesTags: ['Tenant'],
    }),
  }),
})

export const {
  useListTenantsQuery,
  useGetTenantQuery,
  useCreateTenantMutation,
  useUpdateTenantMutation,
  useDeleteTenantMutation,
  useAssignBedMutation,
  useRemoveFromBedMutation,
  useChangeTenantStatusMutation,
  useCreateOrResetLoginMutation,
  useGetMyTenantQuery,
  useListDocumentsQuery,
  useUploadDocumentMutation,
  useVerifyDocumentMutation,
  useDeleteDocumentMutation,
  useLazyDownloadDocumentQuery,
} = tenantsApi
