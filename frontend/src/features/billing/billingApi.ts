import { apiSlice } from '@/services/api/apiSlice'
import type {
  BulkResult,
  Deposit,
  Dues,
  Invoice,
  InvoiceItemType,
  InvoiceRow,
  InvoiceStatus,
  PaymentMethod,
} from '@/types/api'

export interface ItemBody {
  item_type: InvoiceItemType
  label?: string | null
  amount: string
}

export interface PaymentBody {
  amount: string
  method: PaymentMethod
  paid_on: string
  note?: string | null
}

// Money changes ripple: a payment alters the invoice, the PG-wide dues and the
// tenant's own page, so every mutation invalidates the same 'Invoice' tag.
export const billingApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    listInvoices: builder.query<
      InvoiceRow[],
      { pgId: string; month?: string; status?: InvoiceStatus; tenantId?: string }
    >({
      query: ({ pgId, month, status, tenantId }) => ({
        url: `/pgs/${pgId}/invoices`,
        params: {
          ...(month ? { month } : {}),
          ...(status ? { status } : {}),
          ...(tenantId ? { tenant_id: tenantId } : {}),
        },
      }),
      providesTags: ['Invoice'],
    }),

    getDues: builder.query<Dues, { pgId: string; month: string }>({
      query: ({ pgId, month }) => ({ url: `/pgs/${pgId}/dues`, params: { month } }),
      providesTags: ['Invoice'],
    }),

    getInvoice: builder.query<Invoice, string>({
      query: (id) => `/invoices/${id}`,
      providesTags: ['Invoice'],
    }),

    createInvoice: builder.mutation<
      Invoice,
      { tenantId: string; invoice_month: string; due_date?: string | null; note?: string | null; items: ItemBody[] }
    >({
      query: ({ tenantId, ...body }) => ({
        url: `/tenants/${tenantId}/invoices`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Invoice'],
    }),

    bulkCreateInvoices: builder.mutation<
      BulkResult,
      { pgId: string; invoice_month: string; due_date?: string | null }
    >({
      query: ({ pgId, ...body }) => ({ url: `/pgs/${pgId}/invoices/bulk`, method: 'POST', body }),
      invalidatesTags: ['Invoice'],
    }),

    updateInvoice: builder.mutation<
      Invoice,
      { id: string; due_date?: string | null; note?: string | null; items?: ItemBody[] }
    >({
      query: ({ id, ...body }) => ({ url: `/invoices/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Invoice'],
    }),

    voidInvoice: builder.mutation<Invoice, { id: string; reason?: string }>({
      query: ({ id, reason }) => ({ url: `/invoices/${id}/void`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Invoice'],
    }),

    recordPayment: builder.mutation<Invoice, { invoiceId: string } & PaymentBody>({
      query: ({ invoiceId, ...body }) => ({
        url: `/invoices/${invoiceId}/payments`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Invoice'],
    }),

    reversePayment: builder.mutation<Invoice, { paymentId: string; reason: string }>({
      query: ({ paymentId, reason }) => ({
        url: `/payments/${paymentId}/reverse`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['Invoice'],
    }),

    getDeposit: builder.query<Deposit, string>({
      query: (tenantId) => `/tenants/${tenantId}/deposit`,
      providesTags: ['Deposit'],
    }),

    collectDeposit: builder.mutation<
      Deposit,
      { tenantId: string; amount: string; method: PaymentMethod; collected_on: string; note?: string | null }
    >({
      query: ({ tenantId, ...body }) => ({
        url: `/tenants/${tenantId}/deposits`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Deposit'],
    }),

    reverseDeposit: builder.mutation<Deposit, { depositId: string; reason: string }>({
      query: ({ depositId, reason }) => ({
        url: `/deposits/${depositId}/reverse`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['Deposit'],
    }),

    // --- the signed-in tenant's own
    myInvoices: builder.query<Invoice[], void>({
      query: () => '/tenants/me/invoices',
      providesTags: ['Invoice'],
    }),
    myDeposit: builder.query<Deposit, void>({
      query: () => '/tenants/me/deposit',
      providesTags: ['Deposit'],
    }),
  }),
})

export const {
  useListInvoicesQuery,
  useGetDuesQuery,
  useGetInvoiceQuery,
  useCreateInvoiceMutation,
  useBulkCreateInvoicesMutation,
  useUpdateInvoiceMutation,
  useVoidInvoiceMutation,
  useRecordPaymentMutation,
  useReversePaymentMutation,
  useGetDepositQuery,
  useCollectDepositMutation,
  useReverseDepositMutation,
  useMyInvoicesQuery,
  useMyDepositQuery,
} = billingApi
