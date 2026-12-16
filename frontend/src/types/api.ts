/**
 * Shapes returned by the Phase 1 API.
 *
 * Phases 1-2 only: properties, staff and tenants. Bills, complaints and
 * move-outs arrive in Phases 3-6 and are deliberately absent rather than stubbed.
 */

export type UserRole = 'owner' | 'staff' | 'tenant'
export type BedStatus = 'occupied' | 'vacant' | 'maintenance'
export type RoomType = 'single' | 'double' | 'triple' | 'sharing'
/** Owner UI guide 3.1 — Girls / Boys / Co-living. */
export type PGType = 'girls' | 'boys' | 'co_living'

export interface TokenPair {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
}

export interface CurrentUser {
  id: string
  role: UserRole
  full_name: string
  email: string | null
  phone: string
  staff_title: string | null
  is_active: boolean
}

export interface PG {
  id: string
  name: string
  address: string
  /** Null on PGs created before these fields existed — the Details tab prompts. */
  pg_type: PGType | null
  city: string | null
  state: string | null
  pincode: string | null
  contact_phone: string | null
  contact_email: string | null
  pg_code: string | null
  description: string | null
  created_at: string
}

export interface PGSummary extends PG {
  total_beds: number
  occupied_beds: number
  vacant_beds: number
  maintenance_beds: number
}

export interface Bed {
  id: string
  room_id: string
  bed_label: string
  status: BedStatus
  monthly_rent: string | null
}

export interface Room {
  id: string
  floor_id: string
  room_number: string
  room_type: RoomType
  total_beds: number
  monthly_rent: string | null
  description: string | null
}

export interface RoomWithBeds extends Room {
  floor_label: string
  building_name: string
  beds: Bed[]
  occupied_beds: number
  vacant_beds: number
  maintenance_beds: number
}

export interface PGRooms {
  pg_id: string
  pg_name: string
  total_beds: number
  occupied_beds: number
  vacant_beds: number
  maintenance_beds: number
  rooms: RoomWithBeds[]
}

export interface Building {
  id: string
  pg_id: string
  name: string
  building_code: string | null
}

/** Buildings & Floors tab (guide 7): a building with its roll-up. */
export interface BuildingWithStructure extends Building {
  floor_count: number
  room_count: number
  bed_count: number
  occupied_beds: number
}

export interface Floor {
  id: string
  building_id: string
  floor_label: string
  floor_order: number
}

/** Floors Overview (guide 3.4): a floor with zero rooms reads "Not Configured". */
export interface FloorOverview extends Floor {
  room_count: number
  bed_count: number
  occupied_beds: number
  monthly_rent_total: string
}

export interface FloorWithBuilding extends Floor {
  /** Carried so a floor stays unambiguous once a PG has more than one building. */
  building_name: string
  room_count: number
}

export interface StaffMember {
  id: string
  full_name: string
  email: string | null
  phone: string
  /** Display label only ("Manager", "Housekeeping") — never a permission tier. */
  staff_title: string | null
  is_active: boolean
  assigned_pgs: PG[]
}

export interface StaffCreated extends StaffMember {
  /** Shown once, immediately after creation. Never retrievable again. */
  temporary_password: string
}

export type TenantStatus =
  | 'lead_booked'
  | 'move_in'
  | 'active'
  | 'notice_given'
  | 'move_out'
  | 'settled'
  | 'exited'

export interface BedLocation {
  bed_id: string
  bed_label: string
  room_id: string
  room_number: string
  floor_label: string
  building_name: string
}

export interface Tenant {
  id: string
  pg_id: string
  pg_name: string
  full_name: string
  phone: string
  email: string | null
  date_of_birth: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  monthly_rent: string
  security_deposit: string
  status: TenantStatus
  move_in_date: string | null
  has_login: boolean
  bed: BedLocation | null
  created_at: string
}

export interface TenantLogin {
  email: string
  /** Shown once. Stored only hashed, never retrievable again. */
  temporary_password: string
  created: boolean
}

export type DocumentType = 'aadhaar' | 'pan' | 'student_id' | 'other'
export type VerificationStatus = 'pending' | 'verified' | 'rejected'

export interface TenantDocument {
  id: string
  tenant_id: string
  document_type: DocumentType
  filename: string
  content_type: string
  size_bytes: number
  verification_status: VerificationStatus
  uploaded_at: string
  verified_at: string | null
}

// ------------------------------------------------------------------ Phase 3
// Money arrives as strings ("8650.00"), exactly as the API computed it. The UI
// shows them; it never re-derives a balance or a status.

export type InvoiceItemType = 'rent' | 'electricity' | 'mess' | 'other'
export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'overdue' | 'void'
export type PaymentMethod = 'upi' | 'bank_transfer' | 'cash' | 'cheque'

export interface InvoiceItem {
  id: string
  item_type: InvoiceItemType
  label: string | null
  amount: string
}

export interface Payment {
  id: string
  amount: string
  method: PaymentMethod
  paid_on: string
  note: string | null
  created_at: string
  reversed: boolean
  reversed_at: string | null
  reverse_reason: string | null
}

export interface InvoiceRow {
  id: string
  tenant_id: string
  tenant_name: string
  pg_id: string
  invoice_month: string
  due_date: string
  status: InvoiceStatus
  total: string
  paid: string
  balance: string
}

export interface Invoice extends InvoiceRow {
  note: string | null
  created_at: string
  void_reason: string | null
  items: InvoiceItem[]
  payments: Payment[]
}

export interface TenantDues {
  tenant_id: string
  tenant_name: string
  phone: string
  outstanding: string
  overdue: string
  open_invoices: number
  oldest_due_date: string
}

export interface Dues {
  month_summary: {
    month: string
    invoice_count: number
    billed: string
    collected: string
    outstanding: string
  }
  outstanding_total: string
  overdue_total: string
  tenants: TenantDues[]
}

export interface BulkResult {
  created: number
  skipped_existing: number
  skipped_not_billable: number
}

export interface DepositEntry {
  id: string
  amount: string
  method: PaymentMethod
  collected_on: string
  note: string | null
  reversed: boolean
  reversed_at: string | null
  reverse_reason: string | null
}

export interface Deposit {
  required: string
  collected: string
  pending: string
  entries: DepositEntry[]
}
