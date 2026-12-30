import type { BillingStatus, TaxInvoice } from '../types/tax';
import { FIELD_LIMITS, roundMoney } from '../types/tax';

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

export function formatMoney(val: number): string {
  return (Number.isFinite(val) ? val : 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatPeriodLabel(period: string, short = false): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return period;
  const year = match[1];
  const monthIdx = parseInt(match[2], 10) - 1;
  const monthName = short
    ? THAI_MONTHS_SHORT[monthIdx] || match[2]
    : THAI_MONTHS[monthIdx] || match[2];
  return `${monthName} ${year}`;
}

export const MONTH_OPTIONS = THAI_MONTHS.map((label, idx) => ({
  value: String(idx + 1).padStart(2, '0'),
  label,
  shortLabel: THAI_MONTHS_SHORT[idx],
}));

const CUSTOM_YEARS_KEY = 'taxflow_custom_thai_years';

export function loadCustomYears(): number[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_YEARS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((y) => Math.round(Number(y)))
      .filter((y) => y >= 2400 && y <= 2700);
  } catch {
    return [];
  }
}

export function saveCustomYear(year: number): number[] {
  const normalized = year < 2400 ? year + 543 : year;
  const clamped = Math.round(normalized);
  if (clamped < 2400 || clamped > 2700) {
    return loadCustomYears();
  }
  const existing = new Set(loadCustomYears());
  existing.add(clamped);
  const next = Array.from(existing).sort((a, b) => b - a);
  try {
    window.localStorage.setItem(CUSTOM_YEARS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function getAvailableThaiYears(customYears: number[] = []): number[] {
  const set = new Set<number>([
    2575, 2574, 2573, 2572, 2571, 2570, 2569, 2568, 2567,
    ...customYears,
  ]);
  return Array.from(set).sort((a, b) => b - a);
}

export function splitPeriod(period: string): { year: string; month: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return { year: '2569', month: '12' };
  return { year: match[1], month: match[2] };
}

export function getRecentPeriods(customYears: number[] = []): string[] {
  const years = getAvailableThaiYears(customYears);
  const list: string[] = [];
  for (const y of years) {
    for (let m = 12; m >= 1; m--) {
      list.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }
  return list;
}

export function getPreviousPeriods(activePeriod: string, count = 12): string[] {
  const { year, month } = splitPeriod(activePeriod);
  let y = parseInt(year, 10);
  let m = parseInt(month, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m)) {
    y = 2569;
    m = 12;
  }
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    result.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return result;
}

export function getCurrentThaiDateStr(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear() + 543);
  return `${dd}/${mm}/${yyyy}`;
}

export function parseFlexibleDateToDisplay(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    let yyyy = d.getUTCFullYear();
    if (yyyy < 2400) yyyy += 543;
    return `${dd}/${mm}/${yyyy}`.slice(0, 20);
  }
  const s = String(raw).trim();
  // Match DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(s);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    let yyyy = parseInt(dmy[3], 10);
    if (yyyy < 100) yyyy += 2500;
    else if (yyyy < 2400) yyyy += 543;
    return `${dd}/${mm}/${yyyy}`.slice(0, 20);
  }
  // Match YYYY-MM-DD
  const ymd = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(s);
  if (ymd) {
    let yyyy = parseInt(ymd[1], 10);
    if (yyyy < 2400) yyyy += 543;
    const mm = ymd[2].padStart(2, '0');
    const dd = ymd[3].padStart(2, '0');
    return `${dd}/${mm}/${yyyy}`.slice(0, 20);
  }
  return s.slice(0, 20);
}

export function deriveWeekNo(dateStr: string): number {
  const m = /^(\d{1,2})[/-]/.exec(dateStr.trim());
  const day = m ? parseInt(m[1], 10) : 1;
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  if (day <= 28) return 4;
  return 5;
}

export function derivePeriodFromThaiDate(dateStr: string, fallback: string): string {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(dateStr.trim());
  if (!m) return fallback;
  const mm = m[2].padStart(2, '0');
  const yyyy = m[3];
  return /^\d{4}-\d{2}$/.test(`${yyyy}-${mm}`) ? `${yyyy}-${mm}` : fallback;
}

export function getSortableDateKey(dateStr: string): number {
  const s = (dateStr || '').trim();
  if (!s) return Number.MAX_SAFE_INTEGER;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(s);
  if (dmy) {
    const dd = parseInt(dmy[1], 10);
    const mm = parseInt(dmy[2], 10);
    let yyyy = parseInt(dmy[3], 10);
    if (yyyy < 100) yyyy += 2500;
    else if (yyyy < 2400) yyyy += 543;
    return yyyy * 10000 + mm * 100 + dd;
  }
  const ymd = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(s);
  if (ymd) {
    let yyyy = parseInt(ymd[1], 10);
    if (yyyy < 2400) yyyy += 543;
    const mm = parseInt(ymd[2], 10);
    const dd = parseInt(ymd[3], 10);
    return yyyy * 10000 + mm * 100 + dd;
  }
  return Number.MAX_SAFE_INTEGER;
}

export function compareInvoicesByDate(
  a: Pick<TaxInvoice, 'invoiceDate' | 'invoiceNo' | 'seqNo'>,
  b: Pick<TaxInvoice, 'invoiceDate' | 'invoiceNo' | 'seqNo'>
): number {
  const da = getSortableDateKey(a.invoiceDate);
  const db = getSortableDateKey(b.invoiceDate);
  if (da !== db) return da - db;
  const noCmp = (a.invoiceNo || '').localeCompare(b.invoiceNo || '', 'th', {
    numeric: true,
    sensitivity: 'base',
  });
  if (noCmp !== 0) return noCmp;
  return (a.seqNo || 0) - (b.seqNo || 0);
}

export interface AuditCandidate {
  invoiceNo: string;
  vendorTaxId: string;
  baseAmount: number;
  vatAmount: number;
  totalAmount: number;
  poGrnRef: string;
  remarks: string;
}

const ISSUE_KEYWORDS = ['แก้ไข', 'ยังไม่รับ', 'ยกเลิก', 'ผิด', 'รอแก้ไข', 'ไม่ถูกต้อง'];

export function computeAuditFlags(
  row: AuditCandidate,
  duplicateKeyCounts: Map<string, number>,
  vatRate = 7
): string[] {
  const flags: string[] = [];
  const expectedVat = roundMoney((row.baseAmount * vatRate) / 100);
  const vatDiff = Math.abs(roundMoney(row.vatAmount - expectedVat));
  if (vatDiff > 0.05 && Math.abs(row.baseAmount) > 0) {
    flags.push(`VAT คลาดเคลื่อน ${formatMoney(vatDiff)} บ.`);
  }

  const expectedTotal = roundMoney(row.baseAmount + row.vatAmount);
  const totalDiff = Math.abs(roundMoney(row.totalAmount - expectedTotal));
  if (totalDiff > 0.05) {
    flags.push(`ยอดรวมไม่ตรง ${formatMoney(totalDiff)} บ.`);
  }

  const digitsOnly = row.vendorTaxId.replace(/\D/g, '');
  if (digitsOnly.length !== 13) {
    flags.push('เลขผู้เสียภาษีไม่ครบ 13 หลัก');
  }

  const dupKey = `${digitsOnly}__${row.invoiceNo.trim().toLowerCase()}`;
  if (row.invoiceNo.trim() && (duplicateKeyCounts.get(dupKey) || 0) > 1) {
    flags.push('เลขที่ใบกำกับภาษีซ้ำ');
  }

  if (!row.poGrnRef.trim()) {
    flags.push('ไม่พบเลขที่ GRN/PO');
  }

  if (ISSUE_KEYWORDS.some((kw) => row.remarks.includes(kw))) {
    flags.push('มีหมายเหตุรอแก้ไข');
  }

  return flags
    .slice(0, FIELD_LIMITS.auditFlagsMax)
    .map((f) => f.slice(0, FIELD_LIMITS.auditFlagLen));
}

export function recomputeAllAuditFlags(
  invoices: TaxInvoice[],
  vatRate = 7
): Map<string, string[]> {
  const counts = new Map<string, number>();
  for (const inv of invoices) {
    const key = `${inv.vendorTaxId.replace(/\D/g, '')}__${inv.invoiceNo.trim().toLowerCase()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const result = new Map<string, string[]>();
  for (const inv of invoices) {
    result.set(inv.id, computeAuditFlags(inv, counts, vatRate));
  }
  return result;
}

export function computeBillingStatus(
  forecastAmount: number,
  actualAmount: number,
  actualBillingDate: string
): BillingStatus {
  if (!actualBillingDate.trim() && actualAmount === 0) {
    return 'awaiting';
  }
  const diff = roundMoney(actualAmount - forecastAmount);
  if (Math.abs(diff) <= 1.0) return 'matched';
  if (diff > 1.0) return 'over';
  if (actualAmount > 0 && actualAmount < forecastAmount * 0.85) return 'partial';
  return 'under';
}
