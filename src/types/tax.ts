import type { Timestamp } from 'firebase/firestore';

export type VerifyStatus = 'pending' | 'verified' | 'issue' | 'handed_over';
export type HandoverStatus = 'draft' | 'submitted' | 'acknowledged' | 'returned';
export type BillingStatus = 'awaiting' | 'matched' | 'over' | 'under' | 'partial';
export type PaymentStatus = 'pending' | 'paid' | 'partial' | 'cancelled';
export type PaymentMethod = 'transfer' | 'cheque' | 'cash' | 'other';

export const DEFAULT_COMPANY_ID = 'default';

export interface Company {
  id: string;
  ownerId: string;
  name: string;
  taxId: string;
  branchCode: string;
  vatRate: number;
  purchasingLead: string;
  accountingLead: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface CompanySettings {
  ownerId: string;
  companyName: string;
  taxId: string;
  branchCode: string;
  activePeriod: string; // YYYY-MM (Thai BE e.g. "2568-12")
  vatRate: number;
  purchasingLead: string;
  accountingLead: string;
  updatedAt?: Timestamp | Date | null;
}

export interface TaxInvoice {
  id: string;
  ownerId: string;
  companyId?: string;
  period: string;
  seqNo: number;
  invoiceDate: string;
  weekNo: number;
  invoiceNo: string;
  vendorName: string;
  vendorTaxId: string;
  branch: string;
  baseAmount: number;
  vatAmount: number;
  totalAmount: number;
  poGrnRef: string;
  hasPhysicalDoc: boolean;
  hasGrnDoc: boolean;
  verifyStatus: VerifyStatus;
  auditFlags: string[];
  handoverBatchId: string;
  billingNoteDate: string;
  remarks: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface HandoverBatch {
  id: string;
  ownerId: string;
  companyId?: string;
  batchNo: string;
  period: string;
  weekNo: number;
  handoverDate: string;
  senderName: string;
  receiverName: string;
  invoiceCount: number;
  totalBaseAmount: number;
  totalVatAmount: number;
  totalAmount: number;
  status: HandoverStatus;
  hasTaxInvoice: boolean;
  hasGrn: boolean;
  hasPo: boolean;
  hasBillingSlip: boolean;
  notes: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface BillingTracker {
  id: string;
  ownerId: string;
  companyId?: string;
  period: string;
  vendorName: string;
  vendorTaxId: string;
  creditTermDays: number;
  expectedBillingDate: string;
  forecastAmount: number;
  actualBillingDate: string;
  billingSlipNo: string;
  actualAmount: number;
  status: BillingStatus;
  invoiceRefNote: string;
  remarks: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface SupplierPayment {
  id: string;
  ownerId: string;
  companyId?: string;
  period: string;
  vendorName: string;
  vendorTaxId: string;
  invoiceRef: string;
  dueDate: string;
  paymentDate: string;
  grossAmount: number;
  whtAmount: number;
  netAmount: number;
  paymentMethod: PaymentMethod;
  paymentRef: string;
  status: PaymentStatus;
  remarks: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export const FIELD_LIMITS = {
  companyName: 200,
  taxId: 20,
  branchCode: 30,
  leadName: 120,
  invoiceDate: 20,
  invoiceNo: 80,
  vendorName: 200,
  branch: 40,
  poGrnRef: 200,
  remarks: 300,
  auditFlagsMax: 10,
  auditFlagLen: 120,
  batchNo: 60,
  notes: 500,
  billingSlipNo: 80,
  invoiceRefNote: 200,
  paymentRef: 120,
} as const;

export function clipStr(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

export function cleanTaxId(value: unknown): string {
  return String(value ?? '')
    .replace(/[^\d-]/g, '')
    .slice(0, FIELD_LIMITS.taxId);
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function clampWeek(week: number): number {
  const n = Math.round(Number(week) || 1);
  if (n < 1) return 1;
  if (n > 5) return 5;
  return n;
}

export const VERIFY_STATUS_META: Record<
  VerifyStatus,
  { label: string; textClass: string; bgClass: string }
> = {
  pending: {
    label: 'รอเอกสาร / รอตรวจ',
    textClass: 'text-amber-700',
    bgClass: 'bg-amber-50',
  },
  verified: {
    label: 'ตรวจสอบแล้ว ปกติ',
    textClass: 'text-emerald-700',
    bgClass: 'bg-emerald-50',
  },
  issue: {
    label: 'ต้องแก้ไข / พบข้อผิดปกติ',
    textClass: 'text-red-700',
    bgClass: 'bg-red-50',
  },
  handed_over: {
    label: 'ส่งมอบบัญชีแล้ว',
    textClass: 'text-blue-700',
    bgClass: 'bg-blue-50',
  },
};

export const HANDOVER_STATUS_META: Record<
  HandoverStatus,
  { label: string; textClass: string }
> = {
  draft: { label: 'ฉบับร่าง', textClass: 'text-slate-600' },
  submitted: { label: 'ส่งมอบบัญชีแล้ว', textClass: 'text-blue-700' },
  acknowledged: { label: 'บัญชีรับทราบแล้ว', textClass: 'text-emerald-700' },
  returned: { label: 'ตีกลับแก้ไข', textClass: 'text-red-700' },
};

export const BILLING_STATUS_META: Record<
  BillingStatus,
  { label: string; textClass: string }
> = {
  awaiting: { label: 'รอวางบิล', textClass: 'text-slate-600' },
  matched: { label: 'ยอดตรงกัน', textClass: 'text-emerald-700' },
  over: { label: 'วางบิลเกินคาดการณ์', textClass: 'text-red-700' },
  under: { label: 'วางบิลขาดคาดการณ์', textClass: 'text-amber-700' },
  partial: { label: 'วางบิลบางส่วน', textClass: 'text-blue-700' },
};

export const PAYMENT_STATUS_META: Record<
  PaymentStatus,
  { label: string; textClass: string }
> = {
  pending: { label: 'รอจ่าย', textClass: 'text-amber-700' },
  paid: { label: 'จ่ายแล้ว', textClass: 'text-emerald-700' },
  partial: { label: 'จ่ายบางส่วน', textClass: 'text-blue-700' },
  cancelled: { label: 'ยกเลิก', textClass: 'text-slate-400' },
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  transfer: 'โอนเงิน',
  cheque: 'เช็ค',
  cash: 'เงินสด',
  other: 'อื่น ๆ',
};
