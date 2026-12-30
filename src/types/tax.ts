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
  hasBillingSlipReceived?: boolean;
  billingSlipHandedOver?: boolean;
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
  hasBillingSlipReceived?: boolean;
  billingSlipScanReceived?: boolean;
  billingSlipHandedOver?: boolean;
  billingSlipHandoverDate?: string;
  billingSlipReceiver?: string;
  billingMode?: 'all' | 'selected';
  selectedInvoiceIds?: string[];
  carryOverInvoiceCount?: number;
  carryOverAmount?: number;
  hasVat?: boolean;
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

export type DocIssueType =
  | 'grn_no_original'
  | 'grn_incomplete_docs'
  | 'grn_system_not_updated'
  | 'grn_wrong_data'
  | 'no_grn_has_docs'
  | 'wrong_tax_invoice_info'
  | 'vat_or_amount_mismatch'
  | 'duplicate_invoice'
  | 'missing_credit_note'
  | 'late_or_crossed_period'
  | 'missing_signature_stamp'
  | 'other';

export type DocIssuePriority = 'high' | 'medium' | 'low';
export type DocIssueStatus =
  | 'open'
  | 'following_up'
  | 'waiting_sender'
  | 'resolved'
  | 'cancelled';

export interface DocIssue {
  id: string;
  ownerId: string;
  companyId?: string;
  period: string;
  issueType: DocIssueType;
  invoiceNo: string;
  poGrnRef: string;
  vendorName: string;
  docSender: string;
  missingDocs: string[];
  amount: number;
  priority: DocIssuePriority;
  status: DocIssueStatus;
  reportedDate: string;
  followUpDate: string;
  resolvedDate: string;
  lastContactNote: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export const DOC_ISSUE_TYPE_LIST: {
  key: DocIssueType;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    key: 'grn_no_original',
    label: 'มีทำรับ แต่ยังไม่ส่งเอกสารตัวจริง',
    shortLabel: 'ขาดเอกสารตัวจริง',
    description: 'คลัง/หน้างานทำรับสินค้าในระบบแล้ว แต่จัดซื้อยังไม่ได้รับใบกำกับภาษีตัวจริง',
  },
  {
    key: 'grn_incomplete_docs',
    label: 'มีทำรับ แต่เอกสารไม่ครบ (Inv ตัวจริง / สำเนา / ใบเสร็จ / ใบวางบิล / PO)',
    shortLabel: 'เอกสารไม่ครบ',
    description: 'ได้รับชุดเอกสารบางส่วน แต่ยังขาดเอกสารประกอบสำหรับการตรวจและส่งบัญชี',
  },
  {
    key: 'grn_system_not_updated',
    label: 'มีทำรับ แต่ระบบไม่อัปเดต',
    shortLabel: 'ระบบไม่อัปเดต',
    description: 'ทำรับสินค้าจริงแล้วแต่ยอดหรือสถานะ GRN ในระบบยังไม่อัปเดต',
  },
  {
    key: 'grn_wrong_data',
    label: 'ทำรับ แต่ข้อมูลผิด',
    shortLabel: 'ทำรับข้อมูลผิด',
    description: 'จำนวนสินค้า ราคา หน่วยนับ หรือวันที่ทำรับในระบบไม่ตรงกับเอกสารจริง',
  },
  {
    key: 'no_grn_has_docs',
    label: 'ไม่มีทำรับ แต่มีเอกสาร',
    shortLabel: 'ไม่มี GRN มีเอกสาร',
    description: 'จัดซื้อได้รับใบกำกับ/บิลจากผู้ขายแล้ว แต่ยังไม่พบการทำรับสินค้าในระบบ',
  },
  {
    key: 'wrong_tax_invoice_info',
    label: 'ข้อมูลใบกำกับภาษีไม่ถูกต้อง (ชื่อ / ที่อยู่ / เลขผู้เสียภาษี / สาขา)',
    shortLabel: 'ข้อมูลใบกำกับผิด',
    description: 'รายละเอียดผู้ซื้อ/ผู้ขายบนใบกำกับภาษีผิด ต้องขอให้ซัพพลายเออร์ออกใบแทนหรือแก้ไข',
  },
  {
    key: 'vat_or_amount_mismatch',
    label: 'ยอดเงินหรือ VAT 7% ไม่ตรงกับ PO / ใบกำกับ',
    shortLabel: 'ยอด/VAT ไม่ตรง',
    description: 'มูลค่าสินค้า ภาษีมูลค่าเพิ่ม หรือยอดรวมสุทธิคลาดเคลื่อนจากใบสั่งซื้อหรือใบรับ',
  },
  {
    key: 'duplicate_invoice',
    label: 'ใบกำกับภาษีซ้ำ / ออกซ้ำงวด',
    shortLabel: 'ใบกำกับซ้ำ',
    description: 'พบเลขที่ใบกำกับภาษีซ้ำซ้อน หรือซัพพลายเออร์ส่งเอกสารซ้ำกับงวดก่อนหน้า',
  },
  {
    key: 'missing_credit_note',
    label: 'ยังไม่ได้รับใบลดหนี้/เพิ่มหนี้ (CN/DN)',
    shortLabel: 'ขาด CN/DN',
    description: 'มีการคืนสินค้า ชำรุด หรือปรับราคาแล้ว แต่ยังไม่ได้รับเอกสาร CN/DN จากผู้ขาย',
  },
  {
    key: 'late_or_crossed_period',
    label: 'เอกสารส่งล่าช้า / ข้ามงวดภาษี',
    shortLabel: 'ส่งช้า/ข้ามงวด',
    description: 'ผู้ส่งเอกสารนำส่งเกินกำหนดตัดรอบบัญชีหรือระบุวันที่ข้ามเดือนภาษี',
  },
  {
    key: 'missing_signature_stamp',
    label: 'เอกสารไม่มีลายเซ็น / ตราประทับ / ชำรุดอ่านไม่ได้',
    shortLabel: 'เอกสารไม่สมบูรณ์',
    description: 'ไม่มีลายเซ็นผู้รับของ/ผู้มีอำนาจ ไม่มีตราประทับ หรือตัวเลขลบเลือนไม่ชัดเจน',
  },
  {
    key: 'other',
    label: 'ปัญหาอื่น ๆ',
    shortLabel: 'อื่น ๆ',
    description: 'กรณีอื่นที่ต้องติดตามประสานงานกับผู้ส่งเอกสารเพิ่มเติม',
  },
];

export const DOC_ISSUE_TYPE_META: Record<
  DocIssueType,
  { label: string; shortLabel: string; description: string }
> = DOC_ISSUE_TYPE_LIST.reduce(
  (acc, item) => {
    acc[item.key] = {
      label: item.label,
      shortLabel: item.shortLabel,
      description: item.description,
    };
    return acc;
  },
  {} as Record<DocIssueType, { label: string; shortLabel: string; description: string }>
);

export const MISSING_DOC_OPTIONS = [
  'Inv ตัวจริง',
  'สำเนา Inv',
  'ใบเสร็จรับเงิน',
  'ใบวางบิล',
  'ใบสั่งซื้อ (PO)',
  'ใบรับสินค้า (GRN)',
  'ใบลดหนี้/เพิ่มหนี้ (CN/DN)',
] as const;

export const DOC_ISSUE_PRIORITY_META: Record<
  DocIssuePriority,
  { label: string; textClass: string }
> = {
  high: { label: 'เร่งด่วน', textClass: 'text-red-700' },
  medium: { label: 'ปกติ', textClass: 'text-amber-700' },
  low: { label: 'ต่ำ', textClass: 'text-slate-600' },
};

export const DOC_ISSUE_STATUS_META: Record<
  DocIssueStatus,
  { label: string; textClass: string }
> = {
  open: { label: 'เปิดเรื่อง', textClass: 'text-red-700' },
  following_up: { label: 'กำลังติดตามผล', textClass: 'text-amber-700' },
  waiting_sender: { label: 'รอผู้ส่งแก้ไข', textClass: 'text-blue-700' },
  resolved: { label: 'แก้ไขเสร็จแล้ว', textClass: 'text-emerald-700' },
  cancelled: { label: 'ยกเลิก', textClass: 'text-slate-400' },
};

