import * as XLSX from 'xlsx';
import type {
  BillingTracker,
  DocIssue,
  PaymentMethod,
  PaymentStatus,
  SupplierPayment,
  TaxInvoice,
} from '../types/tax';
import {
  BILLING_STATUS_META,
  DOC_ISSUE_PRIORITY_META,
  DOC_ISSUE_STATUS_META,
  DOC_ISSUE_TYPE_META,
  FIELD_LIMITS,
  PAYMENT_METHOD_LABEL,
  PAYMENT_STATUS_META,
  VERIFY_STATUS_META,
  cleanTaxId,
  clipStr,
  roundMoney,
} from '../types/tax';
import {
  compareInvoicesByDate,
  computeAuditFlags,
  deriveWeekNo,
  formatPeriodLabel,
  parseFlexibleDateToDisplay,
} from './audit';

export interface SavedExcelLayout {
  companyId: string;
  fileName: string;
  headers: string[];
  columnFields: (string | null)[];
  savedAt: string;
}

const EXCEL_LAYOUT_PREFIX = 'taxflow_excel_layout_';

export function saveUploadedExcelLayout(layout: SavedExcelLayout): void {
  try {
    window.localStorage.setItem(
      `${EXCEL_LAYOUT_PREFIX}${layout.companyId}`,
      JSON.stringify(layout)
    );
  } catch {
    // ignore storage errors
  }
}

export function loadUploadedExcelLayout(companyId: string): SavedExcelLayout | null {
  try {
    const raw = window.localStorage.getItem(`${EXCEL_LAYOUT_PREFIX}${companyId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedExcelLayout;
    if (!Array.isArray(parsed.headers) || !Array.isArray(parsed.columnFields)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface ParsedExcelRow {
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
  billingNoteDate: string;
  remarks: string;
  hasPhysicalDoc: boolean;
  hasGrnDoc: boolean;
  auditFlags: string[];
}

export interface ExcelParseResult {
  sheetName: string;
  headerRowIndex: number;
  detectedColumns: Record<string, string>;
  rawHeaders: string[];
  columnFields: (string | null)[];
  rows: ParsedExcelRow[];
  skippedRows: number;
}

const COLUMN_ALIASES: Record<string, string[]> = {
  seqNo: ['ลำดับ', 'no', 'no.', 'seq', 'ลำดับที่'],
  invoiceDate: ['วัน เดือน ปี', 'วันที่', 'วดป', 'date', 'invoice date', 'วันที่ใบกำกับ'],
  invoiceNo: ['เลขที่', 'เล่มที่', 'เลขที่/เล่มที่', 'เลขที่ใบกำกับ', 'invoice no', 'inv no', 'doc no'],
  vendorName: ['ชื่อผู้ขาย', 'ผู้ขาย', 'vendor', 'supplier', 'ชื่อผู้ขายสินค้า', 'บริษัท'],
  vendorTaxId: ['เลขประจำตัวผู้เสียภาษี', 'เลขผู้เสียภาษี', 'tax id', 'taxid', 'tin'],
  branch: ['สถานประกอบการ', 'สำนักงานใหญ่', 'สาขา', 'branch'],
  baseAmount: ['มูลค่าสินค้า', 'มูลค่าสินค้าหรือบริการ', 'ฐานภาษี', 'ก่อนภาษี', 'base', 'amount', 'subtotal'],
  vatAmount: ['จำนวนเงินภาษี', 'ภาษีมูลค่าเพิ่ม', 'ภาษีซื้อ', 'vat', 'tax amount'],
  totalAmount: ['รวมจำนวนเงิน', 'รวมเงิน', 'ยอดรวม', 'สุทธิ', 'total', 'grand total'],
  poGrnRef: ['po', 'grn', 'เลขที่ grn', 'ใบรับของ', 'ref', 'po/grn'],
  billingNoteDate: ['วันที่วางบิล', 'วางบิล', 'billing date'],
  remarks: ['คอมเมนต์', 'หมายเหตุ', 'comment', 'remark', 'remarks', 'note'],
};

function normalizeHeader(cell: unknown): string {
  return String(cell ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseNumber(val: unknown): number {
  if (typeof val === 'number') return roundMoney(val);
  const cleaned = String(val ?? '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? roundMoney(parsed) : 0;
}

function findHeaderRow(matrix: unknown[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(20, matrix.length);
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    let score = 0;
    for (const cell of row) {
      const h = normalizeHeader(cell);
      if (!h) continue;
      if (h.includes('ผู้ขาย') || h.includes('vendor') || h.includes('supplier')) score += 3;
      if (h.includes('ภาษี') || h.includes('vat')) score += 3;
      if (h.includes('เลขที่') || h.includes('invoice')) score += 2;
      if (h.includes('มูลค่า') || h.includes('จำนวนเงิน') || h.includes('amount')) score += 2;
      if (h.includes('grn') || h.includes('po')) score += 1;
      if (h.includes('ลำดับ')) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

function mapColumns(matrix: unknown[][], headerIdx: number): Record<string, number> {
  // Combine headerRow and headerRow+1 for merged sub-headers like Thai รายงานภาษีซื้อ ("ใบกำกับภาษี" -> "วัน เดือน ปี" | "เลขที่/เล่มที่")
  const primary = matrix[headerIdx] || [];
  const sub = matrix[headerIdx + 1] || [];
  const maxCols = Math.max(primary.length, sub.length);
  const mapping: Record<string, number> = {};

  for (let c = 0; c < maxCols; c++) {
    const combined = `${normalizeHeader(primary[c])} ${normalizeHeader(sub[c])}`.trim();
    const subOnly = normalizeHeader(sub[c]);
    const priOnly = normalizeHeader(primary[c]);
    if (!combined) continue;

    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      if (mapping[field] !== undefined) continue;
      const matched = aliases.some(
        (alias) =>
          subOnly === alias ||
          priOnly === alias ||
          (subOnly && subOnly.includes(alias)) ||
          (priOnly && priOnly.includes(alias)) ||
          combined.includes(alias)
      );
      if (matched) {
        mapping[field] = c;
      }
    }
  }

  return mapping;
}

function normalizeImportedTaxId(raw: unknown): string {
  const cleaned = cleanTaxId(raw);
  const digits = cleaned.replace(/\D/g, '');
  if (!cleaned.includes('-') && (digits.length === 11 || digits.length === 12)) {
    return digits.padStart(13, '0');
  }
  return cleaned;
}

export async function parseTaxExcelFile(
  file: File,
  vatRate = 7
): Promise<ExcelParseResult> {
  const isCsv = file.name.toLowerCase().endsWith('.csv');
  const workbook = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  const headerRowIndex = findHeaderRow(matrix);
  const colMap = mapColumns(matrix, headerRowIndex);

  // Check if next row is a sub-header (e.g., "วัน เดือน ปี", "เลขที่/เล่มที่", "สำนักงานใหญ่")
  const nextRowText = (matrix[headerRowIndex + 1] || [])
    .map((v) => normalizeHeader(v))
    .join(' ');
  const hasSubHeader =
    nextRowText.includes('วัน') ||
    nextRowText.includes('เลขที่') ||
    nextRowText.includes('สำนักงานใหญ่') ||
    nextRowText.includes('สาขา');
  const dataStartRow = headerRowIndex + (hasSubHeader ? 2 : 1);

  const detectedColumns: Record<string, string> = {};
  for (const [key, idx] of Object.entries(colMap)) {
    const label =
      String(matrix[headerRowIndex + (hasSubHeader ? 1 : 0)]?.[idx] || '').trim() ||
      String(matrix[headerRowIndex]?.[idx] || '').trim();
    detectedColumns[key] = `คอลัมน์ ${idx + 1} (${label || key})`;
  }

  const rawRows: Omit<ParsedExcelRow, 'auditFlags'>[] = [];
  let skippedRows = 0;

  for (let r = dataStartRow; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const nonEmptyCount = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmptyCount < 2) {
      continue;
    }

    const rowJoin = row.map((c) => normalizeHeader(c)).join(' ');
    if (rowJoin.includes('ยอดรวม') || rowJoin.includes('รวมทั้งสิ้น') || rowJoin.includes('total')) {
      if (!colMap.invoiceNo || !String(row[colMap.invoiceNo] ?? '').trim()) {
        skippedRows++;
        continue;
      }
    }

    const invoiceNo = clipStr(
      colMap.invoiceNo !== undefined ? row[colMap.invoiceNo] : row[2],
      FIELD_LIMITS.invoiceNo
    );
    const vendorName = clipStr(
      colMap.vendorName !== undefined ? row[colMap.vendorName] : row[3],
      FIELD_LIMITS.vendorName
    );
    if (!invoiceNo && !vendorName) {
      skippedRows++;
      continue;
    }

    const invoiceDate = parseFlexibleDateToDisplay(
      colMap.invoiceDate !== undefined ? row[colMap.invoiceDate] : row[1]
    );
    const seqRaw = colMap.seqNo !== undefined ? parseNumber(row[colMap.seqNo]) : r - dataStartRow + 1;
    const baseAmount = parseNumber(
      colMap.baseAmount !== undefined ? row[colMap.baseAmount] : 0
    );
    const vatAmount = parseNumber(
      colMap.vatAmount !== undefined ? row[colMap.vatAmount] : roundMoney((baseAmount * vatRate) / 100)
    );
    const totalAmountRaw =
      colMap.totalAmount !== undefined ? parseNumber(row[colMap.totalAmount]) : 0;
    const totalAmount = totalAmountRaw !== 0 ? totalAmountRaw : roundMoney(baseAmount + vatAmount);

    let branch = 'สำนักงานใหญ่';
    if (colMap.branch !== undefined) {
      const bVal = String(row[colMap.branch] ?? '').trim();
      if (bVal && bVal.toUpperCase() !== 'X') {
        branch = clipStr(bVal, FIELD_LIMITS.branch);
      } else if (String(row[colMap.branch + 1] ?? '').trim()) {
        branch = clipStr(`สาขา ${row[colMap.branch + 1]}`, FIELD_LIMITS.branch);
      }
    }

    const poGrnRef = clipStr(
      colMap.poGrnRef !== undefined ? row[colMap.poGrnRef] : '',
      FIELD_LIMITS.poGrnRef
    );
    const billingNoteDate = parseFlexibleDateToDisplay(
      colMap.billingNoteDate !== undefined ? row[colMap.billingNoteDate] : ''
    );
    const remarks = clipStr(
      colMap.remarks !== undefined ? row[colMap.remarks] : '',
      FIELD_LIMITS.remarks
    );
    const vendorTaxId = normalizeImportedTaxId(
      colMap.vendorTaxId !== undefined ? row[colMap.vendorTaxId] : ''
    );

    const hasNormalRemark = remarks.includes('ปกติ') || remarks.includes('รับแล้ว');
    rawRows.push({
      seqNo: seqRaw > 0 ? Math.round(seqRaw) : rawRows.length + 1,
      invoiceDate,
      weekNo: deriveWeekNo(invoiceDate),
      invoiceNo: invoiceNo || `ROW-${r}`,
      vendorName: vendorName || 'ไม่ระบุชื่อผู้ขาย',
      vendorTaxId,
      branch,
      baseAmount,
      vatAmount,
      totalAmount,
      poGrnRef,
      billingNoteDate,
      remarks,
      hasPhysicalDoc: hasNormalRemark,
      hasGrnDoc: Boolean(poGrnRef),
    });
  }

  // Compute duplicate map across parsed rows
  const dupCounts = new Map<string, number>();
  for (const r of rawRows) {
    const key = `${r.vendorTaxId.replace(/\D/g, '')}__${r.invoiceNo.trim().toLowerCase()}`;
    dupCounts.set(key, (dupCounts.get(key) || 0) + 1);
  }

  const rows: ParsedExcelRow[] = rawRows.map((r) => ({
    ...r,
    auditFlags: computeAuditFlags(r, dupCounts, vatRate),
  }));

  // Build reverse array of original column headers & matched fields for round-trip export
  const primaryRow = matrix[headerRowIndex] || [];
  const subRow = hasSubHeader ? matrix[headerRowIndex + 1] || [] : [];
  const maxColCount = Math.max(primaryRow.length, subRow.length);
  const fieldByCol = new Map<number, string>();
  for (const [field, idx] of Object.entries(colMap)) {
    fieldByCol.set(idx, field);
  }
  const rawHeaders: string[] = [];
  const columnFields: (string | null)[] = [];
  for (let c = 0; c < maxColCount; c++) {
    const subLabel = String(subRow[c] ?? '').trim();
    const priLabel = String(primaryRow[c] ?? '').trim();
    const label = subLabel || priLabel;
    if (!label && !fieldByCol.has(c)) continue;
    rawHeaders.push(label || `คอลัมน์ ${c + 1}`);
    columnFields.push(fieldByCol.get(c) || null);
  }

  return {
    sheetName,
    headerRowIndex: headerRowIndex + 1,
    detectedColumns,
    rawHeaders,
    columnFields,
    rows,
    skippedRows,
  };
}

export interface ExportCompanyMeta {
  name: string;
  taxId: string;
  branchCode: string;
}

export function exportOfficialTaxReportExcel(
  invoices: TaxInvoice[],
  company: ExportCompanyMeta,
  period: string,
  titleSuffix = 'ทั้งหมด'
): void {
  const periodLabel = formatPeriodLabel(period);
  const isHQ =
    !company.branchCode ||
    company.branchCode.includes('สำนักงานใหญ่') ||
    company.branchCode.startsWith('00000');
  const branchNum = isHQ ? '' : company.branchCode.replace(/[^\d]/g, '') || company.branchCode;

  const aoa: (string | number)[][] = [
    ['รายงานภาษีซื้อ'],
    [`เดือนภาษี ${periodLabel}`],
    [],
    ['ชื่อผู้ประกอบการ', company.name, '', '', '', '', 'เลขประจำตัวผู้เสียภาษีอากร', company.taxId || ''],
    [
      'ชื่อสถานประกอบการ',
      company.name,
      '',
      '',
      '',
      '',
      isHQ ? 'สำนักงานใหญ่ [X]' : 'สำนักงานใหญ่ [ ]',
      isHQ ? 'สาขาที่ [ ]' : `สาขาที่ [${branchNum}]`,
    ],
    [],
    [
      'ลำดับ',
      'ใบกำกับภาษี',
      '',
      'ชื่อผู้ขายสินค้า/ผู้ให้บริการ',
      'เลขประจำตัวผู้เสียภาษีอากร ของผู้ขาย/ผู้ให้บริการ',
      'สถานประกอบการ',
      '',
      'มูลค่าสินค้าหรือบริการ',
      'จำนวนเงินภาษี',
      'รวมจำนวนเงิน',
      'PO / GRN',
      'วันที่วางบิล',
      'คอมเมนต์',
    ],
    [
      '',
      'วัน เดือน ปี',
      'เลขที่ / เล่มที่',
      '',
      '',
      'สำนักงานใหญ่',
      'สาขาที่',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
  ];

  const sortedInvoices = [...invoices].sort(compareInvoicesByDate);
  for (let i = 0; i < sortedInvoices.length; i++) {
    const inv = sortedInvoices[i];
    const vendorHQ = !inv.branch || inv.branch.includes('สำนักงานใหญ่') || inv.branch === '00000';
    aoa.push([
      i + 1,
      inv.invoiceDate,
      inv.invoiceNo,
      inv.vendorName,
      inv.vendorTaxId,
      vendorHQ ? 'X' : '',
      vendorHQ ? '' : inv.branch.replace(/^สาขา\s*/, ''),
      roundMoney(inv.baseAmount),
      roundMoney(inv.vatAmount),
      roundMoney(inv.totalAmount),
      inv.poGrnRef,
      inv.billingNoteDate,
      inv.remarks,
    ]);
  }

  const totalBase = roundMoney(invoices.reduce((s, r) => s + r.baseAmount, 0));
  const totalVat = roundMoney(invoices.reduce((s, r) => s + r.vatAmount, 0));
  const totalAll = roundMoney(invoices.reduce((s, r) => s + r.totalAmount, 0));

  aoa.push([
    '',
    '',
    '',
    '',
    '',
    '',
    'ยอดรวม',
    totalBase,
    totalVat,
    totalAll,
    '',
    '',
    '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } }, // Title
    { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } }, // Subtitle period
    { s: { r: 3, c: 1 }, e: { r: 3, c: 5 } },
    { s: { r: 3, c: 7 }, e: { r: 3, c: 12 } },
    { s: { r: 4, c: 1 }, e: { r: 4, c: 5 } },
    { s: { r: 4, c: 7 }, e: { r: 4, c: 12 } },
    { s: { r: 6, c: 0 }, e: { r: 7, c: 0 } }, // ลำดับ
    { s: { r: 6, c: 1 }, e: { r: 6, c: 2 } }, // ใบกำกับภาษี
    { s: { r: 6, c: 3 }, e: { r: 7, c: 3 } }, // ชื่อผู้ขาย
    { s: { r: 6, c: 4 }, e: { r: 7, c: 4 } }, // เลขผู้เสียภาษี
    { s: { r: 6, c: 5 }, e: { r: 6, c: 6 } }, // สถานประกอบการ
    { s: { r: 6, c: 7 }, e: { r: 7, c: 7 } }, // มูลค่าสินค้า
    { s: { r: 6, c: 8 }, e: { r: 7, c: 8 } }, // จำนวนเงินภาษี
    { s: { r: 6, c: 9 }, e: { r: 7, c: 9 } }, // รวมจำนวนเงิน
    { s: { r: 6, c: 10 }, e: { r: 7, c: 10 } }, // PO / GRN
    { s: { r: 6, c: 11 }, e: { r: 7, c: 11 } }, // วันที่วางบิล
    { s: { r: 6, c: 12 }, e: { r: 7, c: 12 } }, // คอมเมนต์
  ];

  // Format currency columns (H, I, J) across data + total rows
  const endRow = 8 + invoices.length;
  for (let r = 8; r <= endRow; r++) {
    for (const c of [7, 8, 9]) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (ws[addr] && typeof ws[addr].v === 'number') {
        ws[addr].z = '#,##0.00';
      }
    }
  }

  ws['!cols'] = [
    { wch: 7 },
    { wch: 13 },
    { wch: 18 },
    { wch: 42 },
    { wch: 20 },
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 13 },
    { wch: 26 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายงานภาษีซื้อ');
  const safeComp = company.name.replace(/[\\/:*?"<>|]/g, '').slice(0, 28).trim() || 'company';
  XLSX.writeFile(wb, `รายงานภาษีซื้อ_${safeComp}_${period}_${titleSuffix}.xlsx`);
}

export function exportUploadedFormatTaxExcel(
  invoices: TaxInvoice[],
  companyId: string,
  company: ExportCompanyMeta,
  period: string,
  titleSuffix = 'ทั้งหมด'
): boolean {
  const layout = loadUploadedExcelLayout(companyId);
  if (!layout || layout.headers.length === 0) {
    exportOfficialTaxReportExcel(invoices, company, period, titleSuffix);
    return false;
  }

  const aoa: (string | number)[][] = [
    layout.headers,
  ];

  const sortedInvoices = [...invoices].sort(compareInvoicesByDate);
  for (let i = 0; i < sortedInvoices.length; i++) {
    const inv = sortedInvoices[i];
    const vendorHQ = !inv.branch || inv.branch.includes('สำนักงานใหญ่') || inv.branch === '00000';
    const rowValues: (string | number)[] = layout.columnFields.map((field) => {
      switch (field) {
        case 'seqNo':
          return i + 1;
        case 'invoiceDate':
          return inv.invoiceDate;
        case 'invoiceNo':
          return inv.invoiceNo;
        case 'vendorName':
          return inv.vendorName;
        case 'vendorTaxId':
          return inv.vendorTaxId;
        case 'branch':
          return vendorHQ ? 'X' : inv.branch;
        case 'baseAmount':
          return roundMoney(inv.baseAmount);
        case 'vatAmount':
          return roundMoney(inv.vatAmount);
        case 'totalAmount':
          return roundMoney(inv.totalAmount);
        case 'poGrnRef':
          return inv.poGrnRef;
        case 'billingNoteDate':
          return inv.billingNoteDate;
        case 'remarks':
          return inv.remarks;
        default:
          return '';
      }
    });
    aoa.push(rowValues);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Apply currency formatting on amount columns
  for (let r = 1; r <= invoices.length; r++) {
    layout.columnFields.forEach((field, c) => {
      if (field === 'baseAmount' || field === 'vatAmount' || field === 'totalAmount') {
        const addr = XLSX.utils.encode_cell({ r, c });
        if (ws[addr] && typeof ws[addr].v === 'number') {
          ws[addr].z = '#,##0.00';
        }
      }
    });
  }
  ws['!cols'] = layout.headers.map((h) => ({ wch: Math.max(14, Math.min(40, h.length + 6)) }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายงานภาษีซื้อ');
  const safeComp = company.name.replace(/[\\/:*?"<>|]/g, '').slice(0, 28).trim() || 'company';
  XLSX.writeFile(wb, `รายงานภาษีซื้อ_ตามไฟล์เดิม_${safeComp}_${period}_${titleSuffix}.xlsx`);
  return true;
}

export function exportTaxSummaryExcel(
  invoices: TaxInvoice[],
  period: string,
  titleSuffix = 'ทั้งหมด'
): void {
  const sortedInvoices = [...invoices].sort(compareInvoicesByDate);
  const sheetRows = sortedInvoices.map((inv, idx) => ({
    ลำดับ: idx + 1,
    สัปดาห์ที่: `W${inv.weekNo}`,
    วันที่ใบกำกับภาษี: inv.invoiceDate,
    เลขที่ใบกำกับภาษี: inv.invoiceNo,
    ชื่อผู้ขาย: inv.vendorName,
    เลขประจำตัวผู้เสียภาษี: inv.vendorTaxId,
    สถานประกอบการ: inv.branch,
    มูลค่าสินค้าหรือบริการ: inv.baseAmount,
    จำนวนเงินภาษี: inv.vatAmount,
    รวมจำนวนเงิน: inv.totalAmount,
    'เลขที่ PO/GRN': inv.poGrnRef,
    มีใบกำกับจริง: inv.hasPhysicalDoc ? 'มี' : 'ไม่มี',
    'มีเอกสารรับ GRN': inv.hasGrnDoc ? 'มี' : 'ไม่มี',
    จัดซื้อรับใบวางบิล: inv.hasBillingSlipReceived ? 'รับแล้ว' : 'ยังไม่รับ',
    ส่งมอบใบวางบิลให้บัญชี: inv.billingSlipHandedOver ? 'ส่งแล้ว' : 'ยังไม่ส่ง',
    สถานะตรวจสอบ: VERIFY_STATUS_META[inv.verifyStatus].label,
    ข้อสังเกตจากการตรวจสอบ: inv.auditFlags.join(' | '),
    วันที่วางบิล: inv.billingNoteDate,
    หมายเหตุ: inv.remarks,
  }));

  const totalBase = roundMoney(invoices.reduce((s, r) => s + r.baseAmount, 0));
  const totalVat = roundMoney(invoices.reduce((s, r) => s + r.vatAmount, 0));
  const totalAll = roundMoney(invoices.reduce((s, r) => s + r.totalAmount, 0));

  sheetRows.push({
    ลำดับ: '' as unknown as number,
    สัปดาห์ที่: '',
    วันที่ใบกำกับภาษี: '',
    เลขที่ใบกำกับภาษี: '',
    ชื่อผู้ขาย: 'ยอดรวมทั้งสิ้น',
    เลขประจำตัวผู้เสียภาษี: '',
    สถานประกอบการ: '',
    มูลค่าสินค้าหรือบริการ: totalBase,
    จำนวนเงินภาษี: totalVat,
    รวมจำนวนเงิน: totalAll,
    'เลขที่ PO/GRN': '',
    มีใบกำกับจริง: '',
    'มีเอกสารรับ GRN': '',
    จัดซื้อรับใบวางบิล: '',
    ส่งมอบใบวางบิลให้บัญชี: '',
    สถานะตรวจสอบ: '',
    ข้อสังเกตจากการตรวจสอบ: '',
    วันที่วางบิล: '',
    หมายเหตุ: '',
  });

  const ws = XLSX.utils.json_to_sheet(sheetRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'สรุปภาษีซื้อ');
  XLSX.writeFile(wb, `รายงานภาษีซื้อ_${period}_${titleSuffix}.xlsx`);
}

export function exportBillingComparisonExcel(
  trackers: BillingTracker[],
  period: string
): void {
  const rows = trackers.map((t, idx) => {
    const diff = roundMoney(t.actualAmount - t.forecastAmount);
    return {
      ลำดับ: idx + 1,
      ชื่อผู้ขาย: t.vendorName,
      เลขประจำตัวผู้เสียภาษี: t.vendorTaxId,
      เครดิตเทอม_วัน: t.creditTermDays,
      เงื่อนไขชำระเงิน:
        t.creditTermDays === 0 ? 'เงินสด' : `เครดิต ${t.creditTermDays} วัน`,
      ประเภทภาษี: t.hasVat === false ? 'ไม่มี VAT' : 'มี VAT',
      วันที่นัดวางบิล: t.expectedBillingDate,
      ยอดคาดการณ์รวมVAT: t.forecastAmount,
      วันที่มาวางบิลจริง: t.actualBillingDate,
      เลขที่ใบวางบิล: t.billingSlipNo,
      ยอดวางบิลจริง: t.actualAmount,
      ผลต่าง_จริงลบคาดการณ์: diff,
      จัดซื้อรับใบวางบิลแล้ว: t.billingSlipScanReceived
        ? 'ได้รับไฟล์สแกน (รอตัวจริง)'
        : t.hasBillingSlipReceived || t.status !== 'awaiting'
        ? 'รับแล้ว'
        : 'ยังไม่รับ',
      ได้รับไฟล์สแกนรอตัวจริง: t.billingSlipScanReceived ? 'ใช่ (รอตัวจริง)' : '-',
      ส่งมอบใบวางบิลให้บัญชีแล้ว: t.billingSlipHandedOver ? 'ส่งแล้ว' : 'ยังไม่ส่ง',
      วันที่ส่งมอบใบวางบิลให้บัญชี: t.billingSlipHandoverDate || '',
      ผู้รับใบวางบิลฝั่งบัญชี: t.billingSlipReceiver || '',
      เงื่อนไขวางบิล:
        t.billingMode === 'selected'
          ? `เลือกเฉพาะ ${(t.selectedInvoiceIds || []).length} ใบ`
          : 'ทั้งหมดในงวด',
      จำนวนใบข้ามงวด: t.carryOverInvoiceCount || 0,
      ยอดข้ามงวด: roundMoney(t.carryOverAmount || 0),
      สถานะ: BILLING_STATUS_META[t.status].label,
      อ้างอิงใบกำกับ: t.invoiceRefNote,
      หมายเหตุ: t.remarks,
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ติดตามวางบิล');
  XLSX.writeFile(wb, `ติดตามวางบิล_${period}.xlsx`);
}

export function downloadExcelTemplate(): void {
  const sample = [
    {
      ลำดับ: 1,
      'วัน เดือน ปี': '01/12/2569',
      'เลขที่ / เล่มที่': 'IV69005801',
      'ชื่อผู้ขายสินค้า/ผู้ให้บริการ': 'ASIA PAPER TUBE COMPANY LIMITED',
      เลขประจำตัวผู้เสียภาษีอากร: '0105546111321',
      สำนักงานใหญ่: 'X',
      มูลค่าสินค้าหรือบริการ: 35749.0,
      จำนวนเงินภาษี: 2502.43,
      รวมจำนวนเงิน: 38251.43,
      PO: 'GRN-26120310',
      วันที่วางบิล: '',
      คอมเมนต์: 'ปกติ แยกเสร็จรับแล้ว',
    },
    {
      ลำดับ: 2,
      'วัน เดือน ปี': '02/12/2569',
      'เลขที่ / เล่มที่': 'IV26120010',
      'ชื่อผู้ขายสินค้า/ผู้ให้บริการ': 'JINZHONGFA PAPER INDUSTRIAL CO., LTD',
      เลขประจำตัวผู้เสียภาษีอากร: '0205561038605',
      สำนักงานใหญ่: 'X',
      มูลค่าสินค้าหรือบริการ: 46880.1,
      จำนวนเงินภาษี: 3281.61,
      รวมจำนวนเงิน: 50161.71,
      PO: 'GRN-26120010',
      วันที่วางบิล: '',
      คอมเมนต์: '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายงานภาษีซื้อ');
  XLSX.writeFile(wb, 'ตัวอย่างไฟล์นำเข้า_รายงานภาษีซื้อ_2569.xlsx');
}

export interface ParsedPaymentRow {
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
}

const PAYMENT_COLUMN_ALIASES: Record<string, string[]> = {
  vendorName: ['ซัพพลายเออร์', 'ผู้ขาย', 'ชื่อผู้ขาย', 'vendor', 'supplier', 'จ่ายให้'],
  vendorTaxId: ['เลขประจำตัวผู้เสียภาษี', 'เลขผู้เสียภาษี', 'tax id', 'tin'],
  invoiceRef: ['เลขที่ใบกำกับ', 'เลขที่เอกสาร', 'ใบวางบิล', 'อ้างอิง', 'invoice', 'ref no'],
  dueDate: ['กำหนดจ่าย', 'วันครบกำหนด', 'due date'],
  paymentDate: ['วันที่จ่าย', 'วันจ่าย', 'วันที่โอน', 'payment date', 'paid date'],
  grossAmount: ['ยอดตามบิล', 'ยอดรวม', 'จำนวนเงิน', 'ยอดก่อนหัก', 'gross', 'amount'],
  whtAmount: ['หัก ณ ที่จ่าย', 'ภาษีหัก', 'wht'],
  netAmount: ['ยอดจ่ายสุทธิ', 'ยอดโอนจริง', 'ยอดจ่ายจริง', 'สุทธิ', 'net'],
  paymentMethod: ['วิธีจ่าย', 'ช่องทาง', 'ประเภทการจ่าย', 'method'],
  paymentRef: ['เลขที่อ้างอิง', 'เลขที่สลิป', 'เลขเช็ค', 'สลิป', 'cheque', 'slip', 'ref'],
  status: ['สถานะ', 'status'],
  remarks: ['หมายเหตุ', 'คอมเมนต์', 'remark', 'note'],
};

function parsePaymentMethod(raw: unknown): PaymentMethod {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('เช็ค') || s.includes('cheque') || s.includes('chq')) return 'cheque';
  if (s.includes('สด') || s.includes('cash')) return 'cash';
  if (s.includes('โอน') || s.includes('transfer') || s.includes('kbank') || s.includes('scb'))
    return 'transfer';
  if (s.trim()) return 'other';
  return 'transfer';
}

function parsePaymentStatus(raw: unknown, paymentDate: string): PaymentStatus {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('ยกเลิก') || s.includes('cancel')) return 'cancelled';
  if (s.includes('บางส่วน') || s.includes('partial')) return 'partial';
  if (s.includes('จ่ายแล้ว') || s.includes('ชำระแล้ว') || s.includes('paid')) return 'paid';
  if (s.includes('รอ') || s.includes('ค้าง') || s.includes('pending')) return 'pending';
  return paymentDate.trim() ? 'paid' : 'pending';
}

export async function parsePaymentExcelFile(file: File): Promise<{
  sheetName: string;
  rows: ParsedPaymentRow[];
}> {
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  // Find header row
  let headerIdx = 0;
  let bestScore = -1;
  for (let r = 0; r < Math.min(15, matrix.length); r++) {
    const row = matrix[r] || [];
    let score = 0;
    for (const cell of row) {
      const h = normalizeHeader(cell);
      if (!h) continue;
      if (h.includes('ผู้ขาย') || h.includes('ซัพ') || h.includes('vendor') || h.includes('supplier'))
        score += 3;
      if (h.includes('จ่าย') || h.includes('paid') || h.includes('net')) score += 3;
      if (h.includes('ยอด') || h.includes('amount')) score += 2;
      if (h.includes('สถานะ') || h.includes('status')) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      headerIdx = r;
    }
  }

  const headerRow = matrix[headerIdx] || [];
  const colMap: Record<string, number> = {};
  for (let c = 0; c < headerRow.length; c++) {
    const h = normalizeHeader(headerRow[c]);
    if (!h) continue;
    for (const [field, aliases] of Object.entries(PAYMENT_COLUMN_ALIASES)) {
      if (colMap[field] !== undefined) continue;
      if (aliases.some((a) => h === a || h.includes(a))) {
        colMap[field] = c;
      }
    }
  }

  const rows: ParsedPaymentRow[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const nonEmpty = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty < 2) continue;

    const vendorName = clipStr(
      colMap.vendorName !== undefined ? row[colMap.vendorName] : row[0],
      FIELD_LIMITS.vendorName
    );
    if (!vendorName || vendorName.includes('รวมทั้งสิ้น') || vendorName.includes('ยอดรวม')) continue;

    const paymentDate = parseFlexibleDateToDisplay(
      colMap.paymentDate !== undefined ? row[colMap.paymentDate] : ''
    );
    const dueDate = parseFlexibleDateToDisplay(
      colMap.dueDate !== undefined ? row[colMap.dueDate] : ''
    );
    const grossRaw =
      colMap.grossAmount !== undefined ? parseNumber(row[colMap.grossAmount]) : 0;
    const whtAmount =
      colMap.whtAmount !== undefined ? parseNumber(row[colMap.whtAmount]) : 0;
    const netRaw =
      colMap.netAmount !== undefined ? parseNumber(row[colMap.netAmount]) : 0;
    const grossAmount = grossRaw !== 0 ? grossRaw : roundMoney(netRaw + whtAmount);
    const netAmount = netRaw !== 0 ? netRaw : roundMoney(grossAmount - whtAmount);

    rows.push({
      vendorName,
      vendorTaxId: cleanTaxId(
        colMap.vendorTaxId !== undefined ? row[colMap.vendorTaxId] : ''
      ),
      invoiceRef: clipStr(
        colMap.invoiceRef !== undefined ? row[colMap.invoiceRef] : '',
        FIELD_LIMITS.invoiceRefNote
      ),
      dueDate,
      paymentDate,
      grossAmount,
      whtAmount,
      netAmount,
      paymentMethod: parsePaymentMethod(
        colMap.paymentMethod !== undefined ? row[colMap.paymentMethod] : ''
      ),
      paymentRef: clipStr(
        colMap.paymentRef !== undefined ? row[colMap.paymentRef] : '',
        FIELD_LIMITS.paymentRef
      ),
      status: parsePaymentStatus(
        colMap.status !== undefined ? row[colMap.status] : '',
        paymentDate
      ),
      remarks: clipStr(
        colMap.remarks !== undefined ? row[colMap.remarks] : '',
        FIELD_LIMITS.remarks
      ),
    });
  }

  return { sheetName, rows };
}

export function exportPaymentSummaryExcel(
  payments: SupplierPayment[],
  period: string
): void {
  const sheetRows = payments.map((p, idx) => ({
    ลำดับ: idx + 1,
    ชื่อซัพพลายเออร์: p.vendorName,
    เลขผู้เสียภาษี: p.vendorTaxId,
    อ้างอิงใบกำกับ_ใบวางบิล: p.invoiceRef,
    กำหนดจ่าย: p.dueDate,
    วันที่จ่ายจริง: p.paymentDate,
    ยอดรวมตามบิล: p.grossAmount,
    หัก_ณ_ที่จ่าย: p.whtAmount,
    ยอดจ่ายสุทธิ: p.netAmount,
    ช่องทางจ่าย: PAYMENT_METHOD_LABEL[p.paymentMethod],
    เลขที่อ้างอิง_สลิป_เช็ค: p.paymentRef,
    สถานะ: PAYMENT_STATUS_META[p.status].label,
    หมายเหตุ: p.remarks,
  }));

  const ws = XLSX.utils.json_to_sheet(sheetRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'สรุปการจ่ายเงิน');
  XLSX.writeFile(wb, `สรุปรายการจ่ายซัพพลายเออร์_${period}.xlsx`);
}

export function downloadPaymentTemplate(): void {
  const sample = [
    {
      ชื่อซัพพลายเออร์: 'SYSTEM WORLD COMPANY LIMITED',
      เลขผู้เสียภาษี: '0105546040475',
      อ้างอิงใบกำกับ: 'SW69/12068',
      กำหนดจ่าย: '25/12/2569',
      วันที่จ่าย: '24/12/2569',
      ยอดตามบิล: 215813.65,
      'หัก ณ ที่จ่าย': 0,
      ยอดจ่ายสุทธิ: 215813.65,
      วิธีจ่าย: 'โอนเงิน',
      เลขที่อ้างอิง: 'KBIZ-261224-001',
      สถานะ: 'จ่ายแล้ว',
      หมายเหตุ: 'โอนจ่ายเรียบร้อย',
    },
    {
      ชื่อซัพพลายเออร์: 'ASIA PAPER TUBE COMPANY LIMITED',
      เลขผู้เสียภาษี: '0105546111321',
      อ้างอิงใบกำกับ: 'IV 69005801',
      กำหนดจ่าย: '30/12/2569',
      วันที่จ่าย: '',
      ยอดตามบิล: 38251.43,
      'หัก ณ ที่จ่าย': 0,
      ยอดจ่ายสุทธิ: 38251.43,
      วิธีจ่าย: 'โอนเงิน',
      เลขที่อ้างอิง: '',
      สถานะ: 'รอจ่าย',
      หมายเหตุ: 'รอทำจ่ายรอบสิ้นเดือน',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายการจ่ายเงิน');
  XLSX.writeFile(wb, 'ตัวอย่างไฟล์นำเข้า_สรุปการจ่ายเงิน_2569.xlsx');
}

export type ImportRowAction = 'new' | 'updated' | 'unchanged';

export interface ClassifiedTaxImportRow {
  row: ParsedExcelRow;
  action: ImportRowAction;
  existing?: TaxInvoice;
  changedFields: string[];
  merged?: Omit<
    TaxInvoice,
    'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
  >;
}

export interface ClassifiedPaymentImportRow {
  row: ParsedPaymentRow;
  action: ImportRowAction;
  existing?: SupplierPayment;
  changedFields: string[];
  merged?: Omit<
    SupplierPayment,
    'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'
  >;
}

function normTextKey(s: string): string {
  return String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function numDiff(a: number, b: number): boolean {
  return Math.abs(roundMoney(a) - roundMoney(b)) > 0.009;
}

export function classifyTaxImportRows(
  parsedRows: ParsedExcelRow[],
  existingInvoices: TaxInvoice[],
  vatRate = 7
): ClassifiedTaxImportRow[] {
  const byTaxAndInv = new Map<string, TaxInvoice>();
  const byNameAndInv = new Map<string, TaxInvoice>();

  for (const inv of existingInvoices) {
    const invKey = normTextKey(inv.invoiceNo);
    const taxDigits = inv.vendorTaxId.replace(/\D/g, '');
    const nameKey = normTextKey(inv.vendorName);
    if (taxDigits && !byTaxAndInv.has(`${taxDigits}__${invKey}`)) {
      byTaxAndInv.set(`${taxDigits}__${invKey}`, inv);
    }
    if (nameKey && !byNameAndInv.has(`${nameKey}__${invKey}`)) {
      byNameAndInv.set(`${nameKey}__${invKey}`, inv);
    }
  }

  const dupCounts = new Map<string, number>();
  for (const inv of existingInvoices) {
    const k = `${inv.vendorTaxId.replace(/\D/g, '')}__${normTextKey(inv.invoiceNo)}`;
    dupCounts.set(k, (dupCounts.get(k) || 0) + 1);
  }

  const seenInUpload = new Set<string>();
  const results: ClassifiedTaxImportRow[] = [];

  for (const row of parsedRows) {
    const invKey = normTextKey(row.invoiceNo);
    const taxDigits = row.vendorTaxId.replace(/\D/g, '');
    const nameKey = normTextKey(row.vendorName);
    const uploadKey = `${taxDigits || nameKey}__${invKey}`;

    const matched =
      (taxDigits ? byTaxAndInv.get(`${taxDigits}__${invKey}`) : undefined) ||
      byNameAndInv.get(`${nameKey}__${invKey}`);

    if (!matched) {
      if (seenInUpload.has(uploadKey)) {
        results.push({
          row,
          action: 'unchanged',
          changedFields: ['ซ้ำในไฟล์'],
        });
      } else {
        seenInUpload.add(uploadKey);
        results.push({ row, action: 'new', changedFields: [] });
      }
      continue;
    }

    const changedFields: string[] = [];
    const nextDate = row.invoiceDate.trim() || matched.invoiceDate;
    const nextName = row.vendorName.trim() || matched.vendorName;
    const nextTaxId = row.vendorTaxId.trim() || matched.vendorTaxId;
    const nextBranch = row.branch.trim() || matched.branch;
    const nextBase = roundMoney(row.baseAmount);
    const nextVat = roundMoney(row.vatAmount);
    const nextTotal = roundMoney(row.totalAmount);
    const nextPoGrn = row.poGrnRef.trim() || matched.poGrnRef;
    const nextBillingDate = row.billingNoteDate.trim() || matched.billingNoteDate;
    const nextRemarks = row.remarks.trim() || matched.remarks;
    const nextHasPhysical = matched.hasPhysicalDoc || row.hasPhysicalDoc;
    const nextHasGrn = matched.hasGrnDoc || row.hasGrnDoc;

    if (row.invoiceDate.trim() && normTextKey(row.invoiceDate) !== normTextKey(matched.invoiceDate)) {
      changedFields.push('วันที่');
    }
    if (row.vendorName.trim() && normTextKey(row.vendorName) !== normTextKey(matched.vendorName)) {
      changedFields.push('ชื่อผู้ขาย');
    }
    if (row.vendorTaxId.trim() && row.vendorTaxId.replace(/\D/g, '') !== matched.vendorTaxId.replace(/\D/g, '')) {
      changedFields.push('เลขผู้เสียภาษี');
    }
    if (row.branch.trim() && normTextKey(row.branch) !== normTextKey(matched.branch)) {
      changedFields.push('สาขา');
    }
    if (numDiff(row.baseAmount, matched.baseAmount)) {
      changedFields.push('ก่อนภาษี');
    }
    if (numDiff(row.vatAmount, matched.vatAmount)) {
      changedFields.push('VAT');
    }
    if (numDiff(row.totalAmount, matched.totalAmount)) {
      changedFields.push('ยอดรวม');
    }
    if (row.poGrnRef.trim() && normTextKey(row.poGrnRef) !== normTextKey(matched.poGrnRef)) {
      changedFields.push('GRN/PO');
    }
    if (
      row.billingNoteDate.trim() &&
      normTextKey(row.billingNoteDate) !== normTextKey(matched.billingNoteDate)
    ) {
      changedFields.push('วันที่วางบิล');
    }
    if (row.remarks.trim() && normTextKey(row.remarks) !== normTextKey(matched.remarks)) {
      changedFields.push('หมายเหตุ');
    }
    if (nextHasPhysical !== matched.hasPhysicalDoc) {
      changedFields.push('ใบกำกับจริง');
    }
    if (nextHasGrn !== matched.hasGrnDoc) {
      changedFields.push('เอกสาร GRN');
    }

    if (changedFields.length === 0) {
      results.push({
        row,
        action: 'unchanged',
        existing: matched,
        changedFields: [],
      });
      continue;
    }

    const nextFlags = computeAuditFlags(
      {
        invoiceNo: matched.invoiceNo,
        vendorTaxId: nextTaxId,
        baseAmount: nextBase,
        vatAmount: nextVat,
        totalAmount: nextTotal,
        poGrnRef: nextPoGrn,
        remarks: nextRemarks,
      },
      dupCounts,
      vatRate
    );

    const nextStatus =
      matched.verifyStatus === 'handed_over'
        ? 'handed_over'
        : nextFlags.some((f) => f.includes('แก้ไข') || f.includes('คลาดเคลื่อน'))
        ? 'issue'
        : nextHasPhysical && nextHasGrn && nextFlags.length === 0
        ? 'verified'
        : matched.verifyStatus;

    results.push({
      row,
      action: 'updated',
      existing: matched,
      changedFields,
      merged: {
        seqNo: matched.seqNo > 0 ? matched.seqNo : row.seqNo,
        invoiceDate: nextDate,
        weekNo: deriveWeekNo(nextDate) || matched.weekNo,
        invoiceNo: matched.invoiceNo,
        vendorName: nextName,
        vendorTaxId: nextTaxId,
        branch: nextBranch,
        baseAmount: nextBase,
        vatAmount: nextVat,
        totalAmount: nextTotal,
        poGrnRef: nextPoGrn,
        hasPhysicalDoc: nextHasPhysical,
        hasGrnDoc: nextHasGrn,
        verifyStatus: nextStatus,
        auditFlags: nextFlags,
        billingNoteDate: nextBillingDate,
        remarks: nextRemarks,
      },
    });
  }

  return results;
}

export function classifyPaymentImportRows(
  parsedRows: ParsedPaymentRow[],
  existingPayments: SupplierPayment[]
): ClassifiedPaymentImportRow[] {
  const byTaxAndRef = new Map<string, SupplierPayment>();
  const byNameAndRef = new Map<string, SupplierPayment>();
  const byVendorAndAmt = new Map<string, SupplierPayment>();

  for (const p of existingPayments) {
    const taxDigits = p.vendorTaxId.replace(/\D/g, '');
    const nameKey = normTextKey(p.vendorName);
    const refKey = normTextKey(p.invoiceRef);
    const amtKey = roundMoney(p.grossAmount).toFixed(2);
    if (refKey) {
      if (taxDigits && !byTaxAndRef.has(`${taxDigits}__${refKey}`)) {
        byTaxAndRef.set(`${taxDigits}__${refKey}`, p);
      }
      if (nameKey && !byNameAndRef.has(`${nameKey}__${refKey}`)) {
        byNameAndRef.set(`${nameKey}__${refKey}`, p);
      }
    } else {
      const vk = taxDigits || nameKey;
      if (vk && !byVendorAndAmt.has(`${vk}__amt:${amtKey}`)) {
        byVendorAndAmt.set(`${vk}__amt:${amtKey}`, p);
      }
    }
  }

  const seenInUpload = new Set<string>();
  const results: ClassifiedPaymentImportRow[] = [];

  for (const row of parsedRows) {
    const taxDigits = row.vendorTaxId.replace(/\D/g, '');
    const nameKey = normTextKey(row.vendorName);
    const refKey = normTextKey(row.invoiceRef);
    const amtKey = roundMoney(row.grossAmount).toFixed(2);
    const uploadKey = refKey
      ? `${taxDigits || nameKey}__${refKey}`
      : `${taxDigits || nameKey}__amt:${amtKey}`;

    const matched = refKey
      ? (taxDigits ? byTaxAndRef.get(`${taxDigits}__${refKey}`) : undefined) ||
        byNameAndRef.get(`${nameKey}__${refKey}`)
      : byVendorAndAmt.get(`${taxDigits || nameKey}__amt:${amtKey}`);

    if (!matched) {
      if (seenInUpload.has(uploadKey)) {
        results.push({
          row,
          action: 'unchanged',
          changedFields: ['ซ้ำในไฟล์'],
        });
      } else {
        seenInUpload.add(uploadKey);
        results.push({ row, action: 'new', changedFields: [] });
      }
      continue;
    }

    const changedFields: string[] = [];
    const nextDue = row.dueDate.trim() || matched.dueDate;
    const nextPayDate = row.paymentDate.trim() || matched.paymentDate;
    const nextPayRef = row.paymentRef.trim() || matched.paymentRef;
    const nextRemarks = row.remarks.trim() || matched.remarks;
    const nextGross = roundMoney(row.grossAmount);
    const nextWht = roundMoney(row.whtAmount);
    const nextNet = roundMoney(row.netAmount);
    const nextMethod = row.paymentRef.trim() || row.paymentDate.trim()
      ? row.paymentMethod
      : matched.paymentMethod;
    const nextStatus =
      matched.status === 'paid' && !row.paymentDate.trim() && row.status === 'pending'
        ? matched.status
        : row.status;

    if (row.dueDate.trim() && normTextKey(row.dueDate) !== normTextKey(matched.dueDate)) {
      changedFields.push('กำหนดจ่าย');
    }
    if (
      row.paymentDate.trim() &&
      normTextKey(row.paymentDate) !== normTextKey(matched.paymentDate)
    ) {
      changedFields.push('วันที่จ่าย');
    }
    if (numDiff(row.grossAmount, matched.grossAmount)) {
      changedFields.push('ยอดตามบิล');
    }
    if (numDiff(row.whtAmount, matched.whtAmount)) {
      changedFields.push('หัก ณ ที่จ่าย');
    }
    if (numDiff(row.netAmount, matched.netAmount)) {
      changedFields.push('ยอดสุทธิ');
    }
    if (
      row.paymentRef.trim() &&
      normTextKey(row.paymentRef) !== normTextKey(matched.paymentRef)
    ) {
      changedFields.push('เลขที่อ้างอิง');
    }
    if (nextMethod !== matched.paymentMethod) {
      changedFields.push('ช่องทางจ่าย');
    }
    if (nextStatus !== matched.status) {
      changedFields.push('สถานะ');
    }
    if (row.remarks.trim() && normTextKey(row.remarks) !== normTextKey(matched.remarks)) {
      changedFields.push('หมายเหตุ');
    }

    if (changedFields.length === 0) {
      results.push({
        row,
        action: 'unchanged',
        existing: matched,
        changedFields: [],
      });
      continue;
    }

    results.push({
      row,
      action: 'updated',
      existing: matched,
      changedFields,
      merged: {
        vendorName: row.vendorName.trim() || matched.vendorName,
        vendorTaxId: row.vendorTaxId.trim() || matched.vendorTaxId,
        invoiceRef: matched.invoiceRef || row.invoiceRef,
        dueDate: nextDue,
        paymentDate: nextPayDate,
        grossAmount: nextGross,
        whtAmount: nextWht,
        netAmount: nextNet,
        paymentMethod: nextMethod,
        paymentRef: nextPayRef,
        status: nextStatus,
        remarks: nextRemarks,
      },
    });
  }

  return results;
}

export function exportDocIssuesExcel(
  issues: DocIssue[],
  period: string,
  companyName = 'บริษัท'
): void {
  const sheetRows = issues.map((it, idx) => ({
    ลำดับ: idx + 1,
    หัวข้อปัญหา: DOC_ISSUE_TYPE_META[it.issueType]?.label || it.issueType,
    ความเร่งด่วน: DOC_ISSUE_PRIORITY_META[it.priority]?.label || it.priority,
    สถานะ: DOC_ISSUE_STATUS_META[it.status]?.label || it.status,
    ผู้ส่งเอกสารที่ต้องติดตาม: it.docSender || '-',
    ชื่อผู้ขาย: it.vendorName,
    เลขที่ใบกำกับภาษี: it.invoiceNo || '-',
    'PO / GRN': it.poGrnRef || '-',
    เอกสารที่ขาด: it.missingDocs.join(', ') || '-',
    'มูลค่า (บาท)': roundMoney(it.amount),
    วันที่แจ้งปัญหา: it.reportedDate || '-',
    กำหนดติดตามผล: it.followUpDate || '-',
    วันที่ปิดเรื่อง: it.resolvedDate || '-',
    บันทึกล่าสุด: it.lastContactNote || '',
  }));

  const ws = XLSX.utils.json_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 7 },
    { wch: 44 },
    { wch: 12 },
    { wch: 16 },
    { wch: 24 },
    { wch: 34 },
    { wch: 18 },
    { wch: 20 },
    { wch: 30 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 42 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ติดตามปัญหาเอกสาร');
  const safeComp = companyName.replace(/[\\/:*?"<>|]/g, '').slice(0, 24).trim() || 'company';
  XLSX.writeFile(wb, `ติดตามปัญหาเอกสาร_${safeComp}_${period}.xlsx`);
}

