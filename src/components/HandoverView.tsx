import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Printer,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CompanySettings,
  HandoverBatch,
  HandoverStatus,
  TaxInvoice,
} from '../types/tax';
import { HANDOVER_STATUS_META, roundMoney } from '../types/tax';
import {
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
} from '../lib/audit';

interface HandoverViewProps {
  ownerId: string;
  settings: CompanySettings;
  invoices: TaxInvoice[];
  batches: HandoverBatch[];
  preselectedIds: string[];
  onClearPreselected: () => void;
  onCreateBatch: (
    batch: Omit<HandoverBatch, 'id' | 'createdAt' | 'updatedAt'>,
    invoiceIds: string[]
  ) => Promise<void>;
  onUpdateStatus: (
    batchId: string,
    status: HandoverStatus,
    notes: string,
    linkedIds: string[]
  ) => Promise<void>;
  onDeleteBatch: (batchId: string, linkedIds: string[]) => Promise<void>;
}

export const HandoverView: React.FC<HandoverViewProps> = ({
  ownerId,
  settings,
  invoices,
  batches,
  preselectedIds,
  onClearPreselected,
  onCreateBatch,
  onUpdateStatus,
  onDeleteBatch,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(preselectedIds.length > 0);
  const [printingBatch, setPrintingBatch] = useState<HandoverBatch | null>(null);
  const [creating, setCreating] = useState(false);

  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const [pickedIds, setPickedIds] = useState<Set<string>>(
    () => new Set(preselectedIds)
  );
  const [batchForm, setBatchForm] = useState({
    handoverDate: getCurrentThaiDateStr(),
    senderName: settings.purchasingLead || 'ฝ่ายจัดซื้อ',
    receiverName: settings.accountingLead || 'ฝ่ายบัญชี',
    status: 'submitted' as 'draft' | 'submitted',
    hasTaxInvoice: true,
    hasGrn: true,
    hasPo: true,
    hasBillingSlip: false,
    notes: '',
  });

  // Week-by-week summary
  const weekSummaries = useMemo(() => {
    return [1, 2, 3, 4, 5].map((w) => {
      const list = invoices.filter((r) => r.weekNo === w);
      const ready = list.filter(
        (r) => r.verifyStatus === 'verified' && !r.handoverBatchId
      );
      const sent = list.filter((r) => Boolean(r.handoverBatchId));
      return {
        weekNo: w,
        count: list.length,
        readyCount: ready.length,
        sentCount: sent.length,
        base: roundMoney(list.reduce((s, r) => s + r.baseAmount, 0)),
        vat: roundMoney(list.reduce((s, r) => s + r.vatAmount, 0)),
        total: roundMoney(list.reduce((s, r) => s + r.totalAmount, 0)),
      };
    });
  }, [invoices]);

  const unassignedInvoices = useMemo(
    () => invoices.filter((r) => !r.handoverBatchId),
    [invoices]
  );

  const openCreateForWeek = (w: number) => {
    setSelectedWeek(w);
    const autoIds = invoices
      .filter(
        (r) =>
          r.weekNo === w &&
          !r.handoverBatchId &&
          (r.verifyStatus === 'verified' || (r.hasPhysicalDoc && r.hasGrnDoc))
      )
      .map((r) => r.id);
    setPickedIds(new Set(autoIds));
    setBatchForm((f) => ({
      ...f,
      handoverDate: getCurrentThaiDateStr(),
      senderName: settings.purchasingLead || 'ฝ่ายจัดซื้อ',
      receiverName: settings.accountingLead || 'ฝ่ายบัญชี',
      notes: '',
    }));
    setShowCreateModal(true);
  };

  const pickedList = useMemo(
    () => invoices.filter((r) => pickedIds.has(r.id)),
    [invoices, pickedIds]
  );

  const pickedTotals = useMemo(
    () => ({
      base: roundMoney(pickedList.reduce((s, r) => s + r.baseAmount, 0)),
      vat: roundMoney(pickedList.reduce((s, r) => s + r.vatAmount, 0)),
      total: roundMoney(pickedList.reduce((s, r) => s + r.totalAmount, 0)),
    }),
    [pickedList]
  );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pickedList.length === 0) return;
    setCreating(true);
    try {
      const seq = batches.filter((b) => b.weekNo === selectedWeek).length + 1;
      const batchNo = `HO-${settings.activePeriod.replace('-', '')}-W${selectedWeek}-${String(
        seq
      ).padStart(2, '0')}`;
      await onCreateBatch(
        {
          ownerId,
          batchNo,
          period: settings.activePeriod,
          weekNo: selectedWeek,
          handoverDate: batchForm.handoverDate,
          senderName: batchForm.senderName,
          receiverName: batchForm.receiverName,
          invoiceCount: pickedList.length,
          totalBaseAmount: pickedTotals.base,
          totalVatAmount: pickedTotals.vat,
          totalAmount: pickedTotals.total,
          status: batchForm.status,
          hasTaxInvoice: batchForm.hasTaxInvoice,
          hasGrn: batchForm.hasGrn,
          hasPo: batchForm.hasPo,
          hasBillingSlip: batchForm.hasBillingSlip,
          notes: batchForm.notes,
        },
        pickedList.map((r) => r.id)
      );
      setShowCreateModal(false);
      setPickedIds(new Set());
      onClearPreselected();
    } finally {
      setCreating(false);
    }
  };

  const togglePick = (id: string) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getLinkedInvoices = (batchId: string) =>
    invoices.filter((r) => r.handoverBatchId === batchId);

  return (
    <div className="space-y-6">
      {/* Screen Header */}
      <div className="no-print flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            งวดภาษี {formatPeriodLabel(settings.activePeriod)} · ใบนำส่งเอกสารซื้อจากฝ่ายจัดซื้อถึงฝ่ายบัญชี
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            สรุปรายสัปดาห์และส่งมอบเอกสารบัญชี
          </h1>
        </div>
        <button
          type="button"
          onClick={() => openCreateForWeek(1)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          สร้างใบนำส่งเอกสารใหม่
        </button>
      </div>

      {/* Weekly Summary Grid */}
      <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {weekSummaries.map((ws) => (
          <div
            key={ws.weekNo}
            className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  สัปดาห์ที่ {ws.weekNo}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {ws.count} รายการ
                </span>
              </div>
              <p className="mt-2 text-base font-mono font-semibold tabular-nums text-slate-900">
                {formatMoney(ws.total)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                VAT {formatMoney(ws.vat)} บ.
              </p>
              <p className="mt-2 text-xs text-slate-600 tabular-nums">
                ส่งแล้ว {ws.sentCount} · พร้อมส่ง {ws.readyCount}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openCreateForWeek(ws.weekNo)}
              disabled={ws.count === 0}
              className="mt-3 w-full py-1.5 text-xs font-medium text-[#1e3a5f] border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              จัดชุดส่งมอบ W{ws.weekNo}
            </button>
          </div>
        ))}
      </div>

      {/* Handover Batches Ledger */}
      <div className="no-print bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            รายการชุดใบนำส่งเอกสาร ({batches.length} ชุด)
          </h2>
          <ClipboardCheck className="w-4 h-4 text-slate-400" />
        </div>
        {batches.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            ยังไม่มีชุดใบนำส่งเอกสารในงวดนี้ กด “สร้างใบนำส่งเอกสารใหม่” หรือเลือกจากสรุปสัปดาห์ด้านบน
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <tr>
                  <th className="py-3 pl-5 pr-2 whitespace-nowrap">เลขที่ใบนำส่ง</th>
                  <th className="py-3 px-2 whitespace-nowrap">สัปดาห์ / วันที่ส่ง</th>
                  <th className="py-3 px-2 whitespace-nowrap">ผู้ส่ง / ผู้รับ</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">จำนวนใบ</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">VAT รวม</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">ยอดรวมสุทธิ</th>
                  <th className="py-3 px-2 whitespace-nowrap">สถานะ</th>
                  <th className="py-3 pl-2 pr-5 text-right whitespace-nowrap">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const meta = HANDOVER_STATUS_META[b.status];
                  const linked = getLinkedInvoices(b.id);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {b.batchNo}
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap text-slate-700 font-mono tabular-nums">
                        W{b.weekNo} · {b.handoverDate}
                      </td>
                      <td className="py-3 px-2 text-slate-700 whitespace-nowrap">
                        {b.senderName} → {b.receiverName}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums">
                        {linked.length || b.invoiceCount}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700">
                        {formatMoney(b.totalVatAmount)}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatMoney(b.totalAmount)}
                      </td>
                      <td className={`py-3 px-2 font-medium whitespace-nowrap ${meta.textClass}`}>
                        {meta.label}
                      </td>
                      <td className="py-3 pl-2 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintingBatch(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            พิมพ์ใบนำส่ง
                          </button>
                          {b.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(
                                  b.id,
                                  'submitted',
                                  b.notes,
                                  linked.map((r) => r.id)
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-md hover:bg-[#162d4a]"
                            >
                              <Send className="w-3.5 h-3.5" />
                              ยืนยันส่ง
                            </button>
                          )}
                          {b.status === 'submitted' && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateStatus(
                                    b.id,
                                    'acknowledged',
                                    b.notes,
                                    linked.map((r) => r.id)
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-300 bg-emerald-50 rounded-md hover:bg-emerald-100"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                บัญชีรับทราบ
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateStatus(
                                    b.id,
                                    'returned',
                                    b.notes,
                                    linked.map((r) => r.id)
                                  )
                                }
                                className="p-1.5 text-amber-700 hover:bg-amber-50 rounded-md"
                                title="ตีกลับแก้ไข"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {b.status !== 'acknowledged' && (
                            <button
                              type="button"
                              onClick={() =>
                                onDeleteBatch(
                                  b.id,
                                  linked.map((r) => r.id)
                                )
                              }
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50"
                              title="ลบชุดใบนำส่ง"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Handover Batch Modal */}
      {showCreateModal && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-lg font-semibold text-slate-900">
                สร้างใบนำส่งเอกสารภาษีซื้อให้ฝ่ายบัญชี
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  onClearPreselected();
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">สัปดาห์ที่</label>
                  <select
                    value={selectedWeek}
                    onChange={(e) => setSelectedWeek(Number(e.target.value))}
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
                  <label className="block font-medium text-slate-700 mb-1">วันที่ส่งมอบ</label>
                  <input
                    type="text"
                    value={batchForm.handoverDate}
                    onChange={(e) =>
                      setBatchForm((f) => ({ ...f, handoverDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ผู้ส่งมอบ (จัดซื้อ)</label>
                  <input
                    type="text"
                    value={batchForm.senderName}
                    onChange={(e) =>
                      setBatchForm((f) => ({ ...f, senderName: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ผู้รับมอบ (บัญชี)</label>
                  <input
                    type="text"
                    value={batchForm.receiverName}
                    onChange={(e) =>
                      setBatchForm((f) => ({ ...f, receiverName: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-5 py-2 border-y border-slate-200">
                <span className="font-medium text-slate-700">เอกสารที่แนบส่ง:</span>
                {(
                  [
                    ['hasTaxInvoice', 'ต้นฉบับใบกำกับภาษี'],
                    ['hasGrn', 'ใบรับสินค้า (GRN)'],
                    ['hasPo', 'ใบสั่งซื้อ (PO)'],
                    ['hasBillingSlip', 'สำเนาใบวางบิล'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchForm[key]}
                      onChange={(e) =>
                        setBatchForm((f) => ({ ...f, [key]: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-[#1e3a5f]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-slate-900">
                    เลือกรายการใบกำกับภาษีที่ยังไม่ถูกส่งมอบ ({unassignedInvoices.length} รายการ)
                  </span>
                  <span className="text-slate-600 tabular-nums">
                    เลือกแล้ว {pickedList.length} รายการ · รวม{' '}
                    <strong className="font-mono text-slate-900">
                      {formatMoney(pickedTotals.total)} บ.
                    </strong>
                  </span>
                </div>
                <div className="border border-slate-200 rounded-lg max-h-60 overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2 pl-3 pr-2 w-8" />
                        <th className="py-2 px-2">W / วันที่</th>
                        <th className="py-2 px-2">เลขที่ใบกำกับ</th>
                        <th className="py-2 px-2">ผู้ขาย</th>
                        <th className="py-2 px-2">GRN</th>
                        <th className="py-2 pl-2 pr-3 text-right">รวมสุทธิ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unassignedInvoices.map((inv) => (
                        <tr
                          key={inv.id}
                          onClick={() => togglePick(inv.id)}
                          className="cursor-pointer hover:bg-slate-50"
                        >
                          <td className="py-2 pl-3 pr-2">
                            <input
                              type="checkbox"
                              checked={pickedIds.has(inv.id)}
                              onChange={() => {}}
                              className="rounded border-slate-300 text-[#1e3a5f]"
                            />
                          </td>
                          <td className="py-2 px-2 font-mono whitespace-nowrap">
                            W{inv.weekNo} · {inv.invoiceDate}
                          </td>
                          <td className="py-2 px-2 font-mono font-medium">{inv.invoiceNo}</td>
                          <td className="py-2 px-2 truncate max-w-[200px]">{inv.vendorName}</td>
                          <td className="py-2 px-2 font-mono text-slate-500">
                            {inv.poGrnRef || '-'}
                          </td>
                          <td className="py-2 pl-2 pr-3 text-right font-mono tabular-nums">
                            {formatMoney(inv.totalAmount)}
                          </td>
                        </tr>
                      ))}
                      {unassignedInvoices.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            ทุกรายการในงวดนี้ถูกจัดเข้าใบนำส่งหมดแล้ว
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">หมายเหตุถึงฝ่ายบัญชี</label>
                  <input
                    type="text"
                    value={batchForm.notes}
                    onChange={(e) => setBatchForm((f) => ({ ...f, notes: e.target.value }))}
                    placeholder="เช่น เอกสารครบถ้วน พร้อมบันทึกบัญชีซื้อ"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">สถานะการสร้าง</label>
                  <select
                    value={batchForm.status}
                    onChange={(e) =>
                      setBatchForm((f) => ({
                        ...f,
                        status: e.target.value as 'draft' | 'submitted',
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="submitted">ส่งมอบให้บัญชีทันที</option>
                    <option value="draft">บันทึกเป็นฉบับร่าง</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  onClearPreselected();
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={creating || pickedList.length === 0}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {creating
                  ? 'กำลังสร้างใบนำส่ง...'
                  : `สร้างใบนำส่ง (${pickedList.length} รายการ)`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Formal A4 Cover Sheet Modal */}
      {printingBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="print-sheet bg-white rounded-xl w-full max-w-[210mm] border border-slate-200 shadow-xl my-4 print:my-0">
            <div className="no-print flex items-center justify-between px-6 py-3 border-b border-slate-200 bg-slate-50 rounded-t-xl">
              <span className="text-sm font-medium text-slate-700">
                ตัวอย่างใบนำส่งเอกสารก่อนพิมพ์ (A4)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-md hover:bg-[#162d4a]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  พิมพ์ / บันทึก PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPrintingBatch(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-8 text-slate-900 text-xs">
              <div className="text-center border-b-2 border-slate-900 pb-4 mb-5">
                <h2 className="text-lg font-bold tracking-tight">
                  ใบนำส่งเอกสารจัดซื้อและใบกำกับภาษีซื้อให้ฝ่ายบัญชี
                </h2>
                <p className="text-sm font-medium mt-1">{settings.companyName}</p>
                <p className="text-xs text-slate-600 font-mono mt-0.5">
                  เลขประจำตัวผู้เสียภาษี {settings.taxId || '-'} · สาขา {settings.branchCode}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 mb-5">
                <div className="space-y-1">
                  <p>
                    <span className="text-slate-500">เลขที่ใบนำส่ง:</span>{' '}
                    <strong className="font-mono">{printingBatch.batchNo}</strong>
                  </p>
                  <p>
                    <span className="text-slate-500">งวดภาษี / สัปดาห์:</span>{' '}
                    <strong>
                      {formatPeriodLabel(printingBatch.period)} (สัปดาห์ที่ {printingBatch.weekNo})
                    </strong>
                  </p>
                  <p>
                    <span className="text-slate-500">ผู้ส่งมอบ (จัดซื้อ):</span>{' '}
                    {printingBatch.senderName}
                  </p>
                </div>
                <div className="space-y-1">
                  <p>
                    <span className="text-slate-500">วันที่ส่งมอบ:</span>{' '}
                    <strong className="font-mono">{printingBatch.handoverDate}</strong>
                  </p>
                  <p>
                    <span className="text-slate-500">สถานะชุดเอกสาร:</span>{' '}
                    <strong>{HANDOVER_STATUS_META[printingBatch.status].label}</strong>
                  </p>
                  <p>
                    <span className="text-slate-500">ผู้รับมอบ (บัญชี):</span>{' '}
                    {printingBatch.receiverName}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-6 mb-5 py-2.5 px-3 border border-slate-300 bg-slate-50">
                <span className="font-semibold">เอกสารประกอบที่แนบส่ง:</span>
                <span>[{printingBatch.hasTaxInvoice ? '✓' : ' '}] ต้นฉบับใบกำกับภาษี</span>
                <span>[{printingBatch.hasGrn ? '✓' : ' '}] ใบรับสินค้า (GRN)</span>
                <span>[{printingBatch.hasPo ? '✓' : ' '}] ใบสั่งซื้อ (PO)</span>
                <span>[{printingBatch.hasBillingSlip ? '✓' : ' '}] สำเนาใบวางบิล</span>
              </div>

              <table className="w-full border border-slate-400 border-collapse text-[11px] mb-5">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="border border-slate-400 py-1.5 px-1.5 text-center w-8">#</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-left">วันที่</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-left">เลขที่ใบกำกับ</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-left">ชื่อผู้ขาย</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-left">เลขที่ GRN</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-right">ก่อนภาษี</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-right">VAT</th>
                    <th className="border border-slate-400 py-1.5 px-2 text-right">รวมสุทธิ</th>
                  </tr>
                </thead>
                <tbody>
                  {getLinkedInvoices(printingBatch.id).map((inv, idx) => (
                    <tr key={inv.id}>
                      <td className="border border-slate-400 py-1.5 px-1.5 text-center">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2 font-mono whitespace-nowrap">
                        {inv.invoiceDate}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2 font-mono whitespace-nowrap">
                        {inv.invoiceNo}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2">{inv.vendorName}</td>
                      <td className="border border-slate-400 py-1.5 px-2 font-mono">
                        {inv.poGrnRef || '-'}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2 text-right font-mono tabular-nums">
                        {formatMoney(inv.baseAmount)}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2 text-right font-mono tabular-nums">
                        {formatMoney(inv.vatAmount)}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2 text-right font-mono tabular-nums">
                        {formatMoney(inv.totalAmount)}
                      </td>
                    </tr>
                  ))}
                  {getLinkedInvoices(printingBatch.id).length === 0 && (
                    <tr>
                      <td
                        colSpan={8}
                        className="border border-slate-400 py-4 text-center text-slate-500"
                      >
                        (ไม่มีรายการใบกำกับภาษีที่ผูกกับชุดนี้)
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-semibold">
                  <tr>
                    <td
                      colSpan={5}
                      className="border border-slate-400 py-2 px-2 text-right"
                    >
                      รวมทั้งสิ้น ({getLinkedInvoices(printingBatch.id).length} รายการ)
                    </td>
                    <td className="border border-slate-400 py-2 px-2 text-right font-mono tabular-nums">
                      {formatMoney(printingBatch.totalBaseAmount)}
                    </td>
                    <td className="border border-slate-400 py-2 px-2 text-right font-mono tabular-nums">
                      {formatMoney(printingBatch.totalVatAmount)}
                    </td>
                    <td className="border border-slate-400 py-2 px-2 text-right font-mono tabular-nums">
                      {formatMoney(printingBatch.totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>

              {printingBatch.notes && (
                <p className="mb-8 text-xs">
                  <strong>หมายเหตุ:</strong> {printingBatch.notes}
                </p>
              )}

              <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs">
                <div className="space-y-6">
                  <div className="border-b border-slate-500 mx-4 h-6" />
                  <div>
                    <p className="font-semibold">ผู้ส่งมอบเอกสาร</p>
                    <p className="text-slate-600">{printingBatch.senderName} (ฝ่ายจัดซื้อ)</p>
                    <p className="text-slate-500 mt-1">วันที่ ____ / ____ / ______</p>
                  </div>
                </div>
                <div className="space-y-6">
                  <div className="border-b border-slate-500 mx-4 h-6" />
                  <div>
                    <p className="font-semibold">ผู้ตรวจสอบ</p>
                    <p className="text-slate-600">หัวหน้าฝ่ายจัดซื้อ / ธุรการ</p>
                    <p className="text-slate-500 mt-1">วันที่ ____ / ____ / ______</p>
                  </div>
                </div>
                <div className="space-y-6">
                  <div className="border-b border-slate-500 mx-4 h-6" />
                  <div>
                    <p className="font-semibold">ผู้รับมอบเอกสาร</p>
                    <p className="text-slate-600">{printingBatch.receiverName} (ฝ่ายบัญชี)</p>
                    <p className="text-slate-500 mt-1">วันที่ ____ / ____ / ______</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
