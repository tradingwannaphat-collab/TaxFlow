import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BillingStatus, BillingTracker, TaxInvoice } from '../types/tax';
import { BILLING_STATUS_META, roundMoney } from '../types/tax';
import {
  computeBillingStatus,
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
} from '../lib/audit';
import { exportBillingComparisonExcel } from '../lib/excel';
import {
  BillingInvoicePickerModal,
  type BillingSelectionSavePayload,
} from './BillingInvoicePickerModal';
import {
  CarryOverBillingModal,
  type CarryOverVendorBundle,
} from './CarryOverBillingModal';

interface BillingTrackerViewProps {
  ownerId: string;
  period: string;
  accountingLead?: string;
  invoices: TaxInvoice[];
  trackers: BillingTracker[];
  loading: boolean;
  onCreate: (
    data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onBulkCreate: (
    items: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[]
  ) => Promise<void>;
  onSyncFromInvoices?: (
    creates: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[],
    updates: {
      id: string;
      patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
    }[],
    deleteIds: string[]
  ) => Promise<void>;
  onDeleteAll?: () => Promise<void>;
  onError?: (message: string) => void;
  onRecordActual: (
    id: string,
    patch: Pick<
      BillingTracker,
      'actualBillingDate' | 'billingSlipNo' | 'actualAmount' | 'status' | 'remarks'
    > &
      Partial<
        Pick<
          BillingTracker,
          | 'hasBillingSlipReceived'
          | 'billingSlipScanReceived'
          | 'billingSlipHandedOver'
          | 'billingSlipHandoverDate'
          | 'billingSlipReceiver'
        >
      >
  ) => Promise<void>;
  onToggleDocFlags?: (
    id: string,
    patch: {
      hasBillingSlipReceived: boolean;
      billingSlipScanReceived: boolean;
      billingSlipHandedOver: boolean;
      billingSlipHandoverDate: string;
      billingSlipReceiver: string;
    }
  ) => Promise<void>;
  onUpdateSelection?: (
    id: string,
    patch: {
      billingMode: 'all' | 'selected';
      selectedInvoiceIds: string[];
      carryOverInvoiceCount: number;
      carryOverAmount: number;
      forecastAmount: number;
      invoiceRefNote: string;
      status: BillingStatus;
      remarks: string;
    }
  ) => Promise<void>;
  onLoadPeriodData?: (
    targetPeriod: string
  ) => Promise<{ invoices: TaxInvoice[]; trackers: BillingTracker[] }>;
  onUpdateFull: (
    id: string,
    patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type DocStageFilter =
  | 'all'
  | 'not_received'
  | 'scan_waiting'
  | 'received_pending_send'
  | 'handed_over'
  | 'non_vat';

const CREDIT_TERM_PRESETS: { value: number; label: string }[] = [
  { value: 0, label: 'เงินสด' },
  { value: 15, label: 'เครดิต 15 วัน' },
  { value: 30, label: 'เครดิต 30 วัน' },
  { value: 45, label: 'เครดิต 45 วัน' },
  { value: 60, label: 'เครดิต 60 วัน' },
];

const PRESET_TERM_VALUES = new Set(CREDIT_TERM_PRESETS.map((p) => p.value));

function parseCreditTermDays(raw: string | number): number {
  const str = String(raw).trim();
  if (str === '') return 30;
  const num = Number(str);
  if (!Number.isFinite(num)) return 30;
  return Math.min(365, Math.max(0, Math.round(num)));
}

function formatCreditTermLabel(days: number): string {
  if (days === 0) return 'เงินสด';
  return `เครดิต ${days} วัน`;
}

export const BillingTrackerView: React.FC<BillingTrackerViewProps> = ({
  ownerId,
  period,
  accountingLead = 'ฝ่ายบัญชี',
  invoices,
  trackers,
  loading,
  onCreate,
  onBulkCreate,
  onSyncFromInvoices,
  onDeleteAll,
  onError,
  onRecordActual,
  onToggleDocFlags,
  onUpdateSelection,
  onLoadPeriodData,
  onUpdateFull,
  onDelete,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | BillingStatus>('all');
  const [docFilter, setDocFilter] = useState<DocStageFilter>('all');
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [pickingTracker, setPickingTracker] = useState<BillingTracker | null>(null);
  const [showCarryOverModal, setShowCarryOverModal] = useState(false);

  // Add / Edit forecast modal
  const [showForecastModal, setShowForecastModal] = useState(false);
  const [editingTracker, setEditingTracker] = useState<BillingTracker | null>(null);
  const [saving, setSaving] = useState(false);
  const [forecastForm, setForecastForm] = useState({
    vendorName: '',
    vendorTaxId: '',
    creditTermDays: '30',
    expectedBillingDate: '',
    forecastAmount: '',
    hasVat: true,
    invoiceRefNote: '',
    remarks: '',
  });

  // Record actual modal
  const [recordingTracker, setRecordingTracker] = useState<BillingTracker | null>(null);
  const [actualForm, setActualForm] = useState({
    actualBillingDate: getCurrentThaiDateStr(),
    billingSlipNo: '',
    actualAmount: '',
    hasBillingSlipReceived: true,
    billingSlipScanReceived: false,
    billingSlipHandedOver: false,
    billingSlipHandoverDate: '',
    billingSlipReceiver: accountingLead,
    remarks: '',
  });

  const isScanWaiting = (t: BillingTracker) => Boolean(t.billingSlipScanReceived);
  const isReceived = (t: BillingTracker) =>
    !t.billingSlipScanReceived && (Boolean(t.hasBillingSlipReceived) || t.status !== 'awaiting');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trackers.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (
        docFilter === 'not_received' &&
        (isReceived(t) || isScanWaiting(t) || t.billingSlipHandedOver)
      ) {
        return false;
      }
      if (docFilter === 'scan_waiting' && !isScanWaiting(t)) return false;
      if (docFilter === 'received_pending_send' && (!isReceived(t) || t.billingSlipHandedOver)) {
        return false;
      }
      if (docFilter === 'handed_over' && !t.billingSlipHandedOver) return false;
      if (docFilter === 'non_vat' && t.hasVat !== false) return false;
      if (!q) return true;
      return (
        t.vendorName.toLowerCase().includes(q) ||
        t.vendorTaxId.toLowerCase().includes(q) ||
        t.invoiceRefNote.toLowerCase().includes(q) ||
        t.billingSlipNo.toLowerCase().includes(q) ||
        t.remarks.toLowerCase().includes(q)
      );
    });
  }, [trackers, statusFilter, docFilter, search]);

  const summary = useMemo(() => {
    const forecastTotal = roundMoney(trackers.reduce((s, t) => s + t.forecastAmount, 0));
    const actualTotal = roundMoney(trackers.reduce((s, t) => s + t.actualAmount, 0));
    const scanWaitingCount = trackers.filter((t) => Boolean(t.billingSlipScanReceived)).length;
    const receivedCount = trackers.filter(
      (t) => !t.billingSlipScanReceived && (Boolean(t.hasBillingSlipReceived) || t.status !== 'awaiting')
    ).length;
    const handedOverCount = trackers.filter((t) => Boolean(t.billingSlipHandedOver)).length;
    const pendingHandoverCount = trackers.filter(
      (t) =>
        !t.billingSlipScanReceived &&
        (Boolean(t.hasBillingSlipReceived) || t.status !== 'awaiting') &&
        !t.billingSlipHandedOver
    ).length;
    const awaitingCount = trackers.filter((t) => t.status === 'awaiting').length;
    const variance = roundMoney(actualTotal - forecastTotal);
    const awaitingAmount = roundMoney(
      trackers
        .filter((t) => t.status === 'awaiting')
        .reduce((s, t) => s + t.forecastAmount, 0)
    );
    const carryOverInvoiceTotal = trackers.reduce(
      (s, t) => s + (t.carryOverInvoiceCount || 0),
      0
    );
    const selectedModeCount = trackers.filter((t) => t.billingMode === 'selected').length;
    const vatForecastTotal = roundMoney(
      trackers.filter((t) => t.hasVat !== false).reduce((s, t) => s + t.forecastAmount, 0)
    );
    const nonVatItems = trackers.filter((t) => t.hasVat === false);
    const nonVatForecastTotal = roundMoney(
      nonVatItems.reduce((s, t) => s + t.forecastAmount, 0)
    );
    return {
      forecastTotal,
      vatForecastTotal,
      nonVatForecastTotal,
      nonVatCount: nonVatItems.length,
      actualTotal,
      scanWaitingCount,
      receivedCount,
      handedOverCount,
      pendingHandoverCount,
      awaitingCount,
      variance,
      awaitingAmount,
      carryOverInvoiceTotal,
      selectedModeCount,
    };
  }, [trackers]);

  const chartData = useMemo(() => {
    return trackers.slice(0, 8).map((t) => ({
      vendor: t.vendorName.length > 14 ? `${t.vendorName.slice(0, 13)}…` : t.vendorName,
      คาดการณ์: t.forecastAmount,
      วางบิลจริง: t.actualAmount,
    }));
  }, [trackers]);

  const makeVendorKey = (taxId: string, name: string) =>
    taxId.replace(/\D/g, '') || name.trim().toLowerCase();

  const invoiceGroups = useMemo(() => {
    const grouped = new Map<
      string,
      {
        vendorName: string;
        vendorTaxId: string;
        total: number;
        refs: string[];
        invoiceCount: number;
        receivedCount: number;
        handedOverCount: number;
      }
    >();
    for (const inv of invoices) {
      const key = makeVendorKey(inv.vendorTaxId, inv.vendorName);
      const curr = grouped.get(key) || {
        vendorName: inv.vendorName,
        vendorTaxId: inv.vendorTaxId,
        total: 0,
        refs: [],
        invoiceCount: 0,
        receivedCount: 0,
        handedOverCount: 0,
      };
      curr.total = roundMoney(curr.total + inv.totalAmount);
      curr.invoiceCount += 1;
      if (inv.hasBillingSlipReceived) curr.receivedCount += 1;
      if (inv.billingSlipHandedOver) curr.handedOverCount += 1;
      if (curr.refs.length < 4 && inv.invoiceNo && !curr.refs.includes(inv.invoiceNo)) {
        curr.refs.push(inv.invoiceNo);
      }
      grouped.set(key, curr);
    }
    return grouped;
  }, [invoices]);

  const syncPlan = useMemo(() => {
    const [yr, mo] = period.split('-');
    const trackerByKey = new Map<string, BillingTracker>();
    for (const t of trackers) {
      if (t.hasVat === false) continue; // Non-VAT items do not come from the Input Tax Report
      if (!trackerByKey.has(makeVendorKey(t.vendorTaxId, t.vendorName))) {
        trackerByKey.set(makeVendorKey(t.vendorTaxId, t.vendorName), t);
      }
    }

    const creates: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[] = [];
    const updates: {
      id: string;
      patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
    }[] = [];

    for (const [key, g] of invoiceGroups.entries()) {
      const existing = trackerByKey.get(key);
      const nextRefNote = g.refs.join(', ');
      if (!existing) {
        creates.push({
          ownerId,
          period,
          vendorName: g.vendorName,
          vendorTaxId: g.vendorTaxId,
          creditTermDays: 30,
          expectedBillingDate: `28/${mo || '12'}/${yr || '2569'}`,
          forecastAmount: g.total,
          actualBillingDate: '',
          billingSlipNo: '',
          actualAmount: 0,
          hasBillingSlipReceived: g.invoiceCount > 0 && g.receivedCount === g.invoiceCount,
          billingSlipScanReceived: false,
          billingSlipHandedOver: g.invoiceCount > 0 && g.handedOverCount === g.invoiceCount,
          billingSlipHandoverDate: '',
          billingSlipReceiver: '',
          billingMode: 'all',
          selectedInvoiceIds: [],
          carryOverInvoiceCount: 0,
          carryOverAmount: 0,
          hasVat: true,
          status: 'awaiting' as BillingStatus,
          invoiceRefNote: nextRefNote,
          remarks: 'ดึงยอดคาดการณ์จากรายงานภาษีซื้ออัตโนมัติ',
        });
      } else if (existing.billingMode !== 'selected') {
        const amountChanged = Math.abs(roundMoney(existing.forecastAmount) - roundMoney(g.total)) > 0.01;
        const refChanged = existing.invoiceRefNote !== nextRefNote;
        if (amountChanged || refChanged) {
          const nextStatus = computeBillingStatus(
            g.total,
            existing.actualAmount,
            existing.actualBillingDate
          );
          updates.push({
            id: existing.id,
            patch: {
              vendorName: g.vendorName || existing.vendorName,
              vendorTaxId: g.vendorTaxId || existing.vendorTaxId,
              creditTermDays: existing.creditTermDays,
              expectedBillingDate: existing.expectedBillingDate,
              forecastAmount: g.total,
              actualBillingDate: existing.actualBillingDate,
              billingSlipNo: existing.billingSlipNo,
              actualAmount: existing.actualAmount,
              hasBillingSlipReceived: Boolean(existing.hasBillingSlipReceived),
              billingSlipScanReceived: Boolean(existing.billingSlipScanReceived),
              billingSlipHandedOver: Boolean(existing.billingSlipHandedOver),
              billingSlipHandoverDate: existing.billingSlipHandoverDate || '',
              billingSlipReceiver: existing.billingSlipReceiver || '',
              billingMode: existing.billingMode || 'all',
              selectedInvoiceIds: existing.selectedInvoiceIds || [],
              carryOverInvoiceCount: existing.carryOverInvoiceCount || 0,
              carryOverAmount: existing.carryOverAmount || 0,
              hasVat: true,
              status: nextStatus,
              invoiceRefNote: nextRefNote,
              remarks: existing.remarks,
            },
          });
        }
      }
    }

    const staleAutoIds = trackers
      .filter((t) => {
        if (t.hasVat === false) return false;
        if (t.billingMode === 'selected') return false;
        const key = makeVendorKey(t.vendorTaxId, t.vendorName);
        if (invoiceGroups.has(key)) return false;
        const hasActualActivity =
          t.actualAmount > 0 ||
          Boolean(t.actualBillingDate.trim()) ||
          Boolean(t.billingSlipNo.trim()) ||
          Boolean(t.billingSlipHandedOver) ||
          Boolean(t.billingSlipScanReceived) ||
          Boolean(t.hasBillingSlipReceived);
        return !hasActualActivity && t.remarks.includes('ดึงยอดคาดการณ์จากรายงานภาษีซื้ออัตโนมัติ');
      })
      .map((t) => t.id);

    return {
      creates,
      updates,
      staleAutoIds,
      hasChanges: creates.length > 0 || updates.length > 0 || staleAutoIds.length > 0,
    };
  }, [invoices, invoiceGroups, trackers, ownerId, period]);

  const handleSyncFromInvoices = async (includeStaleCleanup = true) => {
    if (invoices.length === 0) return;
    setSyncing(true);
    try {
      const deleteIds = includeStaleCleanup ? syncPlan.staleAutoIds : [];
      if (onSyncFromInvoices) {
        if (syncPlan.creates.length > 0 || syncPlan.updates.length > 0 || deleteIds.length > 0) {
          await onSyncFromInvoices(syncPlan.creates, syncPlan.updates, deleteIds);
        }
      } else if (syncPlan.creates.length > 0) {
        await onBulkCreate(syncPlan.creates);
      }
    } catch (err) {
      console.error('Billing sync failed:', err);
      onError?.('อัปเดตยอดวางบิลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirmClearAll = async () => {
    if (!onDeleteAll) return;
    setClearing(true);
    try {
      await onDeleteAll();
      setShowClearModal(false);
    } catch (err) {
      console.error('Failed to clear billing trackers:', err);
      onError?.('ล้างข้อมูลวางบิลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setClearing(false);
    }
  };

  const openAddForecast = () => {
    setEditingTracker(null);
    const [yr, mo] = period.split('-');
    setForecastForm({
      vendorName: '',
      vendorTaxId: '',
      creditTermDays: '30',
      expectedBillingDate: `28/${mo || '12'}/${yr || '2569'}`,
      forecastAmount: '',
      hasVat: true,
      invoiceRefNote: '',
      remarks: '',
    });
    setShowForecastModal(true);
  };

  const openEditForecast = (t: BillingTracker) => {
    setEditingTracker(t);
    setForecastForm({
      vendorName: t.vendorName,
      vendorTaxId: t.vendorTaxId,
      creditTermDays: String(t.creditTermDays),
      expectedBillingDate: t.expectedBillingDate,
      forecastAmount: String(t.forecastAmount),
      hasVat: t.hasVat !== false,
      invoiceRefNote: t.invoiceRefNote,
      remarks: t.remarks,
    });
    setShowForecastModal(true);
  };

  const handleSaveForecast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forecastForm.vendorName.trim()) return;
    setSaving(true);
    try {
      const fAmount = roundMoney(parseFloat(forecastForm.forecastAmount) || 0);
      const termDays = parseCreditTermDays(forecastForm.creditTermDays);
      if (editingTracker) {
        const nextStatus = computeBillingStatus(
          fAmount,
          editingTracker.actualAmount,
          editingTracker.actualBillingDate
        );
        await onUpdateFull(editingTracker.id, {
          vendorName: forecastForm.vendorName,
          vendorTaxId: forecastForm.vendorTaxId,
          creditTermDays: termDays,
          expectedBillingDate: forecastForm.expectedBillingDate,
          forecastAmount: fAmount,
          actualBillingDate: editingTracker.actualBillingDate,
          billingSlipNo: editingTracker.billingSlipNo,
          actualAmount: editingTracker.actualAmount,
          hasBillingSlipReceived: Boolean(editingTracker.hasBillingSlipReceived),
          billingSlipScanReceived: Boolean(editingTracker.billingSlipScanReceived),
          billingSlipHandedOver: Boolean(editingTracker.billingSlipHandedOver),
          billingSlipHandoverDate: editingTracker.billingSlipHandoverDate || '',
          billingSlipReceiver: editingTracker.billingSlipReceiver || '',
          billingMode: editingTracker.billingMode || 'all',
          selectedInvoiceIds: editingTracker.selectedInvoiceIds || [],
          carryOverInvoiceCount: editingTracker.carryOverInvoiceCount || 0,
          carryOverAmount: editingTracker.carryOverAmount || 0,
          hasVat: forecastForm.hasVat,
          status: nextStatus,
          invoiceRefNote: forecastForm.invoiceRefNote,
          remarks: forecastForm.remarks,
        });
      } else {
        await onCreate({
          ownerId,
          period,
          vendorName: forecastForm.vendorName,
          vendorTaxId: forecastForm.vendorTaxId,
          creditTermDays: termDays,
          expectedBillingDate: forecastForm.expectedBillingDate,
          forecastAmount: fAmount,
          actualBillingDate: '',
          billingSlipNo: '',
          actualAmount: 0,
          hasBillingSlipReceived: false,
          billingSlipScanReceived: false,
          billingSlipHandedOver: false,
          billingSlipHandoverDate: '',
          billingSlipReceiver: '',
          billingMode: 'all',
          selectedInvoiceIds: [],
          carryOverInvoiceCount: 0,
          carryOverAmount: 0,
          hasVat: forecastForm.hasVat,
          status: 'awaiting',
          invoiceRefNote: forecastForm.invoiceRefNote,
          remarks: forecastForm.remarks,
        });
      }
      setShowForecastModal(false);
    } finally {
      setSaving(false);
    }
  };

  const openRecordModal = (t: BillingTracker) => {
    setRecordingTracker(t);
    const scanWaiting = Boolean(t.billingSlipScanReceived);
    setActualForm({
      actualBillingDate: t.actualBillingDate || getCurrentThaiDateStr(),
      billingSlipNo: t.billingSlipNo || '',
      actualAmount: t.actualAmount > 0 ? String(t.actualAmount) : String(t.forecastAmount),
      hasBillingSlipReceived: scanWaiting ? false : true,
      billingSlipScanReceived: scanWaiting,
      billingSlipHandedOver: Boolean(t.billingSlipHandedOver),
      billingSlipHandoverDate:
        t.billingSlipHandoverDate || (t.billingSlipHandedOver ? getCurrentThaiDateStr() : ''),
      billingSlipReceiver: t.billingSlipReceiver || accountingLead,
      remarks: t.remarks || '',
    });
  };

  const handleSaveActual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recordingTracker) return;
    setSaving(true);
    try {
      const actualNum = roundMoney(parseFloat(actualForm.actualAmount) || 0);
      const nextStatus = computeBillingStatus(
        recordingTracker.forecastAmount,
        actualNum,
        actualForm.actualBillingDate
      );
      const handedOver = Boolean(actualForm.billingSlipHandedOver);
      const received = handedOver || Boolean(actualForm.hasBillingSlipReceived);
      const scanWaiting = handedOver || received ? false : Boolean(actualForm.billingSlipScanReceived);
      await onRecordActual(recordingTracker.id, {
        actualBillingDate: actualForm.actualBillingDate,
        billingSlipNo: actualForm.billingSlipNo,
        actualAmount: actualNum,
        hasBillingSlipReceived: received,
        billingSlipScanReceived: scanWaiting,
        billingSlipHandedOver: handedOver,
        billingSlipHandoverDate: handedOver
          ? actualForm.billingSlipHandoverDate || getCurrentThaiDateStr()
          : '',
        billingSlipReceiver: handedOver ? actualForm.billingSlipReceiver || accountingLead : '',
        status: nextStatus,
        remarks: actualForm.remarks,
      });
      setRecordingTracker(null);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBillingDoc = async (
    t: BillingTracker,
    field: 'received' | 'scan' | 'handedOver'
  ) => {
    if (!onToggleDocFlags) return;
    const currentReceived = isReceived(t);
    const currentScan = isScanWaiting(t);
    const currentHanded = Boolean(t.billingSlipHandedOver);
    let nextReceived = currentReceived;
    let nextScan = currentScan;
    let nextHanded = currentHanded;
    let nextDate = t.billingSlipHandoverDate || '';
    let nextReceiver = t.billingSlipReceiver || '';

    if (field === 'scan') {
      nextScan = !currentScan;
      if (nextScan) {
        nextReceived = false;
        nextHanded = false;
        nextDate = '';
        nextReceiver = '';
      }
    } else if (field === 'received') {
      nextReceived = !currentReceived;
      if (nextReceived) {
        nextScan = false;
      } else {
        nextHanded = false;
        nextDate = '';
        nextReceiver = '';
      }
    } else {
      nextHanded = !currentHanded;
      if (nextHanded) {
        nextReceived = true;
        nextScan = false;
        nextDate = nextDate || getCurrentThaiDateStr();
        nextReceiver = nextReceiver || accountingLead;
      } else {
        nextDate = '';
        nextReceiver = '';
      }
    }

    setTogglingId(t.id);
    try {
      await onToggleDocFlags(t.id, {
        hasBillingSlipReceived: nextReceived,
        billingSlipScanReceived: nextScan,
        billingSlipHandedOver: nextHanded,
        billingSlipHandoverDate: nextDate,
        billingSlipReceiver: nextReceiver,
      });
    } catch (err) {
      console.error('Failed to update billing doc flags:', err);
      onError?.('บันทึกสถานะใบวางบิลไม่สำเร็จ กรุณาตรวจสอบสิทธิ์การแก้ไขหรือลองใหม่อีกครั้ง');
    } finally {
      setTogglingId((cur) => (cur === t.id ? null : cur));
    }
  };

  const handleSaveSelection = async (payload: BillingSelectionSavePayload) => {
    if (!pickingTracker || !onUpdateSelection) return;
    const nextStatus = computeBillingStatus(
      payload.forecastAmount,
      pickingTracker.actualAmount,
      pickingTracker.actualBillingDate
    );
    const nextRemarks =
      payload.billingMode === 'selected'
        ? payload.carryOverInvoiceCount > 0
          ? `เลือกวางบิล ${payload.selectedInvoiceIds.length} ใบ (รวมค้างข้ามงวด ${payload.carryOverInvoiceCount} ใบ)`
          : `เลือกวางบิลบางส่วน ${payload.selectedInvoiceIds.length} ใบ`
        : 'ดึงยอดคาดการณ์จากรายงานภาษีซื้ออัตโนมัติ';
    await onUpdateSelection(pickingTracker.id, {
      billingMode: payload.billingMode,
      selectedInvoiceIds: payload.selectedInvoiceIds,
      carryOverInvoiceCount: payload.carryOverInvoiceCount,
      carryOverAmount: payload.carryOverAmount,
      forecastAmount: payload.forecastAmount,
      invoiceRefNote: payload.invoiceRefNote,
      status: nextStatus,
      remarks: nextRemarks,
    });
  };

  const handleAddCarryOverBundles = async (bundles: CarryOverVendorBundle[]) => {
    const [yr, mo] = period.split('-');
    const trackerByKey = new Map<string, BillingTracker>();
    for (const t of trackers) {
      trackerByKey.set(makeVendorKey(t.vendorTaxId, t.vendorName), t);
    }

    const toCreate: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[] = [];
    for (const b of bundles) {
      const existing = trackerByKey.get(b.vendorKey);
      if (existing && onUpdateSelection) {
        const baseIds =
          existing.billingMode === 'selected'
            ? existing.selectedInvoiceIds || []
            : invoices
                .filter((inv) => makeVendorKey(inv.vendorTaxId, inv.vendorName) === b.vendorKey)
                .map((inv) => inv.id);
        const mergedSet = new Set(baseIds);
        let addedCarryCount = 0;
        for (const id of b.invoiceIds) {
          if (!mergedSet.has(id)) {
            mergedSet.add(id);
            addedCarryCount += 1;
          }
        }
        if (addedCarryCount === 0) continue;
        const nextForecast = roundMoney(existing.forecastAmount + b.carryOverAmount);
        const nextCarryCount = (existing.carryOverInvoiceCount || 0) + addedCarryCount;
        const nextCarryAmount = roundMoney((existing.carryOverAmount || 0) + b.carryOverAmount);
        const nextRefNote = [existing.invoiceRefNote, ...b.refs]
          .filter(Boolean)
          .join(', ')
          .slice(0, 200);
        const nextStatus = computeBillingStatus(
          nextForecast,
          existing.actualAmount,
          existing.actualBillingDate
        );
        await onUpdateSelection(existing.id, {
          billingMode: 'selected',
          selectedInvoiceIds: Array.from(mergedSet),
          carryOverInvoiceCount: nextCarryCount,
          carryOverAmount: nextCarryAmount,
          forecastAmount: nextForecast,
          invoiceRefNote: nextRefNote,
          status: nextStatus,
          remarks: `เลือกวางบิล ${mergedSet.size} ใบ (รวมค้างข้ามงวด ${nextCarryCount} ใบ)`,
        });
      } else {
        const refNote = `${b.refs.join(', ')} (+ข้ามงวด ${b.carryOverCount} ใบ)`.slice(0, 200);
        toCreate.push({
          ownerId,
          period,
          vendorName: b.vendorName,
          vendorTaxId: b.vendorTaxId,
          creditTermDays: 30,
          expectedBillingDate: `28/${mo || '12'}/${yr || '2569'}`,
          forecastAmount: b.carryOverAmount,
          actualBillingDate: '',
          billingSlipNo: '',
          actualAmount: 0,
          hasBillingSlipReceived: false,
          billingSlipScanReceived: false,
          billingSlipHandedOver: false,
          billingSlipHandoverDate: '',
          billingSlipReceiver: '',
          billingMode: 'selected',
          selectedInvoiceIds: b.invoiceIds,
          carryOverInvoiceCount: b.carryOverCount,
          carryOverAmount: b.carryOverAmount,
          status: 'awaiting',
          invoiceRefNote: refNote,
          remarks: `ดึงรายการค้างวางบิลข้ามงวด ${b.carryOverCount} ใบ`,
        });
      }
    }

    if (toCreate.length > 0) {
      await onBulkCreate(toCreate);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            งวดประจำเดือน {formatPeriodLabel(period)} · คาดการณ์ยอดวางบิลสิ้นเดือนเทียบกับใบวางบิลที่มาส่งจริง
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            ติดตามเอกสารวางบิลประจำเดือน
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={invoices.length === 0 || syncing}
            onClick={() => handleSyncFromInvoices(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'กำลังอัปเดต...' : 'อัปเดตยอดจากภาษีซื้อ'}
          </button>
          {onLoadPeriodData && (
            <button
              type="button"
              onClick={() => setShowCarryOverModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              ดึง Inv ค้างข้ามเดือน
            </button>
          )}
          {trackers.length > 0 && onDeleteAll && (
            <button
              type="button"
              onClick={() => setShowClearModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              ล้างรายการวางบิล
            </button>
          )}
          <button
            type="button"
            disabled={trackers.length === 0}
            onClick={() => exportBillingComparisonExcel(trackers, period)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก Excel
          </button>
          <button
            type="button"
            onClick={openAddForecast}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่มรายการคาดการณ์
          </button>
        </div>
      </div>

      {/* Out-of-sync notice banner when invoices changed after last billing sync */}
      {!loading && invoices.length > 0 && syncPlan.hasChanges && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-amber-50/70 border border-amber-300 rounded-lg">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 leading-relaxed min-w-0">
              <p className="font-semibold">
                ยอดวางบิลยังไม่ตรงกับรายงานภาษีซื้อล่าสุด
              </p>
              <p className="text-amber-900/90 mt-0.5 tabular-nums">
                {[
                  syncPlan.creates.length > 0 ? `เพิ่มใหม่ ${syncPlan.creates.length} ผู้ขาย` : '',
                  syncPlan.updates.length > 0 ? `อัปเดตยอด ${syncPlan.updates.length} ผู้ขาย` : '',
                  syncPlan.staleAutoIds.length > 0
                    ? `ลบรายการเก่าที่ไม่มีในภาษีซื้อแล้ว ${syncPlan.staleAutoIds.length} ผู้ขาย`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                (ยอดวางบิลจริงและสถานะเอกสารที่บันทึกไว้แล้วจะไม่ถูกลบ)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => handleSyncFromInvoices(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'กำลังอัปเดต...' : 'อัปเดตให้ตรงกับภาษีซื้อ'}
          </button>
        </div>
      )}

      {/* 4-col Flat KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดคาดการณ์วางบิลสิ้นเดือน</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatMoney(summary.forecastTotal)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ทั้งหมด {trackers.length} ผู้ขาย
            {summary.nonVatCount > 0 && (
              <span className="block mt-0.5 text-[11px]">
                มี VAT {formatMoney(summary.vatForecastTotal)} ·{' '}
                <span className="text-amber-700">
                  ไม่มี VAT {formatMoney(summary.nonVatForecastTotal)} ({summary.nonVatCount})
                </span>
              </span>
            )}
            {summary.selectedModeCount > 0 && (
              <span className="text-[#1e3a5f]">
                {' '}· เลือกวางบิล {summary.selectedModeCount} ราย
              </span>
            )}
            {summary.carryOverInvoiceTotal > 0 && (
              <span className="text-amber-700">
                {' '}· ข้ามงวด {summary.carryOverInvoiceTotal} ใบ
              </span>
            )}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดที่มาวางบิลจริง</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#1e3a5f]">
            {formatMoney(summary.actualTotal)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            รับแล้ว {summary.receivedCount} · ส่งบัญชีแล้ว{' '}
            <strong className="font-semibold text-emerald-700">{summary.handedOverCount}</strong>{' '}
            ราย
            {summary.scanWaitingCount > 0 && (
              <span className="text-amber-700"> · สแกนรอตัวจริง {summary.scanWaitingCount}</span>
            )}
            {summary.pendingHandoverCount > 0 && (
              <span className="text-slate-600"> (รอส่ง {summary.pendingHandoverCount})</span>
            )}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">คงเหลือรอวางบิล</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-700">
            {formatMoney(summary.awaitingAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ยังไม่มาส่ง {summary.awaitingCount} ราย
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ผลต่างรวม (จริง − คาดการณ์)</p>
          <p
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              Math.abs(summary.variance) <= 1
                ? 'text-emerald-700'
                : summary.variance > 0
                ? 'text-red-700'
                : 'text-amber-700'
            }`}
          >
            {summary.variance > 0 ? '+' : ''}
            {formatMoney(summary.variance)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">รวมยอดค้างที่ยังไม่วางบิล</p>
        </div>
      </div>

      {/* Forecast vs Actual Bar Chart */}
      {trackers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                เปรียบเทียบคาดการณ์ vs. วางบิลจริงรายผู้ขาย
              </h2>
              <p className="text-xs text-slate-500">หน่วย: บาท (รวมภาษีมูลค่าเพิ่ม)</p>
            </div>
            <CalendarClock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="vendor" tick={{ fontSize: 11, fill: '#475569' }} />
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
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="คาดการณ์" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="วางบิลจริง" fill="#1e3a5f" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อซัพพลายเออร์ เลขผู้เสียภาษี เลข Inv..."
              aria-label="ค้นหาซัพพลายเออร์"
              className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2"
                aria-label="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
            แสดง <strong className="font-mono text-slate-800">{filtered.length}</strong> จาก{' '}
            <strong className="font-mono text-slate-800">{trackers.length}</strong> ผู้ขาย
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', 'ทั้งหมด'],
                ['awaiting', 'รอวางบิล'],
                ['matched', 'ยอดตรงกัน'],
                ['over', 'วางบิลเกิน'],
                ['under', 'วางบิลขาด'],
                ['partial', 'บางส่วน'],
              ] as ['all' | BillingStatus, string][]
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
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', 'เอกสาร: ทั้งหมด'],
                ['not_received', 'ยังไม่รับวางบิล'],
                ['scan_waiting', 'ไฟล์สแกน รอตัวจริง'],
                ['received_pending_send', 'รับแล้ว รอส่งบัญชี'],
                ['handed_over', 'ส่งมอบบัญชีแล้ว'],
                ['non_vat', 'ไม่มี VAT'],
              ] as [DocStageFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setDocFilter(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  docFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Billing Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">กำลังโหลดข้อมูลวางบิล...</div>
        ) : trackers.length === 0 ? (
          <div className="p-12 text-center">
            <CalendarClock className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              ยังไม่มีรายการติดตามวางบิลในงวด {formatPeriodLabel(period)}
            </h3>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              กด “ดึงยอดคาดการณ์จากภาษีซื้อ” เพื่อให้ระบบรวมยอดตามชื่อผู้ขายให้อัตโนมัติ หรือเพิ่มรายการคาดการณ์เองได้ทันที
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <tr>
                  <th className="py-3 pl-5 pr-2 min-w-[200px]">ผู้ขาย / เอกสารอ้างอิง</th>
                  <th className="py-3 px-2 whitespace-nowrap">กำหนดวางบิล</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">คาดการณ์ (บ.)</th>
                  <th className="py-3 px-2 whitespace-nowrap">วันที่ / เลขวางบิลจริง</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">วางบิลจริง (บ.)</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ผลต่าง</th>
                  <th className="py-3 px-2 whitespace-nowrap">เอกสารใบวางบิล</th>
                  <th className="py-3 px-2 whitespace-nowrap">สถานะ</th>
                  <th className="py-3 pl-2 pr-5 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((t) => {
                  const diff =
                    t.status === 'awaiting'
                      ? 0
                      : roundMoney(t.actualAmount - t.forecastAmount);
                  const meta = BILLING_STATUS_META[t.status];
                  const received = isReceived(t);
                  const scanWaiting = isScanWaiting(t);
                  const handedOver = Boolean(t.billingSlipHandedOver);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-2 max-w-[260px]">
                        <div className="font-medium text-slate-900">{t.vendorName}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-1">
                          <span>{t.vendorTaxId || '-'} ·</span>
                          <select
                            value={t.creditTermDays}
                            aria-label={`เครดิต ${t.vendorName}`}
                            onChange={async (e) => {
                              const nextDays = parseCreditTermDays(e.target.value);
                              if (nextDays === t.creditTermDays) return;
                              try {
                                await onUpdateFull(t.id, {
                                  vendorName: t.vendorName,
                                  vendorTaxId: t.vendorTaxId,
                                  creditTermDays: nextDays,
                                  expectedBillingDate: t.expectedBillingDate,
                                  forecastAmount: t.forecastAmount,
                                  actualBillingDate: t.actualBillingDate,
                                  billingSlipNo: t.billingSlipNo,
                                  actualAmount: t.actualAmount,
                                  hasBillingSlipReceived: Boolean(t.hasBillingSlipReceived),
                                  billingSlipScanReceived: Boolean(t.billingSlipScanReceived),
                                  billingSlipHandedOver: Boolean(t.billingSlipHandedOver),
                                  billingSlipHandoverDate: t.billingSlipHandoverDate || '',
                                  billingSlipReceiver: t.billingSlipReceiver || '',
                                  billingMode: t.billingMode || 'all',
                                  selectedInvoiceIds: t.selectedInvoiceIds || [],
                                  carryOverInvoiceCount: t.carryOverInvoiceCount || 0,
                                  carryOverAmount: t.carryOverAmount || 0,
                                  hasVat: t.hasVat !== false,
                                  status: t.status,
                                  invoiceRefNote: t.invoiceRefNote,
                                  remarks: t.remarks,
                                });
                              } catch (err) {
                                console.error('Failed to update credit term:', err);
                                onError?.('อัปเดตเครดิตไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
                              }
                            }}
                            className={`font-sans text-[11px] bg-transparent border border-transparent hover:border-slate-300 focus:border-[#1e3a5f] focus:bg-white rounded px-0.5 py-0 cursor-pointer focus:outline-none ${
                              t.creditTermDays === 0 ? 'text-emerald-700 font-medium' : 'text-slate-600'
                            }`}
                          >
                            {CREDIT_TERM_PRESETS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                            {!PRESET_TERM_VALUES.has(t.creditTermDays) && (
                              <option value={t.creditTermDays}>
                                {formatCreditTermLabel(t.creditTermDays)}
                              </option>
                            )}
                          </select>
                          <span className="text-slate-300">·</span>
                          <button
                            type="button"
                            onClick={async () => {
                              const nextHasVat = t.hasVat === false;
                              try {
                                await onUpdateFull(t.id, {
                                  vendorName: t.vendorName,
                                  vendorTaxId: t.vendorTaxId,
                                  creditTermDays: t.creditTermDays,
                                  expectedBillingDate: t.expectedBillingDate,
                                  forecastAmount: t.forecastAmount,
                                  actualBillingDate: t.actualBillingDate,
                                  billingSlipNo: t.billingSlipNo,
                                  actualAmount: t.actualAmount,
                                  hasBillingSlipReceived: Boolean(t.hasBillingSlipReceived),
                                  billingSlipScanReceived: Boolean(t.billingSlipScanReceived),
                                  billingSlipHandedOver: Boolean(t.billingSlipHandedOver),
                                  billingSlipHandoverDate: t.billingSlipHandoverDate || '',
                                  billingSlipReceiver: t.billingSlipReceiver || '',
                                  billingMode: t.billingMode || 'all',
                                  selectedInvoiceIds: t.selectedInvoiceIds || [],
                                  carryOverInvoiceCount: t.carryOverInvoiceCount || 0,
                                  carryOverAmount: t.carryOverAmount || 0,
                                  hasVat: nextHasVat,
                                  status: t.status,
                                  invoiceRefNote: t.invoiceRefNote,
                                  remarks: t.remarks,
                                });
                              } catch (err) {
                                console.error('Failed to toggle VAT type:', err);
                                onError?.('เปลี่ยนประเภทภาษีไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
                              }
                            }}
                            title="คลิกเพื่อสลับระหว่าง มี VAT กับ ไม่มี VAT (ไม่นำไปเทียบกับรายงานภาษีซื้อ)"
                            className={`font-sans text-[11px] hover:underline cursor-pointer ${
                              t.hasVat === false
                                ? 'text-amber-700 font-medium'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {t.hasVat === false ? 'ไม่มี VAT' : 'มี VAT'}
                          </button>
                        </div>
                        {t.invoiceRefNote && (
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            อ้างอิง: {t.invoiceRefNote}
                          </div>
                        )}
                        {t.billingMode === 'selected' && (
                          <div className="text-[11px] text-[#1e3a5f] font-medium tabular-nums mt-0.5">
                            เลือกวางบิล {(t.selectedInvoiceIds || []).length} ใบ
                            {(t.carryOverInvoiceCount || 0) > 0 && (
                              <span className="text-amber-700">
                                {' '}· ข้ามงวด {t.carryOverInvoiceCount} ใบ (+
                                {formatMoney(t.carryOverAmount || 0)} บ.)
                              </span>
                            )}
                          </div>
                        )}
                        {t.remarks && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{t.remarks}</div>
                        )}
                      </td>
                      <td className="py-3 px-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {t.expectedBillingDate || '-'}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                        {formatMoney(t.forecastAmount)}
                      </td>
                      <td className="py-3 px-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {t.actualBillingDate ? (
                          <>
                            <div>{t.actualBillingDate}</div>
                            <div className="text-[11px] text-slate-500">
                              {t.billingSlipNo || '-'}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">ยังไม่ได้รับเอกสาร</span>
                        )}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold text-[#1e3a5f] whitespace-nowrap">
                        {t.actualAmount > 0 ? formatMoney(t.actualAmount) : '-'}
                      </td>
                      <td
                        className={`py-3 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                          t.status === 'awaiting'
                            ? 'text-slate-400'
                            : Math.abs(diff) <= 1
                            ? 'text-emerald-700'
                            : diff > 0
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {t.status === 'awaiting'
                          ? '-'
                          : `${diff > 0 ? '+' : ''}${formatMoney(diff)}`}
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <div className="space-y-1.5 text-[11px]">
                          <label className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                            <input
                              type="checkbox"
                              checked={received}
                              disabled={!onToggleDocFlags || togglingId === t.id}
                              onChange={() => handleToggleBillingDoc(t, 'received')}
                              className="rounded border-slate-300 text-[#1e3a5f] w-3.5 h-3.5 cursor-pointer disabled:opacity-50"
                            />
                            <span className={received ? 'text-[#1e3a5f] font-medium' : 'text-slate-500'}>
                              รับวางบิลแล้ว
                            </span>
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                            <input
                              type="checkbox"
                              checked={handedOver}
                              disabled={!onToggleDocFlags || togglingId === t.id}
                              onChange={() => handleToggleBillingDoc(t, 'handedOver')}
                              className="rounded border-slate-300 text-emerald-700 w-3.5 h-3.5 cursor-pointer disabled:opacity-50"
                            />
                            <span
                              className={
                                handedOver ? 'text-emerald-700 font-medium' : 'text-slate-500'
                              }
                            >
                              ส่งบัญชีแล้ว
                            </span>
                          </label>
                          {(!handedOver || scanWaiting) && (
                            <button
                              type="button"
                              disabled={!onToggleDocFlags || togglingId === t.id}
                              onClick={() => handleToggleBillingDoc(t, 'scan')}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border transition-colors cursor-pointer disabled:opacity-50 ${
                                scanWaiting
                                  ? 'bg-amber-50 border-amber-400 text-amber-800 hover:bg-amber-100'
                                  : 'bg-white border-slate-300 text-slate-600 hover:border-amber-400 hover:bg-amber-50/60 hover:text-amber-800'
                              }`}
                            >
                              <ScanLine className="w-3 h-3 shrink-0" />
                              {togglingId === t.id
                                ? 'กำลังบันทึก...'
                                : scanWaiting
                                ? 'ได้รับไฟล์สแกน · รอตัวจริง'
                                : 'ได้รับไฟล์สแกน รอตัวจริง'}
                            </button>
                          )}
                          {handedOver && (t.billingSlipHandoverDate || t.billingSlipReceiver) && (
                            <div className="text-[10px] text-slate-500 font-mono pl-5">
                              {t.billingSlipHandoverDate || ''}
                              {t.billingSlipReceiver ? ` · ${t.billingSlipReceiver}` : ''}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className={`py-3 px-2 font-medium whitespace-nowrap ${meta.textClass}`}>
                        {meta.label}
                      </td>
                      <td className="py-3 pl-2 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onLoadPeriodData && onUpdateSelection && (
                            <button
                              type="button"
                              onClick={() => setPickingTracker(t)}
                              className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium border rounded-md transition-colors ${
                                t.billingMode === 'selected'
                                  ? 'text-[#1e3a5f] bg-[#1e3a5f]/[0.06] border-[#1e3a5f]/40 hover:bg-[#1e3a5f]/10'
                                  : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                              }`}
                              title="เลือก Inv บางรายการหรือดึง Inv ค้างจากเดือนก่อน"
                            >
                              <ListChecks className="w-3.5 h-3.5" />
                              เลือก Inv
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openRecordModal(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1e3a5f] border border-slate-300 rounded-md hover:bg-slate-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            บันทึกวางบิลจริง
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForecast(t)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                            title="แก้ไขคาดการณ์"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(t.id)}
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
                      ไม่พบรายการตามสถานะที่เลือก
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Forecast Modal */}
      {showForecastModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForecast}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingTracker ? 'แก้ไขยอดคาดการณ์วางบิล' : 'เพิ่มรายการคาดการณ์วางบิล'}
              </h2>
              <button
                type="button"
                onClick={() => setShowForecastModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">ชื่อผู้ขาย *</label>
                <input
                  type="text"
                  required
                  value={forecastForm.vendorName}
                  onChange={(e) =>
                    setForecastForm((f) => ({ ...f, vendorName: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">เลขประจำตัวผู้เสียภาษี</label>
                  <input
                    type="text"
                    value={forecastForm.vendorTaxId}
                    onChange={(e) =>
                      setForecastForm((f) => ({ ...f, vendorTaxId: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">เงื่อนไขเครดิต</label>
                  <select
                    value={
                      PRESET_TERM_VALUES.has(parseCreditTermDays(forecastForm.creditTermDays))
                        ? String(parseCreditTermDays(forecastForm.creditTermDays))
                        : 'custom'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'custom') {
                        setForecastForm((f) => ({ ...f, creditTermDays: '90' }));
                      } else {
                        setForecastForm((f) => ({ ...f, creditTermDays: val }));
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {CREDIT_TERM_PRESETS.map((opt) => (
                      <option key={opt.value} value={String(opt.value)}>
                        {opt.value === 0 ? 'เงินสด (0 วัน)' : opt.label}
                      </option>
                    ))}
                    <option value="custom">กำหนดวันเอง</option>
                  </select>
                  {!PRESET_TERM_VALUES.has(parseCreditTermDays(forecastForm.creditTermDays)) && (
                    <input
                      type="number"
                      min="0"
                      max="365"
                      value={forecastForm.creditTermDays}
                      onChange={(e) =>
                        setForecastForm((f) => ({ ...f, creditTermDays: e.target.value }))
                      }
                      placeholder="ระบุจำนวนวัน เช่น 7, 90"
                      className="w-full mt-2 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">วันที่นัดวางบิล</label>
                  <input
                    type="text"
                    value={forecastForm.expectedBillingDate}
                    onChange={(e) =>
                      setForecastForm((f) => ({
                        ...f,
                        expectedBillingDate: e.target.value,
                      }))
                    }
                    placeholder="28/12/2569"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {forecastForm.hasVat ? 'ยอดคาดการณ์รวม VAT (บ.) *' : 'ยอดคาดการณ์ (ไม่มี VAT) (บ.) *'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={forecastForm.forecastAmount}
                    onChange={(e) =>
                      setForecastForm((f) => ({ ...f, forecastAmount: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={!forecastForm.hasVat}
                  onChange={(e) =>
                    setForecastForm((f) => ({ ...f, hasVat: !e.target.checked }))
                  }
                  className="mt-0.5 rounded border-slate-300 text-amber-600"
                />
                <div className="text-xs leading-relaxed">
                  <span className="font-medium text-slate-900">รายการนี้ไม่มีภาษีมูลค่าเพิ่ม (ไม่มี VAT)</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    ระบบจะไม่นำไปนับรวมเทียบกับรายงานภาษีซื้อ (ภ.พ.30) และจะไม่ถูกลบเมื่ออัปเดตยอดจากภาษีซื้อ แต่จะนับรวมในยอดรอจ่ายเงินให้ครบ
                  </p>
                </div>
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">อ้างอิงเลขที่ใบกำกับ / PO</label>
                <input
                  type="text"
                  value={forecastForm.invoiceRefNote}
                  onChange={(e) =>
                    setForecastForm((f) => ({ ...f, invoiceRefNote: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">หมายเหตุ</label>
                <input
                  type="text"
                  value={forecastForm.remarks}
                  onChange={(e) =>
                    setForecastForm((f) => ({ ...f, remarks: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForecastModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึกคาดการณ์'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Actual Billing Modal */}
      {recordingTracker && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveActual}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  บันทึกยอดวางบิลที่มาส่งจริง
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xs">
                  {recordingTracker.vendorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecordingTracker(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                <span className="text-slate-600">ยอดที่คาดการณ์ไว้สิ้นเดือน</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatMoney(recordingTracker.forecastAmount)} บ.
                </span>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">วันที่มาวางบิลจริง *</label>
                <input
                  type="text"
                  required
                  value={actualForm.actualBillingDate}
                  onChange={(e) =>
                    setActualForm((f) => ({ ...f, actualBillingDate: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">เลขที่ใบวางบิล (Billing Slip No.)</label>
                <input
                  type="text"
                  value={actualForm.billingSlipNo}
                  onChange={(e) =>
                    setActualForm((f) => ({ ...f, billingSlipNo: e.target.value }))
                  }
                  placeholder="เช่น BN-6812-001"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">ยอดรวมตามใบวางบิลจริง (บ.) *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={actualForm.actualAmount}
                  onChange={(e) =>
                    setActualForm((f) => ({ ...f, actualAmount: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-right"
                />
              </div>
              {actualForm.actualAmount && (
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-slate-600">ผลต่างเทียบคาดการณ์</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatMoney(
                      roundMoney(
                        (parseFloat(actualForm.actualAmount) || 0) -
                          recordingTracker.forecastAmount
                      )
                    )}{' '}
                    บ.
                  </span>
                </div>
              )}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                <p className="text-[11px] font-semibold text-slate-700">
                  สถานะเอกสารใบวางบิล (จัดซื้อ → บัญชี)
                </p>
                <div className="flex flex-wrap gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={actualForm.hasBillingSlipReceived}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setActualForm((f) => ({
                          ...f,
                          hasBillingSlipReceived: checked,
                          billingSlipScanReceived: checked ? false : f.billingSlipScanReceived,
                          billingSlipHandedOver: checked ? f.billingSlipHandedOver : false,
                          billingSlipHandoverDate: checked ? f.billingSlipHandoverDate : '',
                        }));
                      }}
                      className="rounded border-slate-300 text-[#1e3a5f] w-4 h-4"
                    />
                    <span>จัดซื้อรับใบวางบิลแล้ว (ตัวจริง)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={actualForm.billingSlipHandedOver}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setActualForm((f) => ({
                          ...f,
                          hasBillingSlipReceived: checked ? true : f.hasBillingSlipReceived,
                          billingSlipScanReceived: checked ? false : f.billingSlipScanReceived,
                          billingSlipHandedOver: checked,
                          billingSlipHandoverDate: checked
                            ? f.billingSlipHandoverDate || getCurrentThaiDateStr()
                            : '',
                          billingSlipReceiver: checked
                            ? f.billingSlipReceiver || accountingLead
                            : f.billingSlipReceiver,
                        }));
                      }}
                      className="rounded border-slate-300 text-emerald-700 w-4 h-4"
                    />
                    <span>ส่งมอบใบวางบิลให้บัญชีแล้ว</span>
                  </label>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setActualForm((f) => {
                        const nextScan = !f.billingSlipScanReceived;
                        return {
                          ...f,
                          billingSlipScanReceived: nextScan,
                          hasBillingSlipReceived: nextScan ? false : f.hasBillingSlipReceived,
                          billingSlipHandedOver: nextScan ? false : f.billingSlipHandedOver,
                          billingSlipHandoverDate: nextScan ? '' : f.billingSlipHandoverDate,
                        };
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                      actualForm.billingSlipScanReceived
                        ? 'bg-amber-50 border-amber-400 text-amber-800 hover:bg-amber-100'
                        : 'bg-white border-slate-300 text-slate-700 hover:border-amber-400 hover:bg-amber-50/60 hover:text-amber-800'
                    }`}
                  >
                    <ScanLine className="w-3.5 h-3.5 shrink-0" />
                    {actualForm.billingSlipScanReceived
                      ? 'ได้รับไฟล์สแกนแล้ว · รอเอกสารตัวจริง'
                      : 'กดระบุว่าได้รับไฟล์สแกน รอตัวจริง'}
                  </button>
                </div>
                {actualForm.billingSlipHandedOver && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        วันที่ส่งมอบบัญชี
                      </label>
                      <input
                        type="text"
                        value={actualForm.billingSlipHandoverDate}
                        onChange={(e) =>
                          setActualForm((f) => ({
                            ...f,
                            billingSlipHandoverDate: e.target.value,
                          }))
                        }
                        placeholder="27/12/2569"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        ผู้รับฝั่งบัญชี
                      </label>
                      <input
                        type="text"
                        value={actualForm.billingSlipReceiver}
                        onChange={(e) =>
                          setActualForm((f) => ({
                            ...f,
                            billingSlipReceiver: e.target.value,
                          }))
                        }
                        placeholder="ชื่อผู้รับ"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">หมายเหตุ (เช่น หักใบลดหนี้/บวกค่าขนส่ง)</label>
                <input
                  type="text"
                  value={actualForm.remarks}
                  onChange={(e) =>
                    setActualForm((f) => ({ ...f, remarks: e.target.value }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRecordingTracker(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึกเปรียบเทียบยอด'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Clear All Billing Trackers Confirmation Modal */}
      {showClearModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    ยืนยันล้างรายการวางบิลเดิม
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    ระบบจะลบรายการติดตามวางบิลทั้ง <strong className="font-semibold">{trackers.length}</strong>{' '}
                    ผู้ขายในงวด {formatPeriodLabel(period)} เพื่อล้างข้อมูลเก่าออก แล้วคุณสามารถกด{' '}
                    <strong className="font-semibold">อัปเดตยอดจากภาษีซื้อ</strong> เพื่อดึงยอดล่าสุดได้ทันที
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={clearing}
                onClick={() => setShowClearModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={handleConfirmClearAll}
                className="px-4 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {clearing ? 'กำลังล้าง...' : 'ยืนยันล้างรายการวางบิล'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Partial & Cross-month Invoice Picker Modal */}
      {pickingTracker && onLoadPeriodData && onUpdateSelection && (
        <BillingInvoicePickerModal
          tracker={pickingTracker}
          period={period}
          currentInvoices={invoices}
          allCurrentTrackers={trackers}
          onLoadPeriodData={onLoadPeriodData}
          onSave={handleSaveSelection}
          onClose={() => setPickingTracker(null)}
        />
      )}

      {/* Pull Unbilled Carry-over Invoices from Prior Months Modal */}
      {showCarryOverModal && onLoadPeriodData && (
        <CarryOverBillingModal
          period={period}
          currentTrackers={trackers}
          onLoadPeriodData={onLoadPeriodData}
          onAddBundles={handleAddCarryOverBundles}
          onClose={() => setShowCarryOverModal(false)}
        />
      )}
    </div>
  );
};
