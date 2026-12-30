import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, RefreshCw, Search, X } from 'lucide-react';
import type { BillingTracker, TaxInvoice } from '../types/tax';
import { roundMoney } from '../types/tax';
import { formatMoney, formatPeriodLabel, getPreviousPeriods } from '../lib/audit';

export interface BillingSelectionSavePayload {
  billingMode: 'all' | 'selected';
  selectedInvoiceIds: string[];
  carryOverInvoiceCount: number;
  carryOverAmount: number;
  forecastAmount: number;
  invoiceRefNote: string;
}

interface BillingInvoicePickerModalProps {
  tracker: BillingTracker;
  period: string;
  currentInvoices: TaxInvoice[];
  allCurrentTrackers: BillingTracker[];
  onLoadPeriodData: (
    targetPeriod: string
  ) => Promise<{ invoices: TaxInvoice[]; trackers: BillingTracker[] }>;
  onSave: (payload: BillingSelectionSavePayload) => Promise<void>;
  onClose: () => void;
}

const makeVendorKey = (taxId: string, name: string) =>
  taxId.replace(/\D/g, '') || name.trim().toLowerCase();

export const BillingInvoicePickerModal: React.FC<BillingInvoicePickerModalProps> = ({
  tracker,
  period,
  currentInvoices,
  allCurrentTrackers,
  onLoadPeriodData,
  onSave,
  onClose,
}) => {
  const prevPeriods = useMemo(() => getPreviousPeriods(period, 12), [period]);
  const [activeTab, setActiveTab] = useState<'current' | 'carryover'>('current');
  const [search, setSearch] = useState('');
  const [carryPeriod, setCarryPeriod] = useState<string>(prevPeriods[0] || '');
  const [onlyUnbilled, setOnlyUnbilled] = useState(true);
  const [loadingPeriod, setLoadingPeriod] = useState(false);
  const [periodError, setPeriodError] = useState('');
  const [saving, setSaving] = useState(false);

  // Cache fetched prior-period invoices & trackers inside modal session
  const [periodCache, setPeriodCache] = useState<
    Record<string, { invoices: TaxInvoice[]; trackers: BillingTracker[] }>
  >({});

  const targetVendorKey = useMemo(
    () => makeVendorKey(tracker.vendorTaxId, tracker.vendorName),
    [tracker.vendorTaxId, tracker.vendorName]
  );

  // Invoices of this vendor in the current period
  const vendorCurrentInvoices = useMemo(
    () =>
      currentInvoices.filter(
        (inv) => makeVendorKey(inv.vendorTaxId, inv.vendorName) === targetVendorKey
      ),
    [currentInvoices, targetVendorKey]
  );

  // Lookup of invoice IDs already selected in OTHER trackers in current period
  const assignedInOtherCurrentTrackers = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of allCurrentTrackers) {
      if (t.id === tracker.id) continue;
      for (const id of t.selectedInvoiceIds || []) {
        map.set(id, t.vendorName);
      }
    }
    return map;
  }, [allCurrentTrackers, tracker.id]);

  // Selected invoice map (id -> TaxInvoice) so carry-over selections persist across period switches
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (tracker.billingMode === 'selected' && (tracker.selectedInvoiceIds || []).length > 0) {
      return new Set(tracker.selectedInvoiceIds);
    }
    return new Set(vendorCurrentInvoices.map((inv) => inv.id));
  });

  const [knownInvoiceMap, setKnownInvoiceMap] = useState<Map<string, TaxInvoice>>(() => {
    const m = new Map<string, TaxInvoice>();
    for (const inv of currentInvoices) m.set(inv.id, inv);
    return m;
  });

  // Load selected carry-over period on demand
  useEffect(() => {
    if (activeTab !== 'carryover' || !carryPeriod) return;
    if (periodCache[carryPeriod]) return;
    let active = true;
    setLoadingPeriod(true);
    setPeriodError('');
    (async () => {
      try {
        const data = await onLoadPeriodData(carryPeriod);
        if (!active) return;
        setPeriodCache((prev) => ({ ...prev, [carryPeriod]: data }));
        setKnownInvoiceMap((prev) => {
          const next = new Map(prev);
          for (const inv of data.invoices) next.set(inv.id, inv);
          return next;
        });
      } catch (err) {
        if (!active) return;
        console.error('Failed to load prior period invoices:', err);
        setPeriodError('โหลดข้อมูลใบกำกับเดือนก่อนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      } finally {
        if (active) setLoadingPeriod(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab, carryPeriod, periodCache, onLoadPeriodData]);

  // Also auto-preload prior periods referenced by existing selectedInvoiceIds so totals are exact
  useEffect(() => {
    const hasUnknownSelected = Array.from(selectedIds).some((id) => !knownInvoiceMap.has(id));
    if (!hasUnknownSelected) return;
    let active = true;
    (async () => {
      for (const p of prevPeriods.slice(0, 6)) {
        if (periodCache[p]) continue;
        try {
          const data = await onLoadPeriodData(p);
          if (!active) return;
          setPeriodCache((prev) => ({ ...prev, [p]: data }));
          setKnownInvoiceMap((prev) => {
            const next = new Map(prev);
            for (const inv of data.invoices) next.set(inv.id, inv);
            return next;
          });
        } catch {
          // ignore silent background lookup errors
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Determine which invoices from the selected carry-over period belong to this vendor
  const carryPeriodData = periodCache[carryPeriod];

  const assignedInPriorPeriod = useMemo(() => {
    const set = new Set<string>();
    if (!carryPeriodData) return set;
    for (const t of carryPeriodData.trackers) {
      if (t.billingMode === 'selected') {
        for (const id of t.selectedInvoiceIds || []) set.add(id);
      } else if (t.actualAmount > 0 || t.actualBillingDate.trim() || t.billingSlipHandedOver) {
        // Legacy tracker billed all invoices for that vendor in that period
        const vKey = makeVendorKey(t.vendorTaxId, t.vendorName);
        for (const inv of carryPeriodData.invoices) {
          if (makeVendorKey(inv.vendorTaxId, inv.vendorName) === vKey) {
            set.add(inv.id);
          }
        }
      }
    }
    return set;
  }, [carryPeriodData]);

  const visibleCurrentRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorCurrentInvoices.filter((inv) => {
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.poGrnRef.toLowerCase().includes(q) ||
        inv.invoiceDate.toLowerCase().includes(q)
      );
    });
  }, [vendorCurrentInvoices, search]);

  const visibleCarryRows = useMemo(() => {
    if (!carryPeriodData) return [];
    const q = search.trim().toLowerCase();
    return carryPeriodData.invoices.filter((inv) => {
      if (makeVendorKey(inv.vendorTaxId, inv.vendorName) !== targetVendorKey) return false;
      const alreadyBilledElsewhere =
        assignedInPriorPeriod.has(inv.id) ||
        assignedInOtherCurrentTrackers.has(inv.id) ||
        Boolean(inv.billingSlipHandedOver);
      if (onlyUnbilled && alreadyBilledElsewhere && !selectedIds.has(inv.id)) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.poGrnRef.toLowerCase().includes(q) ||
        inv.invoiceDate.toLowerCase().includes(q)
      );
    });
  }, [
    carryPeriodData,
    targetVendorKey,
    assignedInPriorPeriod,
    assignedInOtherCurrentTrackers,
    onlyUnbilled,
    selectedIds,
    search,
  ]);

  const selectionSummary = useMemo(() => {
    let curCount = 0;
    let curAmount = 0;
    let carryCount = 0;
    let carryAmount = 0;
    const refs: string[] = [];

    for (const id of selectedIds) {
      const inv = knownInvoiceMap.get(id);
      if (!inv) continue;
      if (inv.period === period) {
        curCount += 1;
        curAmount = roundMoney(curAmount + inv.totalAmount);
      } else {
        carryCount += 1;
        carryAmount = roundMoney(carryAmount + inv.totalAmount);
      }
      if (refs.length < 6 && inv.invoiceNo && !refs.includes(inv.invoiceNo)) {
        refs.push(inv.invoiceNo);
      }
    }

    const totalCount = curCount + carryCount;
    const totalAmount = roundMoney(curAmount + carryAmount);
    const extraCount = totalCount > refs.length ? totalCount - refs.length : 0;
    const carrySuffix = carryCount > 0 ? ` (+ข้ามงวด ${carryCount} ใบ)` : '';
    const refNote = [
      refs.join(', '),
      extraCount > 0 ? `และอีก ${extraCount} ใบ` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .concat(carrySuffix)
      .slice(0, 200);

    return { curCount, curAmount, carryCount, carryAmount, totalCount, totalAmount, refNote };
  }, [selectedIds, knownInvoiceMap, period]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleVisibleAll = (rows: TaxInvoice[]) => {
    if (rows.length === 0) return;
    const allChecked = rows.every((r) => selectedIds.has(r.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const r of rows) {
        if (allChecked) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  };

  const handleSaveSelected = async () => {
    setSaving(true);
    try {
      await onSave({
        billingMode: 'selected',
        selectedInvoiceIds: Array.from(selectedIds),
        carryOverInvoiceCount: selectionSummary.carryCount,
        carryOverAmount: selectionSummary.carryAmount,
        forecastAmount: selectionSummary.totalAmount,
        invoiceRefNote: selectionSummary.refNote,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleResetToAll = async () => {
    setSaving(true);
    try {
      const total = roundMoney(
        vendorCurrentInvoices.reduce((s, inv) => s + inv.totalAmount, 0)
      );
      const refs = vendorCurrentInvoices
        .slice(0, 4)
        .map((inv) => inv.invoiceNo)
        .filter(Boolean)
        .join(', ');
      await onSave({
        billingMode: 'all',
        selectedInvoiceIds: [],
        carryOverInvoiceCount: 0,
        carryOverAmount: 0,
        forecastAmount: total,
        invoiceRefNote: refs.slice(0, 200),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              เลือกใบกำกับภาษี (Inv) ที่ต้องการวางบิล
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {tracker.vendorName} · งวดวางบิล {formatPeriodLabel(period)}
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

        {/* Mode tabs & controls */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('current')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'current'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              งวดปัจจุบัน ({formatPeriodLabel(period, true)}) · {vendorCurrentInvoices.length} ใบ
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('carryover')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'carryover'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ค้างจากเดือนก่อน (ข้ามงวด)
              {selectionSummary.carryCount > 0 ? ` · +${selectionSummary.carryCount}` : ''}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'carryover' && (
              <>
                <select
                  value={carryPeriod}
                  onChange={(e) => setCarryPeriod(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
                >
                  {prevPeriods.map((p) => (
                    <option key={p} value={p}>
                      {formatPeriodLabel(p)}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={onlyUnbilled}
                    onChange={(e) => setOnlyUnbilled(e.target.checked)}
                    className="rounded border-slate-300 text-[#1e3a5f]"
                  />
                  <span>เฉพาะที่ยังไม่วางบิล</span>
                </label>
              </>
            )}
            <div className="relative w-full sm:w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาเลข Inv / GRN..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20"
              />
            </div>
          </div>
        </div>

        {/* Table body */}
        <div className="flex-1 overflow-auto min-h-[260px]">
          {activeTab === 'carryover' && loadingPeriod ? (
            <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#1e3a5f]" />
              กำลังโหลดใบกำกับภาษีงวด {formatPeriodLabel(carryPeriod)}...
            </div>
          ) : activeTab === 'carryover' && periodError ? (
            <div className="p-10 text-center text-xs text-red-700">{periodError}</div>
          ) : (() => {
            const rows = activeTab === 'current' ? visibleCurrentRows : visibleCarryRows;
            if (rows.length === 0) {
              return (
                <div className="p-12 text-center">
                  <CalendarClock className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
                  <p className="text-sm font-medium text-slate-800">
                    {activeTab === 'current'
                      ? 'ไม่พบใบกำกับภาษีของผู้ขายรายนี้ในงวดปัจจุบัน'
                      : `ไม่พบใบกำกับค้างวางบิลของ ${tracker.vendorName} ในงวด ${formatPeriodLabel(carryPeriod)}`}
                  </p>
                  {activeTab === 'carryover' && onlyUnbilled && (
                    <p className="text-xs text-slate-500 mt-1">
                      ลองเอาติ๊ก “เฉพาะที่ยังไม่วางบิล” ออก หรือเปลี่ยนเดือนก่อนหน้า
                    </p>
                  )}
                </div>
              );
            }
            const allChecked = rows.every((r) => selectedIds.has(r.id));
            return (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 pl-6 pr-2 w-10">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={() => toggleVisibleAll(rows)}
                        className="rounded border-slate-300 text-[#1e3a5f] cursor-pointer"
                        aria-label="เลือกทั้งหมดที่แสดง"
                      />
                    </th>
                    <th className="py-2.5 px-2 whitespace-nowrap">วันที่</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">เลขที่ Inv</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">PO / GRN</th>
                    <th className="py-2.5 px-2 text-right whitespace-nowrap">รวม VAT (บ.)</th>
                    <th className="py-2.5 pl-2 pr-6 whitespace-nowrap">สถานะ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((inv) => {
                    const checked = selectedIds.has(inv.id);
                    const otherVendor = assignedInOtherCurrentTrackers.get(inv.id);
                    const billedInPrior =
                      activeTab === 'carryover' && assignedInPriorPeriod.has(inv.id);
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
                        <td className="py-2.5 px-2 font-mono font-medium text-slate-900 whitespace-nowrap">
                          {inv.invoiceNo}
                        </td>
                        <td className="py-2.5 px-2 font-mono text-slate-600 max-w-[180px] truncate">
                          {inv.poGrnRef || '-'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {formatMoney(inv.totalAmount)}
                        </td>
                        <td className="py-2.5 pl-2 pr-6 whitespace-nowrap text-[11px]">
                          {otherVendor ? (
                            <span className="text-red-700">เลือกอยู่ในใบวางบิลอื่น</span>
                          ) : billedInPrior ? (
                            <span className="text-slate-500">วางบิลในงวดก่อนแล้ว</span>
                          ) : inv.billingSlipHandedOver ? (
                            <span className="text-emerald-700">ส่งวางบิลบัญชีแล้ว</span>
                          ) : activeTab === 'carryover' ? (
                            <span className="text-amber-700 font-medium">
                              ค้างจาก {formatPeriodLabel(inv.period, true)}
                            </span>
                          ) : inv.hasPhysicalDoc && inv.hasGrnDoc ? (
                            <span className="text-emerald-700">เอกสารครบ</span>
                          ) : (
                            <span className="text-slate-500">รอตรวจเอกสาร</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}
        </div>

        {/* Footer summary */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-700 space-y-0.5 tabular-nums">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>
                งวดนี้:{' '}
                <strong className="font-mono text-slate-900">{selectionSummary.curCount}</strong> ใบ (
                {formatMoney(selectionSummary.curAmount)})
              </span>
              {selectionSummary.carryCount > 0 && (
                <span className="text-amber-800">
                  ข้ามงวด:{' '}
                  <strong className="font-mono">{selectionSummary.carryCount}</strong> ใบ (+
                  {formatMoney(selectionSummary.carryAmount)})
                </span>
              )}
            </div>
            <div className="text-sm font-semibold text-[#1e3a5f]">
              ยอดวางบิลที่เลือก ({selectionSummary.totalCount} ใบ):{' '}
              <span className="font-mono">{formatMoney(selectionSummary.totalAmount)}</span> บ.
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
            {tracker.billingMode === 'selected' && vendorCurrentInvoices.length > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={handleResetToAll}
                className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                กลับไปใช้ทุกใบในงวด
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSelected}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'กำลังบันทึก...' : 'บันทึกเงื่อนไขวางบิล'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
