import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, RefreshCw, Search, X } from 'lucide-react';
import type { BillingTracker, TaxInvoice } from '../types/tax';
import { roundMoney } from '../types/tax';
import { formatMoney, formatPeriodLabel, getPreviousPeriods } from '../lib/audit';

export interface CarryOverVendorBundle {
  vendorKey: string;
  vendorName: string;
  vendorTaxId: string;
  invoiceIds: string[];
  carryOverCount: number;
  carryOverAmount: number;
  refs: string[];
}

interface CarryOverBillingModalProps {
  period: string;
  currentTrackers: BillingTracker[];
  onLoadPeriodData: (
    targetPeriod: string
  ) => Promise<{ invoices: TaxInvoice[]; trackers: BillingTracker[] }>;
  onAddBundles: (bundles: CarryOverVendorBundle[]) => Promise<void>;
  onClose: () => void;
}

const makeVendorKey = (taxId: string, name: string) =>
  taxId.replace(/\D/g, '') || name.trim().toLowerCase();

export const CarryOverBillingModal: React.FC<CarryOverBillingModalProps> = ({
  period,
  currentTrackers,
  onLoadPeriodData,
  onAddBundles,
  onClose,
}) => {
  const prevPeriods = useMemo(() => getPreviousPeriods(period, 12), [period]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(prevPeriods[0] || '');
  const [onlyUnbilled, setOnlyUnbilled] = useState(true);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [periodCache, setPeriodCache] = useState<
    Record<string, { invoices: TaxInvoice[]; trackers: BillingTracker[] }>
  >({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [knownInvoices, setKnownInvoices] = useState<Map<string, TaxInvoice>>(new Map());

  const alreadyInCurrentPeriodIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of currentTrackers) {
      for (const id of t.selectedInvoiceIds || []) {
        set.add(id);
      }
    }
    return set;
  }, [currentTrackers]);

  useEffect(() => {
    if (!selectedPeriod || periodCache[selectedPeriod]) return;
    let active = true;
    setLoading(true);
    setError('');
    (async () => {
      try {
        const data = await onLoadPeriodData(selectedPeriod);
        if (!active) return;
        setPeriodCache((prev) => ({ ...prev, [selectedPeriod]: data }));
        setKnownInvoices((prev) => {
          const next = new Map(prev);
          for (const inv of data.invoices) next.set(inv.id, inv);
          return next;
        });
      } catch (err) {
        if (!active) return;
        console.error('Failed to load prior period carry-over invoices:', err);
        setError('โหลดข้อมูลใบกำกับภาษีเดือนก่อนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedPeriod, periodCache, onLoadPeriodData]);

  const activeData = periodCache[selectedPeriod];

  const billedInPriorPeriod = useMemo(() => {
    const set = new Set<string>();
    if (!activeData) return set;
    for (const t of activeData.trackers) {
      if (t.billingMode === 'selected') {
        for (const id of t.selectedInvoiceIds || []) set.add(id);
      } else if (t.actualAmount > 0 || t.actualBillingDate.trim() || t.billingSlipHandedOver) {
        const vKey = makeVendorKey(t.vendorTaxId, t.vendorName);
        for (const inv of activeData.invoices) {
          if (makeVendorKey(inv.vendorTaxId, inv.vendorName) === vKey) {
            set.add(inv.id);
          }
        }
      }
    }
    return set;
  }, [activeData]);

  const visibleInvoices = useMemo(() => {
    if (!activeData) return [];
    const q = search.trim().toLowerCase();
    return activeData.invoices.filter((inv) => {
      const isAlreadyBilled =
        billedInPriorPeriod.has(inv.id) ||
        alreadyInCurrentPeriodIds.has(inv.id) ||
        Boolean(inv.billingSlipHandedOver);
      if (onlyUnbilled && isAlreadyBilled && !selectedIds.has(inv.id)) {
        return false;
      }
      if (!q) return true;
      return (
        inv.vendorName.toLowerCase().includes(q) ||
        inv.vendorTaxId.toLowerCase().includes(q) ||
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.poGrnRef.toLowerCase().includes(q)
      );
    });
  }, [
    activeData,
    billedInPriorPeriod,
    alreadyInCurrentPeriodIds,
    onlyUnbilled,
    selectedIds,
    search,
  ]);

  const bundles = useMemo(() => {
    const grouped = new Map<string, CarryOverVendorBundle>();
    for (const id of selectedIds) {
      const inv = knownInvoices.get(id);
      if (!inv) continue;
      const vKey = makeVendorKey(inv.vendorTaxId, inv.vendorName);
      const curr = grouped.get(vKey) || {
        vendorKey: vKey,
        vendorName: inv.vendorName,
        vendorTaxId: inv.vendorTaxId,
        invoiceIds: [],
        carryOverCount: 0,
        carryOverAmount: 0,
        refs: [],
      };
      curr.invoiceIds.push(inv.id);
      curr.carryOverCount += 1;
      curr.carryOverAmount = roundMoney(curr.carryOverAmount + inv.totalAmount);
      if (curr.refs.length < 6 && inv.invoiceNo && !curr.refs.includes(inv.invoiceNo)) {
        curr.refs.push(inv.invoiceNo);
      }
      grouped.set(vKey, curr);
    }
    return Array.from(grouped.values());
  }, [selectedIds, knownInvoices]);

  const totalSelectedAmount = useMemo(
    () => roundMoney(bundles.reduce((s, b) => s + b.carryOverAmount, 0)),
    [bundles]
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    if (visibleInvoices.length === 0) return;
    const allChecked = visibleInvoices.every((inv) => selectedIds.has(inv.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const inv of visibleInvoices) {
        if (allChecked) next.delete(inv.id);
        else next.add(inv.id);
      }
      return next;
    });
  };

  const handleConfirm = async () => {
    if (bundles.length === 0) return;
    setSaving(true);
    try {
      await onAddBundles(bundles);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              ดึงใบกำกับภาษีค้างวางบิลข้ามเดือน
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              เลือกรายการที่ตกค้างจากเดือนที่ผ่านมาเพื่อนำมาวางบิลในงวด {formatPeriodLabel(period)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-slate-600 flex items-center gap-1.5 whitespace-nowrap">
              <span>เลือกงวดที่ผ่านมา:</span>
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                {prevPeriods.map((p) => (
                  <option key={p} value={p}>
                    {formatPeriodLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyUnbilled}
                onChange={(e) => setOnlyUnbilled(e.target.checked)}
                className="rounded border-slate-300 text-[#1e3a5f]"
              />
              <span>เฉพาะที่ยังไม่วางบิล</span>
            </label>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาผู้ขาย / เลข Inv / GRN..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20"
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto min-h-[260px]">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#1e3a5f]" />
              กำลังโหลดใบกำกับภาษีงวด {formatPeriodLabel(selectedPeriod)}...
            </div>
          ) : error ? (
            <div className="p-10 text-center text-xs text-red-700">{error}</div>
          ) : visibleInvoices.length === 0 ? (
            <div className="p-12 text-center">
              <CalendarClock className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
              <p className="text-sm font-medium text-slate-800">
                ไม่พบใบกำกับค้างวางบิลในงวด {formatPeriodLabel(selectedPeriod)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                ลองเปลี่ยนเดือนก่อนหน้า หรือเอาติ๊ก “เฉพาะที่ยังไม่วางบิล” ออกเพื่อตรวจสอบทั้งหมด
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium sticky top-0 z-10">
                <tr>
                  <th className="py-2.5 pl-6 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={visibleInvoices.every((inv) => selectedIds.has(inv.id))}
                      onChange={toggleAllVisible}
                      className="rounded border-slate-300 text-[#1e3a5f] cursor-pointer"
                      aria-label="เลือกทั้งหมดที่แสดง"
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">วันที่</th>
                  <th className="py-2.5 px-2 min-w-[180px]">ผู้ขาย</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">เลขที่ Inv</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">รวม VAT (บ.)</th>
                  <th className="py-2.5 pl-2 pr-6 whitespace-nowrap">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleInvoices.map((inv) => {
                  const checked = selectedIds.has(inv.id);
                  const inCurrent = alreadyInCurrentPeriodIds.has(inv.id);
                  const billedPrior = billedInPriorPeriod.has(inv.id);
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => toggleId(inv.id)}
                      className={`cursor-pointer transition-colors ${
                        checked ? 'bg-[#1e3a5f]/[0.04]' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-2.5 pl-6 pr-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleId(inv.id)}
                          className="rounded border-slate-300 text-[#1e3a5f] cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {inv.invoiceDate || '-'}
                      </td>
                      <td className="py-2.5 px-2 text-slate-900 max-w-[230px] truncate">
                        {inv.vendorName}
                      </td>
                      <td className="py-2.5 px-2 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {inv.invoiceNo}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatMoney(inv.totalAmount)}
                      </td>
                      <td className="py-2.5 pl-2 pr-6 whitespace-nowrap text-[11px]">
                        {inCurrent ? (
                          <span className="text-red-700">ดึงมางวดนี้แล้ว</span>
                        ) : billedPrior ? (
                          <span className="text-slate-500">วางบิลงวดก่อนแล้ว</span>
                        ) : inv.billingSlipHandedOver ? (
                          <span className="text-emerald-700">ส่งบัญชีแล้ว</span>
                        ) : (
                          <span className="text-amber-700 font-medium">
                            ค้างจาก {formatPeriodLabel(inv.period, true)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-700 tabular-nums">
            เลือกไว้ <strong className="font-mono text-slate-900">{selectedIds.size}</strong> ใบ ·{' '}
            <strong className="font-mono text-slate-900">{bundles.length}</strong> ผู้ขาย · ยอดรวม{' '}
            <strong className="font-mono text-[#1e3a5f]">{formatMoney(totalSelectedAmount)}</strong>{' '}
            บาท
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={saving || bundles.length === 0}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'กำลังเพิ่มรายการ...' : 'เพิ่มเข้ารายการวางบิล'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
