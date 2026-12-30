import React, { useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BillingTracker,
  PaymentMethod,
  PaymentStatus,
  SupplierPayment,
  TaxInvoice,
} from '../types/tax';
import {
  PAYMENT_METHOD_LABEL,
  PAYMENT_STATUS_META,
  roundMoney,
} from '../types/tax';
import {
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
} from '../lib/audit';
import type { ClassifiedPaymentImportRow, ParsedPaymentRow } from '../lib/excel';
import {
  classifyPaymentImportRows,
  downloadPaymentTemplate,
  exportPaymentSummaryExcel,
  parsePaymentExcelFile,
} from '../lib/excel';

interface PaymentsViewProps {
  ownerId: string;
  period: string;
  payments: SupplierPayment[];
  billings: BillingTracker[];
  invoices: TaxInvoice[];
  loading: boolean;
  onCreate: (
    data: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onBulkCreate: (
    items: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[]
  ) => Promise<void>;
  onSyncUpdatePending?: (
    creates: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[],
    updates: {
      id: string;
      patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
    }[]
  ) => Promise<void>;
  onBulkImportDelta: (
    creates: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[],
    updates: {
      id: string;
      patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
    }[],
    skippedCount: number
  ) => Promise<void>;
  onRecordPaid: (
    id: string,
    patch: Pick<
      SupplierPayment,
      | 'paymentDate'
      | 'whtAmount'
      | 'netAmount'
      | 'paymentMethod'
      | 'paymentRef'
      | 'status'
      | 'remarks'
    >
  ) => Promise<void>;
  onUpdateFull: (
    id: string,
    patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onLoadSample: () => Promise<void>;
  seeding: boolean;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  ownerId,
  period,
  payments,
  billings,
  invoices,
  loading,
  onCreate,
  onBulkCreate,
  onSyncUpdatePending,
  onBulkImportDelta,
  onRecordPaid,
  onUpdateFull,
  onDelete,
  onLoadSample,
  seeding,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);

  // Import Excel preview state
  const [importPreview, setImportPreview] = useState<{
    sheetName: string;
    rows: ParsedPaymentRow[];
  } | null>(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [applyUpdatesOnImport, setApplyUpdatesOnImport] = useState(true);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'changes'>('all');

  const classifiedImport: ClassifiedPaymentImportRow[] = useMemo(() => {
    if (!importPreview) return [];
    return classifyPaymentImportRows(importPreview.rows, payments);
  }, [importPreview, payments]);

  const importCounts = useMemo(() => {
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    for (const c of classifiedImport) {
      if (c.action === 'new') newCount++;
      else if (c.action === 'updated') updatedCount++;
      else unchangedCount++;
    }
    return { newCount, updatedCount, unchangedCount };
  }, [classifiedImport]);

  // Add / Edit modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<SupplierPayment | null>(null);
  const [saving, setSaving] = useState(false);
  const [formState, setFormState] = useState({
    vendorName: '',
    vendorTaxId: '',
    invoiceRef: '',
    dueDate: '',
    paymentDate: '',
    grossAmount: '',
    whtAmount: '0',
    netAmount: '',
    paymentMethod: 'transfer' as PaymentMethod,
    paymentRef: '',
    status: 'pending' as PaymentStatus,
    remarks: '',
  });

  // Quick Mark-Paid modal
  const [payingRow, setPayingRow] = useState<SupplierPayment | null>(null);
  const [payForm, setPayForm] = useState({
    paymentDate: getCurrentThaiDateStr(),
    whtAmount: '0',
    netAmount: '',
    paymentMethod: 'transfer' as PaymentMethod,
    paymentRef: '',
    status: 'paid' as PaymentStatus,
    remarks: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.vendorName.toLowerCase().includes(q) ||
        p.vendorTaxId.toLowerCase().includes(q) ||
        p.invoiceRef.toLowerCase().includes(q) ||
        p.paymentRef.toLowerCase().includes(q) ||
        p.paymentDate.toLowerCase().includes(q) ||
        p.remarks.toLowerCase().includes(q)
      );
    });
  }, [payments, statusFilter, search]);

  const summary = useMemo(() => {
    const active = payments.filter((p) => p.status !== 'cancelled');
    const totalPayable = roundMoney(active.reduce((s, p) => s + p.netAmount, 0));
    const totalGross = roundMoney(active.reduce((s, p) => s + p.grossAmount, 0));
    const totalWht = roundMoney(active.reduce((s, p) => s + p.whtAmount, 0));
    const paidRows = active.filter((p) => p.status === 'paid');
    const paidAmount = roundMoney(paidRows.reduce((s, p) => s + p.netAmount, 0));
    const pendingRows = active.filter((p) => p.status === 'pending' || p.status === 'partial');
    const pendingAmount = roundMoney(pendingRows.reduce((s, p) => s + p.netAmount, 0));
    return {
      totalPayable,
      totalGross,
      totalWht,
      paidCount: paidRows.length,
      pendingCount: pendingRows.length,
      totalCount: active.length,
      paidAmount,
      pendingAmount,
    };
  }, [payments]);

  // Paid amount grouped by payment date for daily payment chart
  const dailyChartData = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      if (p.status !== 'paid' && p.status !== 'partial') continue;
      const key = p.paymentDate.trim() || 'ไม่ระบุวันที่';
      map.set(key, roundMoney((map.get(key) || 0) + p.netAmount));
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, amount]) => ({ date, ยอดจ่าย: amount }));
  }, [payments]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const parsed = await parsePaymentExcelFile(file);
      if (parsed.rows.length === 0) {
        setImportError(
          'ไม่พบรายการจ่ายเงินในไฟล์ กรุณาตรวจสอบหัวตาราง (ควรมี ชื่อซัพพลายเออร์, ยอดตามบิล/ยอดจ่ายสุทธิ, วันที่จ่าย)'
        );
        return;
      }
      setApplyUpdatesOnImport(true);
      setPreviewFilter('all');
      setImportPreview(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? `อ่านไฟล์ไม่สำเร็จ: ${err.message}` : 'อ่านไฟล์ไม่สำเร็จ'
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const creates: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[] = [];
      const updates: {
        id: string;
        patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
      }[] = [];
      let skippedCount = 0;

      for (const item of classifiedImport) {
        if (item.action === 'new') {
          creates.push({
            ownerId,
            period,
            ...item.row,
          });
        } else if (item.action === 'updated' && applyUpdatesOnImport && item.existing && item.merged) {
          updates.push({
            id: item.existing.id,
            patch: item.merged,
          });
        } else {
          skippedCount++;
        }
      }

      if (creates.length > 0 || updates.length > 0) {
        await onBulkImportDelta(creates, updates, skippedCount);
      }
      setImportPreview(null);
    } finally {
      setImporting(false);
    }
  };

  const handleSyncFromSources = async () => {
    setSyncing(true);
    try {
      const paymentByKey = new Map<string, SupplierPayment>();
      for (const p of payments) {
        const key = p.vendorTaxId.replace(/\D/g, '') || p.vendorName.trim().toLowerCase();
        if (!paymentByKey.has(key)) paymentByKey.set(key, p);
      }
      const existingKeys = new Set(paymentByKey.keys());
      const toCreate: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[] = [];
      const toUpdate: {
        id: string;
        patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
      }[] = [];
      const [yr, mo] = period.split('-');
      const fallbackDue = `30/${mo || '12'}/${yr || '2569'}`;

      if (billings.length > 0) {
        for (const b of billings) {
          const key = b.vendorTaxId.replace(/\D/g, '') || b.vendorName.trim().toLowerCase();
          const amt = b.actualAmount > 0 ? b.actualAmount : b.forecastAmount;
          const refNote = b.billingSlipNo || b.invoiceRefNote;
          const existing = paymentByKey.get(key);
          if (existing) {
            // Only update strictly unpaid pending rows; never overwrite paid/partial/cancelled entries.
            if (
              onSyncUpdatePending &&
              existing.status === 'pending' &&
              !existing.paymentDate.trim() &&
              (Math.abs(roundMoney(existing.grossAmount) - roundMoney(amt)) > 0.01 ||
                existing.invoiceRef !== refNote)
            ) {
              const nextNet = roundMoney(amt - (existing.whtAmount || 0));
              toUpdate.push({
                id: existing.id,
                patch: {
                  vendorName: b.vendorName || existing.vendorName,
                  vendorTaxId: b.vendorTaxId || existing.vendorTaxId,
                  invoiceRef: refNote,
                  dueDate: b.expectedBillingDate || existing.dueDate || fallbackDue,
                  paymentDate: '',
                  grossAmount: amt,
                  whtAmount: existing.whtAmount || 0,
                  netAmount: Math.max(0, nextNet),
                  paymentMethod: existing.paymentMethod,
                  paymentRef: existing.paymentRef,
                  status: 'pending',
                  remarks:
                    b.billingMode === 'selected'
                      ? `ซิงก์จากวางบิล (เลือก ${(b.selectedInvoiceIds || []).length} ใบ${
                          (b.carryOverInvoiceCount || 0) > 0
                            ? ` · ข้ามงวด ${b.carryOverInvoiceCount} ใบ`
                            : ''
                        })`
                      : 'ดึงยอดรอจ่ายจากรายการติดตามวางบิล',
                },
              });
            }
            continue;
          }
          if (existingKeys.has(key)) continue;
          existingKeys.add(key);
          toCreate.push({
            ownerId,
            period,
            vendorName: b.vendorName,
            vendorTaxId: b.vendorTaxId,
            invoiceRef: refNote,
            dueDate: b.expectedBillingDate || fallbackDue,
            paymentDate: '',
            grossAmount: amt,
            whtAmount: 0,
            netAmount: amt,
            paymentMethod: 'transfer',
            paymentRef: '',
            status: 'pending',
            remarks:
              b.billingMode === 'selected'
                ? `ดึงยอดวางบิล (เลือก ${(b.selectedInvoiceIds || []).length} ใบ${
                    (b.carryOverInvoiceCount || 0) > 0
                      ? ` · ข้ามงวด ${b.carryOverInvoiceCount} ใบ`
                      : ''
                  })`
                : 'ดึงยอดรอจ่ายจากรายการติดตามวางบิล',
          });
        }
      } else {
        const grouped = new Map<
          string,
          { vendorName: string; vendorTaxId: string; total: number; refs: string[] }
        >();
        for (const inv of invoices) {
          const key = inv.vendorTaxId.replace(/\D/g, '') || inv.vendorName.trim().toLowerCase();
          if (existingKeys.has(key)) continue;
          const curr = grouped.get(key) || {
            vendorName: inv.vendorName,
            vendorTaxId: inv.vendorTaxId,
            total: 0,
            refs: [],
          };
          curr.total = roundMoney(curr.total + inv.totalAmount);
          if (curr.refs.length < 4) curr.refs.push(inv.invoiceNo);
          grouped.set(key, curr);
        }
        for (const g of grouped.values()) {
          toCreate.push({
            ownerId,
            period,
            vendorName: g.vendorName,
            vendorTaxId: g.vendorTaxId,
            invoiceRef: g.refs.join(', '),
            dueDate: fallbackDue,
            paymentDate: '',
            grossAmount: g.total,
            whtAmount: 0,
            netAmount: g.total,
            paymentMethod: 'transfer',
            paymentRef: '',
            status: 'pending',
            remarks: 'ดึงยอดรอจ่ายจากรายงานภาษีซื้อ',
          });
        }
      }

      if (onSyncUpdatePending) {
        await onSyncUpdatePending(toCreate, toUpdate);
      } else if (toCreate.length > 0) {
        await onBulkCreate(toCreate);
      }
    } finally {
      setSyncing(false);
    }
  };

  const openAddModal = () => {
    setEditingPayment(null);
    const [yr, mo] = period.split('-');
    setFormState({
      vendorName: '',
      vendorTaxId: '',
      invoiceRef: '',
      dueDate: `30/${mo || '12'}/${yr || '2569'}`,
      paymentDate: '',
      grossAmount: '',
      whtAmount: '0',
      netAmount: '',
      paymentMethod: 'transfer',
      paymentRef: '',
      status: 'pending',
      remarks: '',
    });
    setShowAddModal(true);
  };

  const openEditModal = (p: SupplierPayment) => {
    setEditingPayment(p);
    setFormState({
      vendorName: p.vendorName,
      vendorTaxId: p.vendorTaxId,
      invoiceRef: p.invoiceRef,
      dueDate: p.dueDate,
      paymentDate: p.paymentDate,
      grossAmount: String(p.grossAmount),
      whtAmount: String(p.whtAmount),
      netAmount: String(p.netAmount),
      paymentMethod: p.paymentMethod,
      paymentRef: p.paymentRef,
      status: p.status,
      remarks: p.remarks,
    });
    setShowAddModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.vendorName.trim()) return;
    setSaving(true);
    try {
      const gross = roundMoney(parseFloat(formState.grossAmount) || 0);
      const wht = roundMoney(parseFloat(formState.whtAmount) || 0);
      const net =
        formState.netAmount.trim() !== ''
          ? roundMoney(parseFloat(formState.netAmount) || 0)
          : roundMoney(gross - wht);

      if (editingPayment) {
        await onUpdateFull(editingPayment.id, {
          vendorName: formState.vendorName,
          vendorTaxId: formState.vendorTaxId,
          invoiceRef: formState.invoiceRef,
          dueDate: formState.dueDate,
          paymentDate: formState.paymentDate,
          grossAmount: gross,
          whtAmount: wht,
          netAmount: net,
          paymentMethod: formState.paymentMethod,
          paymentRef: formState.paymentRef,
          status: formState.status,
          remarks: formState.remarks,
        });
      } else {
        await onCreate({
          ownerId,
          period,
          vendorName: formState.vendorName,
          vendorTaxId: formState.vendorTaxId,
          invoiceRef: formState.invoiceRef,
          dueDate: formState.dueDate,
          paymentDate: formState.paymentDate,
          grossAmount: gross,
          whtAmount: wht,
          netAmount: net,
          paymentMethod: formState.paymentMethod,
          paymentRef: formState.paymentRef,
          status: formState.status,
          remarks: formState.remarks,
        });
      }
      setShowAddModal(false);
    } finally {
      setSaving(false);
    }
  };

  const openMarkPaidModal = (p: SupplierPayment) => {
    setPayingRow(p);
    setPayForm({
      paymentDate: p.paymentDate || getCurrentThaiDateStr(),
      whtAmount: String(p.whtAmount || 0),
      netAmount: String(p.netAmount || p.grossAmount),
      paymentMethod: p.paymentMethod,
      paymentRef: p.paymentRef || '',
      status: 'paid',
      remarks: p.remarks || '',
    });
  };

  const handleSavePaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingRow) return;
    setSaving(true);
    try {
      const wht = roundMoney(parseFloat(payForm.whtAmount) || 0);
      const net =
        payForm.netAmount.trim() !== ''
          ? roundMoney(parseFloat(payForm.netAmount) || 0)
          : roundMoney(payingRow.grossAmount - wht);
      await onRecordPaid(payingRow.id, {
        paymentDate: payForm.paymentDate,
        whtAmount: wht,
        netAmount: net,
        paymentMethod: payForm.paymentMethod,
        paymentRef: payForm.paymentRef,
        status: payForm.status,
        remarks: payForm.remarks,
      });
      setPayingRow(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            งวดประจำเดือน {formatPeriodLabel(period)} · ติดตามวันที่จ่าย ซัพพลายเออร์ที่จ่ายแล้ว และนำเข้าไฟล์การจ่าย
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            สรุปรายการจ่ายเงินซัพพลายเออร์
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={downloadPaymentTemplate}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            ดาวน์โหลดไฟล์ตัวอย่าง
          </button>
          <button
            type="button"
            disabled={(billings.length === 0 && invoices.length === 0) || syncing}
            onClick={handleSyncFromSources}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            ดึงยอดรอจ่าย
          </button>
          <button
            type="button"
            disabled={payments.length === 0}
            onClick={() => exportPaymentSummaryExcel(payments, period)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก Excel
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่มรายการ
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            อัปโหลดข้อมูลการจ่าย
          </button>
        </div>
      </div>

      {importError && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          <span>{importError}</span>
          <button
            type="button"
            onClick={() => setImportError('')}
            className="text-red-600 hover:text-red-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4-column flat KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดจ่ายสุทธิรวมทั้งหมด</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatMoney(summary.totalPayable)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ยอดตามบิล {formatMoney(summary.totalGross)} · WHT {formatMoney(summary.totalWht)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">จ่ายแล้ว</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
            {formatMoney(summary.paidAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {summary.paidCount} รายการที่ชำระครบแล้ว
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">คงเหลือรอจ่าย</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-700">
            {formatMoney(summary.pendingAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {summary.pendingCount} รายการที่ยังไม่จ่ายครบ
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ซัพพลายเออร์ที่จ่ายแล้ว</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#1e3a5f]">
            {summary.paidCount} / {summary.totalCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {summary.totalCount > 0
              ? `คิดเป็น ${Math.round((summary.paidCount / summary.totalCount) * 100)}%`
              : 'ยังไม่มีรายการ'}
          </p>
        </div>
      </div>

      {/* Daily payment chart */}
      {dailyChartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                สรุปยอดจ่ายเงินแยกตามวันที่จ่าย
              </h2>
              <p className="text-xs text-slate-500">ยอดจ่ายสุทธิที่บันทึกจ่ายแล้ว (บาท)</p>
            </div>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyChartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#475569' }}
                  tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  formatter={(v) => `${formatMoney(Number(v))} บาท`}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="ยอดจ่าย" fill="#15803d" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
          {(
            [
              ['all', 'ทั้งหมด'],
              ['paid', 'จ่ายแล้ว'],
              ['pending', 'รอจ่าย'],
              ['partial', 'จ่ายบางส่วน'],
              ['cancelled', 'ยกเลิก'],
            ] as ['all' | PaymentStatus, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาซัพพลายเออร์ วันที่จ่าย สลิป..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
          />
        </div>
      </div>

      {/* Main Payments Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">กำลังโหลดข้อมูลการจ่ายเงิน...</div>
        ) : payments.length === 0 ? (
          <div className="p-12 text-center">
            <Wallet className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              ยังไม่มีรายการจ่ายเงินในงวด {formatPeriodLabel(period)}
            </h3>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              อัปโหลดไฟล์ Excel รายการจ่ายเงินเพื่อบันทึกว่าซัพพลายเออร์ไหนจ่ายแล้ววันไหน หรือกดดึงยอดรอจ่ายจากรายการวางบิลและภาษีซื้อได้ทันที
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a]"
              >
                <Upload className="w-4 h-4" />
                อัปโหลดข้อมูลการจ่าย
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={onLoadSample}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                {seeding ? 'กำลังนำเข้า...' : 'โหลดตัวอย่างการจ่าย ธ.ค. 2569'}
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <tr>
                  <th className="py-3 pl-5 pr-2 min-w-[210px]">ซัพพลายเออร์ / อ้างอิง</th>
                  <th className="py-3 px-2 whitespace-nowrap">กำหนดจ่าย</th>
                  <th className="py-3 px-2 whitespace-nowrap">วันที่จ่ายจริง</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ยอดตามบิล</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">หัก ณ ที่จ่าย</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ยอดจ่ายสุทธิ</th>
                  <th className="py-3 px-2 whitespace-nowrap">ช่องทาง / อ้างอิง</th>
                  <th className="py-3 px-2 whitespace-nowrap">สถานะ</th>
                  <th className="py-3 pl-2 pr-5 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => {
                  const meta = PAYMENT_STATUS_META[p.status];
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-2 max-w-[260px]">
                        <div className="font-medium text-slate-900">{p.vendorName}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {p.vendorTaxId || '-'} · {p.invoiceRef || 'ไม่มีเลขอ้างอิง'}
                        </div>
                        {p.remarks && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{p.remarks}</div>
                        )}
                      </td>
                      <td className="py-3 px-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {p.dueDate || '-'}
                      </td>
                      <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap">
                        {p.paymentDate ? (
                          <span className="font-semibold text-emerald-700">{p.paymentDate}</span>
                        ) : (
                          <span className="text-slate-400">ยังไม่จ่าย</span>
                        )}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(p.grossAmount)}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {p.whtAmount > 0 ? formatMoney(p.whtAmount) : '-'}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatMoney(p.netAmount)}
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap text-slate-700">
                        <div>{PAYMENT_METHOD_LABEL[p.paymentMethod]}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {p.paymentRef || '-'}
                        </div>
                      </td>
                      <td className={`py-3 px-2 font-medium whitespace-nowrap ${meta.textClass}`}>
                        {meta.label}
                      </td>
                      <td className="py-3 pl-2 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {p.status !== 'paid' && p.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => openMarkPaidModal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-300 bg-emerald-50 rounded-md hover:bg-emerald-100"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              บันทึกจ่ายแล้ว
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                            title="แก้ไขรายการ"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(p.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50"
                            title="ลบรายการ"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-500">
                      ไม่พบรายการที่ตรงกับเงื่อนไขการค้นหา
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Excel Payment Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  ตรวจสอบข้อมูลการจ่ายก่อนนำเข้า
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  ชีต: {importPreview.sheetName} · พบ {importPreview.rows.length} รายการ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                <span className="font-medium text-emerald-700">
                  ใหม่ {importCounts.newCount} รายการ
                </span>
                <span className="font-medium text-blue-700">
                  มีอัปเดต {importCounts.updatedCount} รายการ
                </span>
                <span className="text-slate-500">
                  ซ้ำเหมือนเดิม (ข้ามอัตโนมัติ) {importCounts.unchangedCount} รายการ
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {importCounts.updatedCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={applyUpdatesOnImport}
                      onChange={(e) => setApplyUpdatesOnImport(e.target.checked)}
                      className="rounded border-slate-300 text-[#1e3a5f]"
                    />
                    <span>อัปเดตรายการเดิมที่มีข้อมูลเปลี่ยน</span>
                  </label>
                )}
                {(importCounts.newCount > 0 || importCounts.updatedCount > 0) &&
                  importCounts.unchangedCount > 0 && (
                    <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-md">
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('all')}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          previewFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        ทั้งหมด
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('changes')}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          previewFilter === 'changes'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        เฉพาะที่มีเพิ่ม/อัปเดต
                      </button>
                    </div>
                  )}
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4">
              {(() => {
                const visibleRows =
                  previewFilter === 'changes'
                    ? classifiedImport.filter((c) => c.action !== 'unchanged')
                    : classifiedImport;
                return (
                  <>
                    <table className="w-full text-xs text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-2 whitespace-nowrap">การดำเนินการ</th>
                          <th className="py-2 px-2">ซัพพลายเออร์</th>
                          <th className="py-2 px-2">วันที่จ่าย</th>
                          <th className="py-2 px-2">อ้างอิง</th>
                          <th className="py-2 px-2 text-right">ยอดตามบิล</th>
                          <th className="py-2 px-2 text-right">สุทธิ</th>
                          <th className="py-2 px-2">รายละเอียด</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleRows.slice(0, 80).map((item, i) => {
                          const r = item.row;
                          const muted =
                            item.action === 'unchanged' ||
                            (item.action === 'updated' && !applyUpdatesOnImport);
                          return (
                            <tr key={i} className={muted ? 'opacity-50 bg-slate-50/40' : ''}>
                              <td className="py-2 px-2 whitespace-nowrap font-medium">
                                {item.action === 'new' && (
                                  <span className="text-emerald-700">เพิ่มใหม่</span>
                                )}
                                {item.action === 'updated' && (
                                  <span
                                    className={
                                      applyUpdatesOnImport ? 'text-blue-700' : 'text-slate-500'
                                    }
                                  >
                                    {applyUpdatesOnImport ? 'อัปเดตเดิม' : 'ข้ามอัปเดต'}
                                  </span>
                                )}
                                {item.action === 'unchanged' && (
                                  <span className="text-slate-500">ซ้ำ (ข้าม)</span>
                                )}
                              </td>
                              <td className="py-2 px-2">{r.vendorName}</td>
                              <td className="py-2 px-2 font-mono whitespace-nowrap">
                                {r.paymentDate || '-'}
                              </td>
                              <td className="py-2 px-2 font-mono">
                                {r.paymentRef || r.invoiceRef || '-'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {formatMoney(r.grossAmount)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums font-medium">
                                {formatMoney(r.netAmount)}
                              </td>
                              <td className="py-2 px-2">
                                {item.action === 'updated' ? (
                                  <span className="text-blue-700">
                                    เปลี่ยน: {item.changedFields.join(', ')}
                                  </span>
                                ) : item.action === 'unchanged' ? (
                                  <span className="text-slate-500">
                                    {item.changedFields.length > 0
                                      ? item.changedFields.join(', ')
                                      : 'ข้อมูลเหมือนเดิม'}
                                  </span>
                                ) : (
                                  <span
                                    className={`font-medium ${PAYMENT_STATUS_META[r.status].textClass}`}
                                  >
                                    {PAYMENT_STATUS_META[r.status].label}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {visibleRows.length === 0 && (
                      <p className="text-xs text-slate-500 py-8 text-center">
                        ไม่พบรายการใหม่หรือรายการที่มีการเปลี่ยนแปลงจากข้อมูลที่มีอยู่แล้ว
                      </p>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 tabular-nums">
                {importCounts.newCount +
                  (applyUpdatesOnImport ? importCounts.updatedCount : 0) ===
                0 ? (
                  <span className="text-slate-500">
                    ข้อมูลในไฟล์ตรงกับในระบบทั้งหมด ไม่มีรายการที่ต้องเพิ่มหรืออัปเดต
                  </span>
                ) : (
                  <>
                    ที่จะบันทึกจริง:{' '}
                    <strong className="text-emerald-700">
                      เพิ่มใหม่ {importCounts.newCount}
                    </strong>
                    {applyUpdatesOnImport && importCounts.updatedCount > 0 && (
                      <>
                        {' · '}
                        <strong className="text-blue-700">
                          อัปเดต {importCounts.updatedCount}
                        </strong>
                      </>
                    )}
                    {importCounts.unchangedCount > 0 && (
                      <>
                        {' · '}
                        <span className="text-slate-500">
                          ข้ามซ้ำ {importCounts.unchangedCount}
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImportPreview(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={
                    importing ||
                    importCounts.newCount +
                      (applyUpdatesOnImport ? importCounts.updatedCount : 0) ===
                      0
                  }
                  onClick={handleConfirmImport}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
                >
                  {importing
                    ? 'กำลังนำเข้า...'
                    : (() => {
                        const up = applyUpdatesOnImport ? importCounts.updatedCount : 0;
                        if (importCounts.newCount === 0 && up === 0) {
                          return 'ไม่มีรายการใหม่/อัปเดต';
                        }
                        if (up === 0) return `นำเข้า ${importCounts.newCount} รายการใหม่`;
                        if (importCounts.newCount === 0) return `อัปเดต ${up} รายการ`;
                        return `เพิ่มใหม่ ${importCounts.newCount} / อัปเดต ${up} รายการ`;
                      })()}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Mark Paid Modal */}
      {payingRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePaid}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  บันทึกการจ่ายเงินซัพพลายเออร์
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xs">
                  {payingRow.vendorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingRow(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                <span className="text-slate-600">ยอดตามบิล</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatMoney(payingRow.grossAmount)} บ.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">วันที่จ่ายจริง *</label>
                  <input
                    type="text"
                    required
                    value={payForm.paymentDate}
                    onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">สถานะ</label>
                  <select
                    value={payForm.status}
                    onChange={(e) =>
                      setPayForm((f) => ({ ...f, status: e.target.value as PaymentStatus }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="paid">จ่ายแล้ว</option>
                    <option value="partial">จ่ายบางส่วน</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">หัก ณ ที่จ่าย (บ.)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={payForm.whtAmount}
                    onChange={(e) => {
                      const wStr = e.target.value;
                      const wNum = parseFloat(wStr) || 0;
                      setPayForm((f) => ({
                        ...f,
                        whtAmount: wStr,
                        netAmount: String(roundMoney(payingRow.grossAmount - wNum)),
                      }));
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ยอดจ่ายสุทธิ (บ.) *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={payForm.netAmount}
                    onChange={(e) => setPayForm((f) => ({ ...f, netAmount: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ช่องทางการจ่าย</label>
                  <select
                    value={payForm.paymentMethod}
                    onChange={(e) =>
                      setPayForm((f) => ({
                        ...f,
                        paymentMethod: e.target.value as PaymentMethod,
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="transfer">โอนเงิน</option>
                    <option value="cheque">เช็ค</option>
                    <option value="cash">เงินสด</option>
                    <option value="other">อื่น ๆ</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">เลขที่สลิป / เช็ค</label>
                  <input
                    type="text"
                    value={payForm.paymentRef}
                    onChange={(e) => setPayForm((f) => ({ ...f, paymentRef: e.target.value }))}
                    placeholder="KBIZ-261224-001"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">หมายเหตุ</label>
                <input
                  type="text"
                  value={payForm.remarks}
                  onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayingRow(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50"
              >
                {saving ? 'กำลังบันทึก...' : 'ยืนยันจ่ายแล้ว'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Payment Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForm}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingPayment ? 'แก้ไขรายการจ่ายเงิน' : 'เพิ่มรายการจ่ายเงินซัพพลายเออร์'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">ชื่อซัพพลายเออร์ *</label>
                <input
                  type="text"
                  required
                  value={formState.vendorName}
                  onChange={(e) => setFormState((f) => ({ ...f, vendorName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขประจำตัวผู้เสียภาษี</label>
                <input
                  type="text"
                  value={formState.vendorTaxId}
                  onChange={(e) => setFormState((f) => ({ ...f, vendorTaxId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">อ้างอิงใบกำกับ / ใบวางบิล</label>
                <input
                  type="text"
                  value={formState.invoiceRef}
                  onChange={(e) => setFormState((f) => ({ ...f, invoiceRef: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">กำหนดจ่าย</label>
                <input
                  type="text"
                  value={formState.dueDate}
                  onChange={(e) => setFormState((f) => ({ ...f, dueDate: e.target.value }))}
                  placeholder="30/12/2569"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">วันที่จ่ายจริง (ถ้าจ่ายแล้ว)</label>
                <input
                  type="text"
                  value={formState.paymentDate}
                  onChange={(e) => setFormState((f) => ({ ...f, paymentDate: e.target.value }))}
                  placeholder="24/12/2569"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">ยอดตามบิล (บ.) *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={formState.grossAmount}
                  onChange={(e) => {
                    const gStr = e.target.value;
                    const gNum = parseFloat(gStr) || 0;
                    const wNum = parseFloat(formState.whtAmount) || 0;
                    setFormState((f) => ({
                      ...f,
                      grossAmount: gStr,
                      netAmount: gStr === '' ? '' : String(roundMoney(gNum - wNum)),
                    }));
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">หัก ณ ที่จ่าย (บ.)</label>
                <input
                  type="number"
                  step="0.01"
                  value={formState.whtAmount}
                  onChange={(e) => {
                    const wStr = e.target.value;
                    const gNum = parseFloat(formState.grossAmount) || 0;
                    const wNum = parseFloat(wStr) || 0;
                    setFormState((f) => ({
                      ...f,
                      whtAmount: wStr,
                      netAmount: String(roundMoney(gNum - wNum)),
                    }));
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">ยอดจ่ายสุทธิ (บ.)</label>
                <input
                  type="number"
                  step="0.01"
                  value={formState.netAmount}
                  onChange={(e) => setFormState((f) => ({ ...f, netAmount: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">สถานะการจ่าย</label>
                <select
                  value={formState.status}
                  onChange={(e) =>
                    setFormState((f) => ({ ...f, status: e.target.value as PaymentStatus }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="pending">รอจ่าย</option>
                  <option value="paid">จ่ายแล้ว</option>
                  <option value="partial">จ่ายบางส่วน</option>
                  <option value="cancelled">ยกเลิก</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">ช่องทางการจ่าย</label>
                <select
                  value={formState.paymentMethod}
                  onChange={(e) =>
                    setFormState((f) => ({
                      ...f,
                      paymentMethod: e.target.value as PaymentMethod,
                    }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="transfer">โอนเงิน</option>
                  <option value="cheque">เช็ค</option>
                  <option value="cash">เงินสด</option>
                  <option value="other">อื่น ๆ</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขที่สลิป / เช็ค / อ้างอิง</label>
                <input
                  type="text"
                  value={formState.paymentRef}
                  onChange={(e) => setFormState((f) => ({ ...f, paymentRef: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">หมายเหตุ</label>
                <input
                  type="text"
                  value={formState.remarks}
                  onChange={(e) => setFormState((f) => ({ ...f, remarks: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึกรายการ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
