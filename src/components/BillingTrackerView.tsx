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
  CalendarClock,
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  RefreshCw,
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

interface BillingTrackerViewProps {
  ownerId: string;
  period: string;
  invoices: TaxInvoice[];
  trackers: BillingTracker[];
  loading: boolean;
  onCreate: (
    data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onBulkCreate: (
    items: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[]
  ) => Promise<void>;
  onRecordActual: (
    id: string,
    patch: Pick<
      BillingTracker,
      'actualBillingDate' | 'billingSlipNo' | 'actualAmount' | 'status' | 'remarks'
    >
  ) => Promise<void>;
  onUpdateFull: (
    id: string,
    patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export const BillingTrackerView: React.FC<BillingTrackerViewProps> = ({
  ownerId,
  period,
  invoices,
  trackers,
  loading,
  onCreate,
  onBulkCreate,
  onRecordActual,
  onUpdateFull,
  onDelete,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | BillingStatus>('all');
  const [syncing, setSyncing] = useState(false);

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
    invoiceRefNote: '',
    remarks: '',
  });

  // Record actual modal
  const [recordingTracker, setRecordingTracker] = useState<BillingTracker | null>(null);
  const [actualForm, setActualForm] = useState({
    actualBillingDate: getCurrentThaiDateStr(),
    billingSlipNo: '',
    actualAmount: '',
    remarks: '',
  });

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return trackers;
    return trackers.filter((t) => t.status === statusFilter);
  }, [trackers, statusFilter]);

  const summary = useMemo(() => {
    const forecastTotal = roundMoney(trackers.reduce((s, t) => s + t.forecastAmount, 0));
    const actualTotal = roundMoney(trackers.reduce((s, t) => s + t.actualAmount, 0));
    const receivedCount = trackers.filter((t) => t.status !== 'awaiting').length;
    const awaitingCount = trackers.filter((t) => t.status === 'awaiting').length;
    const variance = roundMoney(actualTotal - forecastTotal);
    const awaitingAmount = roundMoney(
      trackers
        .filter((t) => t.status === 'awaiting')
        .reduce((s, t) => s + t.forecastAmount, 0)
    );
    return {
      forecastTotal,
      actualTotal,
      receivedCount,
      awaitingCount,
      variance,
      awaitingAmount,
    };
  }, [trackers]);

  const chartData = useMemo(() => {
    return trackers.slice(0, 8).map((t) => ({
      vendor: t.vendorName.length > 14 ? `${t.vendorName.slice(0, 13)}…` : t.vendorName,
      คาดการณ์: t.forecastAmount,
      วางบิลจริง: t.actualAmount,
    }));
  }, [trackers]);

  const handleSyncFromInvoices = async () => {
    if (invoices.length === 0) return;
    setSyncing(true);
    try {
      const existingTaxIds = new Set(
        trackers.map((t) => t.vendorTaxId.replace(/\D/g, '') || t.vendorName.trim().toLowerCase())
      );

      const grouped = new Map<
        string,
        {
          vendorName: string;
          vendorTaxId: string;
          total: number;
          refs: string[];
        }
      >();

      for (const inv of invoices) {
        const key = inv.vendorTaxId.replace(/\D/g, '') || inv.vendorName.trim().toLowerCase();
        if (existingTaxIds.has(key)) continue;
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

      const [yr, mo] = period.split('-');
      const toCreate = Array.from(grouped.values()).map((g) => ({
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
        status: 'awaiting' as BillingStatus,
        invoiceRefNote: g.refs.join(', '),
        remarks: 'ดึงยอดคาดการณ์จากรายงานภาษีซื้ออัตโนมัติ',
      }));

      if (toCreate.length > 0) {
        await onBulkCreate(toCreate);
      }
    } finally {
      setSyncing(false);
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
      if (editingTracker) {
        const nextStatus = computeBillingStatus(
          fAmount,
          editingTracker.actualAmount,
          editingTracker.actualBillingDate
        );
        await onUpdateFull(editingTracker.id, {
          vendorName: forecastForm.vendorName,
          vendorTaxId: forecastForm.vendorTaxId,
          creditTermDays: Number(forecastForm.creditTermDays) || 30,
          expectedBillingDate: forecastForm.expectedBillingDate,
          forecastAmount: fAmount,
          actualBillingDate: editingTracker.actualBillingDate,
          billingSlipNo: editingTracker.billingSlipNo,
          actualAmount: editingTracker.actualAmount,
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
          creditTermDays: Number(forecastForm.creditTermDays) || 30,
          expectedBillingDate: forecastForm.expectedBillingDate,
          forecastAmount: fAmount,
          actualBillingDate: '',
          billingSlipNo: '',
          actualAmount: 0,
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
    setActualForm({
      actualBillingDate: t.actualBillingDate || getCurrentThaiDateStr(),
      billingSlipNo: t.billingSlipNo || '',
      actualAmount: t.actualAmount > 0 ? String(t.actualAmount) : String(t.forecastAmount),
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
      await onRecordActual(recordingTracker.id, {
        actualBillingDate: actualForm.actualBillingDate,
        billingSlipNo: actualForm.billingSlipNo,
        actualAmount: actualNum,
        status: nextStatus,
        remarks: actualForm.remarks,
      });
      setRecordingTracker(null);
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
            onClick={handleSyncFromInvoices}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            ดึงยอดคาดการณ์จากภาษีซื้อ
          </button>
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

      {/* 4-col Flat KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดคาดการณ์วางบิลสิ้นเดือน</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatMoney(summary.forecastTotal)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ทั้งหมด {trackers.length} ผู้ขาย
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดที่มาวางบิลจริง</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#1e3a5f]">
            {formatMoney(summary.actualTotal)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            รับใบวางบิลแล้ว {summary.receivedCount} ราย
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
      <div className="flex flex-wrap items-center gap-2">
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
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-2 max-w-[260px]">
                        <div className="font-medium text-slate-900">{t.vendorName}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {t.vendorTaxId || '-'} · เครดิต {t.creditTermDays} วัน
                        </div>
                        {t.invoiceRefNote && (
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            อ้างอิง: {t.invoiceRefNote}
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
                      <td className={`py-3 px-2 font-medium whitespace-nowrap ${meta.textClass}`}>
                        {meta.label}
                      </td>
                      <td className="py-3 pl-2 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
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
                    <td colSpan={8} className="py-10 text-center text-slate-500">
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
                  <label className="block font-medium text-slate-700 mb-1">เครดิตเทอม (วัน)</label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={forecastForm.creditTermDays}
                    onChange={(e) =>
                      setForecastForm((f) => ({ ...f, creditTermDays: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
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
                  <label className="block font-medium text-slate-700 mb-1">ยอดคาดการณ์รวม VAT (บ.) *</label>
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
    </div>
  );
};
