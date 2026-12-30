import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { TaxInvoice, VerifyStatus } from '../types/tax';
import { VERIFY_STATUS_META, roundMoney } from '../types/tax';
import {
  compareInvoicesByDate,
  computeAuditFlags,
  deriveWeekNo,
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
} from '../lib/audit';
import type {
  ClassifiedTaxImportRow,
  ExportCompanyMeta,
  ExcelParseResult,
  SavedExcelLayout,
} from '../lib/excel';
import {
  classifyTaxImportRows,
  downloadExcelTemplate,
  exportOfficialTaxReportExcel,
  exportTaxSummaryExcel,
  exportUploadedFormatTaxExcel,
  loadUploadedExcelLayout,
  parseTaxExcelFile,
  saveUploadedExcelLayout,
} from '../lib/excel';

interface TaxVerificationViewProps {
  ownerId: string;
  companyId: string;
  companyMeta: ExportCompanyMeta;
  period: string;
  vatRate: number;
  invoices: TaxInvoice[];
  loading: boolean;
  onCreateInvoice: (
    data: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onBulkImport: (
    creates: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[],
    updates: {
      id: string;
      patch: Omit<
        TaxInvoice,
        'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
      >;
    }[],
    skippedCount: number
  ) => Promise<void>;
  onQuickUpdate: (
    id: string,
    patch: Pick<
      TaxInvoice,
      | 'hasPhysicalDoc'
      | 'hasGrnDoc'
      | 'verifyStatus'
      | 'auditFlags'
      | 'weekNo'
      | 'poGrnRef'
      | 'billingNoteDate'
      | 'remarks'
    > &
      Partial<Pick<TaxInvoice, 'hasBillingSlipReceived' | 'billingSlipHandedOver'>>
  ) => Promise<void>;
  onFullUpdate: (
    id: string,
    patch: Omit<
      TaxInvoice,
      'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
    >
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDeleteAll?: () => Promise<void>;
  onReplaceAll?: (
    items: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[]
  ) => Promise<void>;
  workspaceLabel?: string;
  onResequence?: () => Promise<void>;
  onStartHandoverWithSelected: (invoiceIds: string[]) => void;
  onLoadSample: () => Promise<void>;
  seeding: boolean;
}

const ATTACHED_DEC_2569_CSV_URL =
  '/assets/aistudio/___________________________________________8e962b47.csv';
const ATTACHED_DEC_2569_COUNT = 170;
const ATTACHED_DEC_2569_BASE = 4234636.15;

type StatusFilter =
  | 'all'
  | VerifyStatus
  | 'flagged'
  | 'billing_received'
  | 'billing_handed_over';

export const TaxVerificationView: React.FC<TaxVerificationViewProps> = ({
  ownerId,
  companyId,
  companyMeta,
  period,
  vatRate,
  invoices,
  loading,
  onCreateInvoice,
  onBulkImport,
  onQuickUpdate,
  onFullUpdate,
  onDelete,
  onDeleteAll,
  onReplaceAll,
  workspaceLabel,
  onResequence,
  onStartHandoverWithSelected,
  onLoadSample,
  seeding,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [weekFilter, setWeekFilter] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [resequencing, setResequencing] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [savedLayout, setSavedLayout] = useState<SavedExcelLayout | null>(() =>
    loadUploadedExcelLayout(companyId)
  );
  const [uploadedFileName, setUploadedFileName] = useState('');

  // Keep saved Excel layout & selection synced when switching companies
  React.useEffect(() => {
    setSavedLayout(loadUploadedExcelLayout(companyId));
    setSelectedIds(new Set());
    setShowExportMenu(false);
  }, [companyId]);

  React.useEffect(() => {
    if (!showExportMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showExportMenu]);

  // Import preview state
  const [importPreview, setImportPreview] = useState<ExcelParseResult | null>(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [applyUpdatesOnImport, setApplyUpdatesOnImport] = useState(true);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'changes'>('all');
  const [loadingAttachedCsv, setLoadingAttachedCsv] = useState(false);
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);

  const classifiedImport: ClassifiedTaxImportRow[] = useMemo(() => {
    if (!importPreview) return [];
    return classifyTaxImportRows(importPreview.rows, invoices, vatRate);
  }, [importPreview, invoices, vatRate]);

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

  // Add / Edit modal state
  const [editingRow, setEditingRow] = useState<TaxInvoice | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [savingRow, setSavingRow] = useState(false);
  const [formState, setFormState] = useState({
    seqNo: 1,
    invoiceDate: getCurrentThaiDateStr(),
    weekNo: 1,
    invoiceNo: '',
    vendorName: '',
    vendorTaxId: '',
    branch: 'สำนักงานใหญ่',
    baseAmount: '',
    vatAmount: '',
    totalAmount: '',
    poGrnRef: '',
    hasPhysicalDoc: false,
    hasGrnDoc: false,
    hasBillingSlipReceived: false,
    billingSlipHandedOver: false,
    verifyStatus: 'pending' as VerifyStatus,
    billingNoteDate: '',
    remarks: '',
  });

  // Duplicate key count across existing period invoices
  const dupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of invoices) {
      const key = `${inv.vendorTaxId.replace(/\D/g, '')}__${inv.invoiceNo
        .trim()
        .toLowerCase()}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [invoices]);

  // Always order invoices chronologically by date (oldest -> newest) with continuous 1..N sequence
  const sortedInvoices = useMemo(
    () => [...invoices].sort(compareInvoicesByDate),
    [invoices]
  );

  const autoSeqMap = useMemo(() => {
    const map = new Map<string, number>();
    sortedInvoices.forEach((inv, idx) => {
      map.set(inv.id, idx + 1);
    });
    return map;
  }, [sortedInvoices]);

  const needsResequence = useMemo(
    () => sortedInvoices.some((inv, idx) => inv.seqNo !== idx + 1),
    [sortedInvoices]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedInvoices.filter((inv) => {
      if (weekFilter !== 'all' && inv.weekNo !== weekFilter) return false;
      if (statusFilter === 'flagged') {
        if (inv.auditFlags.length === 0 && inv.verifyStatus !== 'issue') return false;
      } else if (statusFilter === 'billing_received') {
        if (!inv.hasBillingSlipReceived) return false;
      } else if (statusFilter === 'billing_handed_over') {
        if (!inv.billingSlipHandedOver) return false;
      } else if (statusFilter !== 'all' && inv.verifyStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.vendorName.toLowerCase().includes(q) ||
        inv.vendorTaxId.toLowerCase().includes(q) ||
        inv.poGrnRef.toLowerCase().includes(q) ||
        inv.remarks.toLowerCase().includes(q)
      );
    });
  }, [sortedInvoices, search, weekFilter, statusFilter]);

  const filteredTotals = useMemo(() => {
    return {
      base: roundMoney(filtered.reduce((s, r) => s + r.baseAmount, 0)),
      vat: roundMoney(filtered.reduce((s, r) => s + r.vatAmount, 0)),
      total: roundMoney(filtered.reduce((s, r) => s + r.totalAmount, 0)),
    };
  }, [filtered]);

  const allTotals = useMemo(() => {
    return {
      base: roundMoney(invoices.reduce((s, r) => s + r.baseAmount, 0)),
      vat: roundMoney(invoices.reduce((s, r) => s + r.vatAmount, 0)),
      total: roundMoney(invoices.reduce((s, r) => s + r.totalAmount, 0)),
    };
  }, [invoices]);

  const importPreviewTotals = useMemo(() => {
    if (!importPreview) return { base: 0, vat: 0, total: 0 };
    return {
      base: roundMoney(importPreview.rows.reduce((s, r) => s + r.baseAmount, 0)),
      vat: roundMoney(importPreview.rows.reduce((s, r) => s + r.vatAmount, 0)),
      total: roundMoney(importPreview.rows.reduce((s, r) => s + r.totalAmount, 0)),
    };
  }, [importPreview]);

  const showAttachedCsvBanner =
    period === '2569-12' &&
    Boolean(onReplaceAll) &&
    (invoices.length !== ATTACHED_DEC_2569_COUNT ||
      Math.abs(allTotals.base - ATTACHED_DEC_2569_BASE) > 0.01);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const selectable = filtered.filter((r) => !r.handoverBatchId).map((r) => r.id);
    if (selectable.length === 0) return;
    const allSelected = selectable.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        selectable.forEach((id) => next.delete(id));
      } else {
        selectable.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const parsed = await parseTaxExcelFile(file, vatRate);
      if (parsed.rows.length === 0) {
        setImportError(
          'ไม่พบรายการใบกำกับภาษีในไฟล์ กรุณาตรวจสอบหัวตาราง (ควรมี เลขที่ใบกำกับภาษี, ชื่อผู้ขาย, มูลค่าสินค้า, ภาษีซื้อ)'
        );
        return;
      }
      setUploadedFileName(file.name);
      setImportMode('merge');
      setApplyUpdatesOnImport(true);
      setPreviewFilter('all');
      setImportPreview(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? `ไม่สามารถอ่านไฟล์ได้: ${err.message}` : 'ไม่สามารถอ่านไฟล์ได้'
      );
    }
  };

  const handleLoadAttachedCsvForReplace = async () => {
    setImportError('');
    setLoadingAttachedCsv(true);
    try {
      const res = await fetch(ATTACHED_DEC_2569_CSV_URL);
      if (!res.ok) {
        throw new Error('ไม่พบไฟล์ CSV ที่แนบไว้');
      }
      const csvText = await res.text();
      const file = new File([csvText], 'รายงานภาษีซื้อ_ธันวาคม_2569.csv', {
        type: 'text/csv;charset=utf-8',
      });
      const parsed = await parseTaxExcelFile(file, vatRate);
      if (parsed.rows.length === 0) {
        throw new Error('ไม่พบรายการใบกำกับภาษีในไฟล์ CSV ที่แนบ');
      }
      setUploadedFileName(file.name);
      setImportMode('replace');
      setApplyUpdatesOnImport(true);
      setPreviewFilter('all');
      setImportPreview(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? `ไม่สามารถโหลดไฟล์ที่แนบได้: ${err.message}` : 'ไม่สามารถโหลดไฟล์ที่แนบได้'
      );
    } finally {
      setLoadingAttachedCsv(false);
    }
  };

  const buildInvoiceCreateFromParsed = (
    r: ExcelParseResult['rows'][number],
    seqFallback: number
  ): Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'> => ({
    ownerId,
    companyId,
    period,
    seqNo: r.seqNo > 0 ? r.seqNo : seqFallback,
    invoiceDate: r.invoiceDate,
    weekNo: r.weekNo,
    invoiceNo: r.invoiceNo,
    vendorName: r.vendorName,
    vendorTaxId: r.vendorTaxId,
    branch: r.branch,
    baseAmount: r.baseAmount,
    vatAmount: r.vatAmount,
    totalAmount: r.totalAmount,
    poGrnRef: r.poGrnRef,
    hasPhysicalDoc: r.hasPhysicalDoc,
    hasGrnDoc: r.hasGrnDoc,
    verifyStatus: (r.auditFlags.some((f) => f.includes('แก้ไข') || f.includes('คลาดเคลื่อน'))
      ? 'issue'
      : r.hasPhysicalDoc && r.hasGrnDoc && r.auditFlags.length === 0
      ? 'verified'
      : 'pending') as VerifyStatus,
    auditFlags: r.auditFlags,
    handoverBatchId: '',
    billingNoteDate: r.billingNoteDate,
    remarks: r.remarks,
  });

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      if (importMode === 'replace' && onReplaceAll) {
        const creates = importPreview.rows.map((r, idx) =>
          buildInvoiceCreateFromParsed(r, idx + 1)
        );
        await onReplaceAll(creates);
      } else {
        const existingSeqMax = invoices.reduce((m, r) => Math.max(m, r.seqNo), 0);
        let nextSeqCursor = existingSeqMax + 1;

        const creates: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[] = [];
        const updates: {
          id: string;
          patch: Omit<
            TaxInvoice,
            'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
          >;
        }[] = [];
        let skippedCount = 0;

        for (const item of classifiedImport) {
          if (item.action === 'new') {
            creates.push(buildInvoiceCreateFromParsed(item.row, nextSeqCursor++));
          } else if (
            item.action === 'updated' &&
            applyUpdatesOnImport &&
            item.existing &&
            item.merged
          ) {
            updates.push({
              id: item.existing.id,
              patch: item.merged,
            });
          } else {
            skippedCount++;
          }
        }

        if (creates.length > 0 || updates.length > 0) {
          await onBulkImport(creates, updates, skippedCount);
        }
      }

      if (importPreview.rawHeaders.length > 0) {
        const layout: SavedExcelLayout = {
          companyId,
          fileName: uploadedFileName || 'ไฟล์ Excel ที่นำเข้า',
          headers: importPreview.rawHeaders,
          columnFields: importPreview.columnFields,
          savedAt: new Date().toISOString(),
        };
        saveUploadedExcelLayout(layout);
        setSavedLayout(layout);
      }
      setImportPreview(null);
      setUploadedFileName('');
      setSelectedIds(new Set());
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmDeleteAll = async () => {
    if (!onDeleteAll) return;
    setDeletingAll(true);
    try {
      await onDeleteAll();
      setSelectedIds(new Set());
      setShowDeleteAllModal(false);
    } finally {
      setDeletingAll(false);
    }
  };

  const handleToggleCheck = async (
    inv: TaxInvoice,
    field:
      | 'hasPhysicalDoc'
      | 'hasGrnDoc'
      | 'hasBillingSlipReceived'
      | 'billingSlipHandedOver'
  ) => {
    const nextPhysical = field === 'hasPhysicalDoc' ? !inv.hasPhysicalDoc : inv.hasPhysicalDoc;
    const nextGrn = field === 'hasGrnDoc' ? !inv.hasGrnDoc : inv.hasGrnDoc;
    let nextBillingRecv =
      field === 'hasBillingSlipReceived'
        ? !inv.hasBillingSlipReceived
        : Boolean(inv.hasBillingSlipReceived);
    let nextBillingSent =
      field === 'billingSlipHandedOver'
        ? !inv.billingSlipHandedOver
        : Boolean(inv.billingSlipHandedOver);

    if (field === 'hasBillingSlipReceived' && !nextBillingRecv) {
      nextBillingSent = false;
    } else if (field === 'billingSlipHandedOver' && nextBillingSent) {
      nextBillingRecv = true;
    }

    let nextStatus = inv.verifyStatus;
    if (inv.verifyStatus !== 'handed_over' && inv.verifyStatus !== 'issue') {
      nextStatus = nextPhysical && nextGrn ? 'verified' : 'pending';
    }
    await onQuickUpdate(inv.id, {
      hasPhysicalDoc: nextPhysical,
      hasGrnDoc: nextGrn,
      hasBillingSlipReceived: nextBillingRecv,
      billingSlipHandedOver: nextBillingSent,
      verifyStatus: nextStatus,
      auditFlags: inv.auditFlags,
      weekNo: inv.weekNo,
      poGrnRef: inv.poGrnRef,
      billingNoteDate: inv.billingNoteDate,
      remarks: inv.remarks,
    });
  };

  const handleStatusChange = async (inv: TaxInvoice, newStatus: VerifyStatus) => {
    await onQuickUpdate(inv.id, {
      hasPhysicalDoc: inv.hasPhysicalDoc,
      hasGrnDoc: inv.hasGrnDoc,
      hasBillingSlipReceived: Boolean(inv.hasBillingSlipReceived),
      billingSlipHandedOver: Boolean(inv.billingSlipHandedOver),
      verifyStatus: newStatus,
      auditFlags: inv.auditFlags,
      weekNo: inv.weekNo,
      poGrnRef: inv.poGrnRef,
      billingNoteDate: inv.billingNoteDate,
      remarks: inv.remarks,
    });
  };

  const handleBulkVerify = async () => {
    const targets = invoices.filter((r) => selectedIds.has(r.id) && r.verifyStatus !== 'handed_over');
    for (const inv of targets) {
      await onQuickUpdate(inv.id, {
        hasPhysicalDoc: true,
        hasGrnDoc: true,
        hasBillingSlipReceived: Boolean(inv.hasBillingSlipReceived),
        billingSlipHandedOver: Boolean(inv.billingSlipHandedOver),
        verifyStatus: 'verified',
        auditFlags: inv.auditFlags,
        weekNo: inv.weekNo,
        poGrnRef: inv.poGrnRef,
        billingNoteDate: inv.billingNoteDate,
        remarks: inv.remarks,
      });
    }
    setSelectedIds(new Set());
  };

  const handleBulkBillingFlag = async (stage: 'received' | 'handed_over') => {
    const targets = invoices.filter((r) => selectedIds.has(r.id));
    for (const inv of targets) {
      await onQuickUpdate(inv.id, {
        hasPhysicalDoc: inv.hasPhysicalDoc,
        hasGrnDoc: inv.hasGrnDoc,
        hasBillingSlipReceived: true,
        billingSlipHandedOver:
          stage === 'handed_over' ? true : Boolean(inv.billingSlipHandedOver),
        verifyStatus: inv.verifyStatus,
        auditFlags: inv.auditFlags,
        weekNo: inv.weekNo,
        poGrnRef: inv.poGrnRef,
        billingNoteDate: inv.billingNoteDate,
        remarks: inv.remarks,
      });
    }
    setSelectedIds(new Set());
  };

  const openAddModal = () => {
    setEditingRow(null);
    const nextSeq = invoices.reduce((m, r) => Math.max(m, r.seqNo), 0) + 1;
    setFormState({
      seqNo: nextSeq,
      invoiceDate: getCurrentThaiDateStr(),
      weekNo: weekFilter === 'all' ? 1 : weekFilter,
      invoiceNo: '',
      vendorName: '',
      vendorTaxId: '',
      branch: 'สำนักงานใหญ่',
      baseAmount: '',
      vatAmount: '',
      totalAmount: '',
      poGrnRef: '',
      hasPhysicalDoc: true,
      hasGrnDoc: true,
      hasBillingSlipReceived: false,
      billingSlipHandedOver: false,
      verifyStatus: 'pending',
      billingNoteDate: '',
      remarks: '',
    });
    setShowAddModal(true);
  };

  const openEditModal = (inv: TaxInvoice) => {
    setEditingRow(inv);
    setFormState({
      seqNo: inv.seqNo,
      invoiceDate: inv.invoiceDate,
      weekNo: inv.weekNo,
      invoiceNo: inv.invoiceNo,
      vendorName: inv.vendorName,
      vendorTaxId: inv.vendorTaxId,
      branch: inv.branch,
      baseAmount: String(inv.baseAmount),
      vatAmount: String(inv.vatAmount),
      totalAmount: String(inv.totalAmount),
      poGrnRef: inv.poGrnRef,
      hasPhysicalDoc: inv.hasPhysicalDoc,
      hasGrnDoc: inv.hasGrnDoc,
      hasBillingSlipReceived: Boolean(inv.hasBillingSlipReceived),
      billingSlipHandedOver: Boolean(inv.billingSlipHandedOver),
      verifyStatus: inv.verifyStatus,
      billingNoteDate: inv.billingNoteDate,
      remarks: inv.remarks,
    });
    setShowAddModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.invoiceNo.trim() || !formState.vendorName.trim()) return;
    setSavingRow(true);
    try {
      const base = roundMoney(parseFloat(formState.baseAmount) || 0);
      const vat =
        formState.vatAmount.trim() !== ''
          ? roundMoney(parseFloat(formState.vatAmount) || 0)
          : roundMoney((base * vatRate) / 100);
      const total =
        formState.totalAmount.trim() !== ''
          ? roundMoney(parseFloat(formState.totalAmount) || 0)
          : roundMoney(base + vat);

      const flags = computeAuditFlags(
        {
          invoiceNo: formState.invoiceNo,
          vendorTaxId: formState.vendorTaxId,
          baseAmount: base,
          vatAmount: vat,
          totalAmount: total,
          poGrnRef: formState.poGrnRef,
          remarks: formState.remarks,
        },
        dupCounts,
        vatRate
      );

      if (editingRow) {
        await onFullUpdate(editingRow.id, {
          seqNo: Number(formState.seqNo) || editingRow.seqNo,
          invoiceDate: formState.invoiceDate,
          weekNo: Number(formState.weekNo) || deriveWeekNo(formState.invoiceDate),
          invoiceNo: formState.invoiceNo,
          vendorName: formState.vendorName,
          vendorTaxId: formState.vendorTaxId,
          branch: formState.branch,
          baseAmount: base,
          vatAmount: vat,
          totalAmount: total,
          poGrnRef: formState.poGrnRef,
          hasPhysicalDoc: formState.hasPhysicalDoc,
          hasGrnDoc: formState.hasGrnDoc,
          hasBillingSlipReceived: formState.hasBillingSlipReceived,
          billingSlipHandedOver: formState.billingSlipHandedOver,
          verifyStatus: formState.verifyStatus,
          auditFlags: flags,
          billingNoteDate: formState.billingNoteDate,
          remarks: formState.remarks,
        });
      } else {
        await onCreateInvoice({
          ownerId,
          companyId,
          period,
          seqNo: Number(formState.seqNo) || 1,
          invoiceDate: formState.invoiceDate,
          weekNo: Number(formState.weekNo) || deriveWeekNo(formState.invoiceDate),
          invoiceNo: formState.invoiceNo,
          vendorName: formState.vendorName,
          vendorTaxId: formState.vendorTaxId,
          branch: formState.branch,
          baseAmount: base,
          vatAmount: vat,
          totalAmount: total,
          poGrnRef: formState.poGrnRef,
          hasPhysicalDoc: formState.hasPhysicalDoc,
          hasGrnDoc: formState.hasGrnDoc,
          hasBillingSlipReceived: formState.hasBillingSlipReceived,
          billingSlipHandedOver: formState.billingSlipHandedOver,
          verifyStatus: formState.verifyStatus,
          auditFlags: flags,
          handoverBatchId: '',
          billingNoteDate: formState.billingNoteDate,
          remarks: formState.remarks,
        });
      }
      setShowAddModal(false);
    } finally {
      setSavingRow(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header & Main Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            งวดภาษี {formatPeriodLabel(period)} · ตรวจสอบอัตโนมัติ (VAT {vatRate}%, ยอดรวม, เลขผู้เสียภาษี 13 หลัก, ใบซ้ำ, GRN)
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            ตรวจสอบรายงานภาษีซื้อและเอกสารรับ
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
            onClick={downloadExcelTemplate}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            ดาวน์โหลดไฟล์ตัวอย่าง
          </button>
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setShowExportMenu((v) => !v)}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              ส่งออก Excel
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {showExportMenu && (
              <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-lg shadow-lg z-30 py-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    exportOfficialTaxReportExcel(
                      filtered,
                      companyMeta,
                      period,
                      weekFilter === 'all' ? 'ทั้งหมด' : `W${weekFilter}`
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors"
                >
                  <div className="font-medium text-slate-900">รูปแบบรายงานภาษีซื้อ (ทางการ)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    หัวตาราง 2 ชั้น ชื่อบริษัท เลขผู้เสียภาษี และแถวยอดรวม
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportUploadedFormatTaxExcel(
                      filtered,
                      companyId,
                      companyMeta,
                      period,
                      weekFilter === 'all' ? 'ทั้งหมด' : `W${weekFilter}`
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 border-t border-slate-100 transition-colors"
                >
                  <div className="font-medium text-slate-900">ตามคอลัมน์ไฟล์ Excel ที่นำเข้า</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {savedLayout
                      ? `อ้างอิงจาก: ${savedLayout.fileName} (${savedLayout.headers.length} คอลัมน์)`
                      : 'ยังไม่ได้นำเข้าไฟล์ — จะใช้รูปแบบทางการแทน'}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportTaxSummaryExcel(
                      filtered,
                      period,
                      weekFilter === 'all' ? 'ทั้งหมด' : `W${weekFilter}`
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 border-t border-slate-100 transition-colors"
                >
                  <div className="font-medium text-slate-900">สรุปแบบตรวจสอบ (รวมสถานะ/GRN)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    มีคอลัมน์ใบจริง, GRN, สถานะตรวจ และข้อสังเกต
                  </div>
                </button>
              </div>
            )}
          </div>
          {needsResequence && onResequence && (
            <button
              type="button"
              disabled={resequencing}
              onClick={async () => {
                setResequencing(true);
                try {
                  await onResequence();
                } finally {
                  setResequencing(false);
                }
              }}
              title="เรียงเลขลำดับ 1..N ตามวันที่และบันทึกลงระบบ"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              {resequencing ? 'กำลังเรียง...' : 'เรียงลำดับตามวันที่'}
            </button>
          )}
          {invoices.length > 0 && onDeleteAll && (
            <button
              type="button"
              onClick={() => setShowDeleteAllModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              ล้างข้อมูลเดิม
            </button>
          )}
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
            นำเข้าไฟล์ Excel
          </button>
        </div>
      </div>

      {showAttachedCsvBanner && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-white border border-slate-300 rounded-lg">
          <div className="flex items-start gap-3 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-[#1e3a5f] shrink-0 mt-0.5" />
            <div className="text-xs text-slate-700 leading-relaxed min-w-0">
              <p className="font-semibold text-slate-900">
                พบไฟล์รายงานภาษีซื้อ ธ.ค. 2569 ที่แนบไว้ ({ATTACHED_DEC_2569_COUNT} รายการ)
              </p>
              <p className="text-slate-500 mt-0.5 tabular-nums">
                ไฟล์แนบ: ก่อนภาษี 4,234,636.15 · VAT 296,424.58 · รวมสุทธิ 4,531,060.73 บ.
                {' · '}
                <span className="text-amber-800 font-medium">
                  ยอดในระบบตอนนี้: {invoices.length} รายการ ({formatMoney(allTotals.total)} บ.)
                </span>
                {workspaceLabel ? ` · พื้นที่: ${workspaceLabel}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loadingAttachedCsv}
            onClick={handleLoadAttachedCsvForReplace}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            {loadingAttachedCsv
              ? 'กำลังโหลดไฟล์...'
              : 'ลบของเดิมและแทนที่ด้วยไฟล์นี้'}
          </button>
        </div>
      )}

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

      {/* Filter Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Week segmented control */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 1, 2, 3, 4, 5] as const).map((w) => (
              <button
                key={String(w)}
                type="button"
                onClick={() => setWeekFilter(w)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  weekFilter === w
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {w === 'all' ? 'ทุกสัปดาห์' : `W${w}`}
              </button>
            ))}
          </div>

          {/* Status segmented control */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', 'ทั้งหมด'],
                ['pending', 'รอตรวจ'],
                ['verified', 'ปกติ'],
                ['flagged', 'พบข้อสังเกต'],
                ['billing_received', 'รับวางบิลแล้ว'],
                ['billing_handed_over', 'ส่งวางบิลแล้ว'],
                ['handed_over', 'ส่งมอบแล้ว'],
              ] as [StatusFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Search input */}
        <div className="relative w-full xl:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาเลขที่ใบกำกับ ผู้ขาย GRN..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
          />
        </div>
      </div>

      {/* Bulk action bar when rows selected */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#1e3a5f] text-white rounded-lg">
          <span className="text-sm font-medium tabular-nums">
            เลือกอยู่ {selectedIds.size} รายการ
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBulkVerify}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 rounded-md transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              ทำเครื่องหมายตรวจแล้ว
            </button>
            <button
              type="button"
              onClick={() => handleBulkBillingFlag('received')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 rounded-md transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              รับวางบิลแล้ว
            </button>
            <button
              type="button"
              onClick={() => handleBulkBillingFlag('handed_over')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 rounded-md transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              ส่งวางบิลให้บัญชีแล้ว
            </button>
            <button
              type="button"
              onClick={() => onStartHandoverWithSelected(Array.from(selectedIds))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-[#1e3a5f] hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              สร้างใบนำส่งให้บัญชี
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="p-1.5 text-white/75 hover:text-white"
              aria-label="ยกเลิกการเลือก"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main High-Density Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">กำลังโหลดข้อมูลภาษีซื้อ...</div>
        ) : invoices.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center text-center">
            <FileSpreadsheet className="w-10 h-10 text-slate-300 mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              ยังไม่มีรายการภาษีซื้อในงวด {formatPeriodLabel(period)}
            </h3>
            <p className="mt-1 text-sm text-slate-500 max-w-md">
              อัปโหลดไฟล์ Excel รายงานภาษีซื้อ (.xlsx / .xls / .csv) เพื่อตรวจสอบยอด VAT 7%, เลขที่ซ้ำ และเอกสารรับสินค้า GRN ได้ทันที
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors"
              >
                <Upload className="w-4 h-4" />
                นำเข้าไฟล์ Excel
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={onLoadSample}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                {seeding ? 'กำลังนำเข้า...' : 'นำเข้าตัวอย่าง ธ.ค. 2569 (10 รายการ)'}
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="เลือกทั้งหมด"
                      onChange={toggleSelectAllFiltered}
                      checked={
                        filtered.some((r) => !r.handoverBatchId) &&
                        filtered
                          .filter((r) => !r.handoverBatchId)
                          .every((r) => selectedIds.has(r.id))
                      }
                      className="rounded border-slate-300 text-[#1e3a5f]"
                    />
                  </th>
                  <th className="py-3 px-2 whitespace-nowrap">วันที่ / W</th>
                  <th className="py-3 px-2 whitespace-nowrap">เลขที่ใบกำกับ</th>
                  <th className="py-3 px-2 min-w-[200px]">ผู้ขาย / เลขผู้เสียภาษี</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ก่อนภาษี</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ภาษี 7%</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">รวมสุทธิ</th>
                  <th className="py-3 px-2 whitespace-nowrap">GRN / PO</th>
                  <th className="py-3 px-2 text-center whitespace-nowrap">ใบจริง</th>
                  <th className="py-3 px-2 text-center whitespace-nowrap">GRN</th>
                  <th
                    className="py-3 px-2 text-center whitespace-nowrap"
                    title="จัดซื้อรับใบวางบิลแล้ว"
                  >
                    รับวางบิล
                  </th>
                  <th
                    className="py-3 px-2 text-center whitespace-nowrap"
                    title="ส่งมอบใบวางบิลให้บัญชีแล้ว"
                  >
                    ส่งวางบิล
                  </th>
                  <th className="py-3 px-2 whitespace-nowrap">สถานะ</th>
                  <th className="py-3 pl-2 pr-4 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filtered.map((inv) => {
                  const hasFlags = inv.auditFlags.length > 0;
                  const meta = VERIFY_STATUS_META[inv.verifyStatus];
                  const isLocked = inv.verifyStatus === 'handed_over' && Boolean(inv.handoverBatchId);
                  return (
                    <tr
                      key={inv.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        inv.verifyStatus === 'issue' ? 'bg-red-50/30' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <input
                          type="checkbox"
                          disabled={Boolean(inv.handoverBatchId)}
                          checked={selectedIds.has(inv.id)}
                          onChange={() => toggleSelect(inv.id)}
                          aria-label={`เลือกรายการ ${inv.invoiceNo}`}
                          className="rounded border-slate-300 text-[#1e3a5f] disabled:opacity-40"
                        />
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        <div>{inv.invoiceDate || '-'}</div>
                        <div className="text-[11px] text-slate-400">
                          W{inv.weekNo} · #{autoSeqMap.get(inv.id) ?? inv.seqNo}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap font-mono font-medium text-slate-900">
                        {inv.invoiceNo}
                      </td>
                      <td className="py-2.5 px-2 max-w-[260px]">
                        <div className="font-medium text-slate-900 truncate" title={inv.vendorName}>
                          {inv.vendorName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {inv.vendorTaxId || 'ไม่มีเลขผู้เสียภาษี'} · {inv.branch}
                        </div>
                        {hasFlags && (
                          <div className="mt-1 flex items-start gap-1 text-[11px] text-red-700">
                            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                            <span>{inv.auditFlags.join(' · ')}</span>
                          </div>
                        )}
                        {inv.remarks && (
                          <div className="mt-0.5 text-[11px] text-slate-500 truncate" title={inv.remarks}>
                            {inv.remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(inv.baseAmount)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(inv.vatAmount)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatMoney(inv.totalAmount)}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 max-w-[140px] truncate" title={inv.poGrnRef}>
                        {inv.poGrnRef || '-'}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={inv.hasPhysicalDoc}
                          onChange={() => handleToggleCheck(inv, 'hasPhysicalDoc')}
                          aria-label={`มีใบกำกับภาษีจริง ${inv.invoiceNo}`}
                          className="rounded border-slate-300 text-emerald-700 w-4 h-4 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={inv.hasGrnDoc}
                          onChange={() => handleToggleCheck(inv, 'hasGrnDoc')}
                          aria-label={`มีเอกสารรับ GRN ${inv.invoiceNo}`}
                          className="rounded border-slate-300 text-emerald-700 w-4 h-4 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(inv.hasBillingSlipReceived)}
                          onChange={() => handleToggleCheck(inv, 'hasBillingSlipReceived')}
                          aria-label={`จัดซื้อรับใบวางบิลแล้ว ${inv.invoiceNo}`}
                          title="จัดซื้อรับใบวางบิลแล้ว"
                          className="rounded border-slate-300 text-[#1e3a5f] w-4 h-4 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(inv.billingSlipHandedOver)}
                          onChange={() => handleToggleCheck(inv, 'billingSlipHandedOver')}
                          aria-label={`ส่งมอบใบวางบิลให้บัญชีแล้ว ${inv.invoiceNo}`}
                          title="ส่งมอบใบวางบิลให้บัญชีแล้ว"
                          className="rounded border-slate-300 text-emerald-700 w-4 h-4 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <select
                          value={inv.verifyStatus}
                          disabled={isLocked}
                          onChange={(e) =>
                            handleStatusChange(inv, e.target.value as VerifyStatus)
                          }
                          aria-label={`สถานะ ${inv.invoiceNo}`}
                          className={`text-xs font-medium bg-transparent border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[#1e3a5f] ${meta.textClass}`}
                        >
                          <option value="pending">รอตรวจ</option>
                          <option value="verified">ปกติ</option>
                          <option value="issue">แก้ไข</option>
                          <option value="handed_over">ส่งมอบแล้ว</option>
                        </select>
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(inv)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                            title="แก้ไขรายการ"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isLocked || deletingIds.has(inv.id)}
                            onClick={async () => {
                              if (deletingIds.has(inv.id)) return;
                              setDeletingIds((prev) => new Set(prev).add(inv.id));
                              try {
                                await onDelete(inv.id);
                              } finally {
                                setDeletingIds((prev) => {
                                  const next = new Set(prev);
                                  next.delete(inv.id);
                                  return next;
                                });
                              }
                            }}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 disabled:opacity-30"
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
                    <td colSpan={14} className="py-10 text-center text-sm text-slate-500">
                      ไม่พบรายการที่ตรงกับเงื่อนไขการค้นหา
                    </td>
                  </tr>
                )}
              </tbody>
              {filtered.length > 0 && (
                <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <tr>
                    <td colSpan={4} className="py-3 pl-4 pr-2">
                      รวมรายการที่แสดง ({filtered.length} รายการ)
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums">
                      {formatMoney(filteredTotals.base)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums">
                      {formatMoney(filteredTotals.vat)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-[#1e3a5f]">
                      {formatMoney(filteredTotals.total)}
                    </td>
                    <td colSpan={7} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      {/* Excel Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  ตรวจสอบข้อมูลก่อนนำเข้าจาก Excel
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  ชีต: {importPreview.sheetName} · หัวตารางแถวที่ {importPreview.headerRowIndex} · พบ{' '}
                  {importPreview.rows.length} รายการ · ข้ามแถวสรุป/ว่าง {importPreview.skippedRows} แถว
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
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5 text-xs">
              {onReplaceAll && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setImportMode('merge')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        importMode === 'merge'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      เพิ่ม/อัปเดตเฉพาะที่ต่างจากเดิม
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        importMode === 'replace'
                          ? 'bg-red-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ลบของเดิมทั้งหมดแล้วแทนที่ด้วยไฟล์นี้
                    </button>
                  </div>
                  {workspaceLabel && (
                    <span className="text-[11px] text-slate-500">
                      พื้นที่: <strong className="text-slate-700">{workspaceLabel}</strong>
                    </span>
                  )}
                </div>
              )}

              {importMode === 'replace' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-red-800 tabular-nums">
                  <span>
                    จะลบรายการเดิม <strong>{invoices.length}</strong> รายการ (
                    {formatMoney(allTotals.total)} บ.) และบันทึกใหม่{' '}
                    <strong>{importPreview.rows.length}</strong> รายการแทนที่ทั้งหมด
                  </span>
                  <span className="font-mono font-semibold">
                    ก่อนภาษี {formatMoney(importPreviewTotals.base)} · VAT{' '}
                    {formatMoney(importPreviewTotals.vat)} · รวม{' '}
                    {formatMoney(importPreviewTotals.total)}
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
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
              )}
            </div>
            <div className="flex-1 overflow-auto p-4">
              {(() => {
                const visibleRows =
                  importMode === 'replace' || previewFilter === 'all'
                    ? classifiedImport
                    : classifiedImport.filter((c) => c.action !== 'unchanged');
                return (
                  <>
                    <table className="w-full text-xs text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-2 whitespace-nowrap">การดำเนินการ</th>
                          <th className="py-2 px-2">วันที่</th>
                          <th className="py-2 px-2">เลขที่</th>
                          <th className="py-2 px-2">ผู้ขาย</th>
                          <th className="py-2 px-2 text-right">ก่อนภาษี</th>
                          <th className="py-2 px-2 text-right">VAT</th>
                          <th className="py-2 px-2 text-right">รวมสุทธิ</th>
                          <th className="py-2 px-2">รายละเอียด</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleRows.slice(0, 80).map((item, i) => {
                          const r = item.row;
                          const muted =
                            importMode === 'merge' &&
                            (item.action === 'unchanged' ||
                              (item.action === 'updated' && !applyUpdatesOnImport));
                          return (
                            <tr key={i} className={muted ? 'opacity-50 bg-slate-50/40' : ''}>
                              <td className="py-2 px-2 whitespace-nowrap font-medium">
                                {importMode === 'replace' ? (
                                  <span className="text-emerald-700">นำเข้าใหม่</span>
                                ) : (
                                  <>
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
                                  </>
                                )}
                              </td>
                              <td className="py-2 px-2 font-mono whitespace-nowrap">
                                {r.invoiceDate}
                              </td>
                              <td className="py-2 px-2 font-mono whitespace-nowrap">
                                {r.invoiceNo}
                              </td>
                              <td className="py-2 px-2 truncate max-w-[200px]">{r.vendorName}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {formatMoney(r.baseAmount)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {formatMoney(r.vatAmount)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums font-medium">
                                {formatMoney(r.totalAmount)}
                              </td>
                              <td className="py-2 px-2">
                                {importMode === 'merge' && item.action === 'updated' ? (
                                  <span className="text-blue-700">
                                    เปลี่ยน: {item.changedFields.join(', ')}
                                  </span>
                                ) : importMode === 'merge' && item.action === 'unchanged' ? (
                                  <span className="text-slate-500">
                                    {item.changedFields.length > 0
                                      ? item.changedFields.join(', ')
                                      : 'ข้อมูลเหมือนเดิม'}
                                  </span>
                                ) : r.auditFlags.length === 0 ? (
                                  <span className="text-emerald-700">ผ่านเกณฑ์</span>
                                ) : (
                                  <span className="text-red-700">{r.auditFlags.join(', ')}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {visibleRows.length > 80 && (
                      <p className="text-xs text-slate-500 mt-3 text-center">
                        แสดงตัวอย่าง 80 แถวแรก จากทั้งหมด {visibleRows.length} แถว
                      </p>
                    )}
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
                {importMode === 'replace' ? (
                  <span>
                    โหมดแทนที่ทั้งหมด: ลบเดิม{' '}
                    <strong className="text-red-700">{invoices.length}</strong> รายการ · นำเข้าใหม่{' '}
                    <strong className="text-emerald-700">{importPreview.rows.length}</strong>{' '}
                    รายการ (เรียงตามวันที่อัตโนมัติ)
                  </span>
                ) : importCounts.newCount +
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
                    (importMode === 'merge' &&
                      importCounts.newCount +
                        (applyUpdatesOnImport ? importCounts.updatedCount : 0) ===
                        0)
                  }
                  onClick={handleConfirmImport}
                  className={`px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50 ${
                    importMode === 'replace'
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-[#1e3a5f] hover:bg-[#162d4a]'
                  }`}
                >
                  {importing
                    ? importMode === 'replace'
                      ? 'กำลังลบและนำเข้าข้อมูล...'
                      : 'กำลังนำเข้าข้อมูล...'
                    : importMode === 'replace'
                    ? `ลบของเดิมและนำเข้า ${importPreview.rows.length} รายการ`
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

      {/* Delete All Invoices Confirmation Modal */}
      {showDeleteAllModal && onDeleteAll && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                ยืนยันล้างข้อมูลภาษีซื้อทั้งหมด
              </h2>
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setShowDeleteAllModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 text-sm text-slate-700">
              <p>
                ต้องการลบรายการใบกำกับภาษีซื้อทั้งหมด{' '}
                <strong className="font-mono text-red-700">{invoices.length}</strong> รายการ
                ประจำงวด <strong>{formatPeriodLabel(period)}</strong> หรือไม่?
              </p>
              <p className="text-xs text-slate-600 tabular-nums">
                ยอดรวมที่จะถูกลบ: ก่อนภาษี {formatMoney(allTotals.base)} · VAT{' '}
                {formatMoney(allTotals.vat)} · รวมสุทธิ {formatMoney(allTotals.total)} บ.
              </p>
              {workspaceLabel && (
                <p className="text-xs text-slate-500">
                  พื้นที่ข้อมูล: <strong className="text-slate-700">{workspaceLabel}</strong>
                </p>
              )}
              <p className="text-xs text-red-700">
                การดำเนินการนี้ไม่สามารถย้อนกลับได้ กรุณาส่งออก Excel สำรองข้อมูลก่อนหากจำเป็น
              </p>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setShowDeleteAllModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deletingAll}
                onClick={handleConfirmDeleteAll}
                className="px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50"
              >
                {deletingAll ? 'กำลังลบข้อมูล...' : `ยืนยันลบ ${invoices.length} รายการ`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Invoice Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForm}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingRow ? `แก้ไขใบกำกับ ${editingRow.invoiceNo}` : 'เพิ่มรายการภาษีซื้อ'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">วันที่ใบกำกับ (พ.ศ.)</label>
                <input
                  type="text"
                  value={formState.invoiceDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFormState((s) => ({
                      ...s,
                      invoiceDate: val,
                      weekNo: deriveWeekNo(val),
                    }));
                  }}
                  placeholder="01/12/2569"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">สัปดาห์ที่</label>
                <select
                  value={formState.weekNo}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, weekNo: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {[1, 2, 3, 4, 5].map((w) => (
                    <option key={w} value={w}>
                      สัปดาห์ที่ {w}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขที่ใบกำกับภาษี *</label>
                <input
                  type="text"
                  required
                  value={formState.invoiceNo}
                  onChange={(e) => setFormState((s) => ({ ...s, invoiceNo: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขประจำตัวผู้เสียภาษี (13 หลัก)</label>
                <input
                  type="text"
                  value={formState.vendorTaxId}
                  onChange={(e) => setFormState((s) => ({ ...s, vendorTaxId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">ชื่อผู้ขายสินค้า/ผู้ให้บริการ *</label>
                <input
                  type="text"
                  required
                  value={formState.vendorName}
                  onChange={(e) => setFormState((s) => ({ ...s, vendorName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">มูลค่าสินค้าหรือบริการ (ก่อน VAT)</label>
                <input
                  type="number"
                  step="0.01"
                  value={formState.baseAmount}
                  onChange={(e) => {
                    const bStr = e.target.value;
                    const bNum = parseFloat(bStr) || 0;
                    const vNum = roundMoney((bNum * vatRate) / 100);
                    setFormState((s) => ({
                      ...s,
                      baseAmount: bStr,
                      vatAmount: bStr === '' ? '' : String(vNum),
                      totalAmount: bStr === '' ? '' : String(roundMoney(bNum + vNum)),
                    }));
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">จำนวนเงินภาษีซื้อ (VAT)</label>
                <input
                  type="number"
                  step="0.01"
                  value={formState.vatAmount}
                  onChange={(e) => setFormState((s) => ({ ...s, vatAmount: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">รวมจำนวนเงินสุทธิ</label>
                <input
                  type="number"
                  step="0.01"
                  value={formState.totalAmount}
                  onChange={(e) => setFormState((s) => ({ ...s, totalAmount: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขที่เอกสารรับ GRN / PO</label>
                <input
                  type="text"
                  value={formState.poGrnRef}
                  onChange={(e) => setFormState((s) => ({ ...s, poGrnRef: e.target.value }))}
                  placeholder="GRN-26120010"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">สถานะการตรวจสอบ</label>
                <select
                  value={formState.verifyStatus}
                  onChange={(e) =>
                    setFormState((s) => ({
                      ...s,
                      verifyStatus: e.target.value as VerifyStatus,
                    }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="pending">รอเอกสาร / รอตรวจ</option>
                  <option value="verified">ตรวจสอบแล้ว ปกติ</option>
                  <option value="issue">ต้องแก้ไข / พบข้อผิดปกติ</option>
                  <option value="handed_over">ส่งมอบบัญชีแล้ว</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">วันที่วางบิล (ถ้ามี)</label>
                <input
                  type="text"
                  value={formState.billingNoteDate}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, billingNoteDate: e.target.value }))
                  }
                  placeholder="25/12/2569"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-6 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.hasPhysicalDoc}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, hasPhysicalDoc: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-emerald-700 w-4 h-4"
                  />
                  <span>มีต้นฉบับใบกำกับภาษี</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.hasGrnDoc}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, hasGrnDoc: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-emerald-700 w-4 h-4"
                  />
                  <span>มีเอกสารรับสินค้า GRN / PO</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.hasBillingSlipReceived}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFormState((s) => ({
                        ...s,
                        hasBillingSlipReceived: checked,
                        billingSlipHandedOver: checked ? s.billingSlipHandedOver : false,
                      }));
                    }}
                    className="rounded border-slate-300 text-[#1e3a5f] w-4 h-4"
                  />
                  <span>จัดซื้อรับใบวางบิลแล้ว</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.billingSlipHandedOver}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFormState((s) => ({
                        ...s,
                        hasBillingSlipReceived: checked ? true : s.hasBillingSlipReceived,
                        billingSlipHandedOver: checked,
                      }));
                    }}
                    className="rounded border-slate-300 text-emerald-700 w-4 h-4"
                  />
                  <span>ส่งมอบใบวางบิลให้บัญชีแล้ว</span>
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">หมายเหตุ</label>
                <input
                  type="text"
                  value={formState.remarks}
                  onChange={(e) => setFormState((s) => ({ ...s, remarks: e.target.value }))}
                  placeholder="เช่น ปกติ แยกเสร็จรับแล้ว / รอแก้ไขสาขา"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingRow}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {savingRow ? 'กำลังบันทึก...' : 'บันทึกรายการ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
