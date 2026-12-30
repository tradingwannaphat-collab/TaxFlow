import React, { useMemo } from 'react';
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
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  RefreshCw,
  Send,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BillingTracker,
  DocIssue,
  HandoverBatch,
  SupplierPayment,
  TaxInvoice,
} from '../types/tax';
import { roundMoney } from '../types/tax';
import {
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
  getSortableDateKey,
} from '../lib/audit';
import { buildReconciliationPlan, type ReconciliationPlan } from '../lib/reconcile';

interface OverviewViewProps {
  ownerId: string;
  period: string;
  invoices: TaxInvoice[];
  batches: HandoverBatch[];
  billings: BillingTracker[];
  payments: SupplierPayment[];
  docIssues?: DocIssue[];
  loading: boolean;
  onNavigate: (tab: 'verify' | 'issues' | 'handover' | 'billing' | 'payments') => void;
  onReconcileAll?: (plan: ReconciliationPlan) => Promise<void>;
  onLoadSample: () => Promise<void>;
  seeding: boolean;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  ownerId,
  period,
  invoices,
  batches,
  billings,
  payments,
  docIssues = [],
  loading,
  onNavigate,
  onReconcileAll,
  onLoadSample,
  seeding,
}) => {
  const [showReconcileModal, setShowReconcileModal] = React.useState(false);
  const [reconciling, setReconciling] = React.useState(false);

  const reconcilePlan = useMemo(
    () =>
      buildReconciliationPlan({
        ownerId,
        period,
        invoices,
        billings,
        payments,
      }),
    [ownerId, period, invoices, billings, payments]
  );

  const handleConfirmReconcile = async () => {
    if (!onReconcileAll) return;
    setReconciling(true);
    try {
      await onReconcileAll(reconcilePlan);
      setShowReconcileModal(false);
    } finally {
      setReconciling(false);
    }
  };

  const stats = useMemo(() => {
    const base = roundMoney(invoices.reduce((s, r) => s + r.baseAmount, 0));
    const vat = roundMoney(invoices.reduce((s, r) => s + r.vatAmount, 0));
    const total = roundMoney(invoices.reduce((s, r) => s + r.totalAmount, 0));
    const verifiedCount = invoices.filter(
      (r) => r.verifyStatus === 'verified' || r.verifyStatus === 'handed_over'
    ).length;
    const handedOverCount = invoices.filter((r) => r.verifyStatus === 'handed_over').length;
    const issueCount = invoices.filter(
      (r) => r.verifyStatus === 'issue' || r.auditFlags.length > 0
    ).length;
    const missingGrnCount = invoices.filter((r) => !r.hasGrnDoc).length;
    const missingPhysicalCount = invoices.filter((r) => !r.hasPhysicalDoc).length;

    const forecastTotal = roundMoney(billings.reduce((s, b) => s + b.forecastAmount, 0));
    const actualTotal = roundMoney(billings.reduce((s, b) => s + b.actualAmount, 0));
    const awaitingBilling = billings.filter((b) => b.status === 'awaiting').length;
    const billingVariance = roundMoney(actualTotal - forecastTotal);
    const billingSlipScanWaitingCount = billings.filter((b) =>
      Boolean(b.billingSlipScanReceived)
    ).length;
    const billingSlipReceivedCount = billings.filter(
      (b) => !b.billingSlipScanReceived && (Boolean(b.hasBillingSlipReceived) || b.status !== 'awaiting')
    ).length;
    const billingSlipHandedOverCount = billings.filter((b) =>
      Boolean(b.billingSlipHandedOver)
    ).length;
    const invBillingReceivedCount = invoices.filter((r) =>
      Boolean(r.hasBillingSlipReceived)
    ).length;
    const invBillingHandedOverCount = invoices.filter((r) =>
      Boolean(r.billingSlipHandedOver)
    ).length;

    const activePayments = payments.filter((p) => p.status !== 'cancelled');
    const paidRows = activePayments.filter((p) => p.status === 'paid');
    const paidAmount = roundMoney(paidRows.reduce((s, p) => s + p.netAmount, 0));
    const unpaidAmount = roundMoney(
      activePayments
        .filter((p) => p.status === 'pending' || p.status === 'partial')
        .reduce((s, p) => s + p.netAmount, 0)
    );

    const todayKey = getSortableDateKey(getCurrentThaiDateStr());
    const activeDocIssues = docIssues.filter(
      (d) => d.status === 'open' || d.status === 'following_up' || d.status === 'waiting_sender'
    );
    const overdueDocIssues = activeDocIssues.filter((d) => {
      const k = getSortableDateKey(d.followUpDate);
      return Boolean(k && todayKey && k < todayKey);
    }).length;
    const waitingDocIssues = activeDocIssues.filter(
      (d) => d.status === 'open' || d.status === 'waiting_sender'
    ).length;
    const resolvedDocIssues = docIssues.filter((d) => d.status === 'resolved').length;

    return {
      base,
      vat,
      total,
      verifiedCount,
      handedOverCount,
      issueCount,
      missingGrnCount,
      missingPhysicalCount,
      forecastTotal,
      actualTotal,
      awaitingBilling,
      billingVariance,
      billingSlipScanWaitingCount,
      billingSlipReceivedCount,
      billingSlipHandedOverCount,
      invBillingReceivedCount,
      invBillingHandedOverCount,
      paidCount: paidRows.length,
      totalPayCount: activePayments.length,
      paidAmount,
      unpaidAmount,
      activeDocIssuesCount: activeDocIssues.length,
      overdueDocIssues,
      waitingDocIssues,
      resolvedDocIssues,
    };
  }, [invoices, billings, payments, docIssues]);

  const weeklyChartData = useMemo(() => {
    return [1, 2, 3, 4, 5].map((w) => {
      const subset = invoices.filter((r) => r.weekNo === w);
      const verified = subset.filter(
        (r) => r.verifyStatus === 'verified' || r.verifyStatus === 'handed_over'
      ).length;
      const pending = subset.filter((r) => r.verifyStatus === 'pending').length;
      const issue = subset.filter((r) => r.verifyStatus === 'issue').length;
      return {
        week: `สัปดาห์ ${w}`,
        ตรวจแล้ว: verified,
        รอตรวจ: pending,
        แก้ไข: issue,
      };
    });
  }, [invoices]);

  const billingChartData = useMemo(() => {
    return billings.slice(0, 6).map((b) => ({
      vendor:
        b.vendorName.length > 16 ? `${b.vendorName.slice(0, 15)}…` : b.vendorName,
      คาดการณ์: b.forecastAmount,
      วางบิลจริง: b.actualAmount,
    }));
  }, [billings]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-lg" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-80 bg-white border border-slate-200 rounded-lg" />
          <div className="h-80 bg-white border border-slate-200 rounded-lg" />
        </div>
      </div>
    );
  }

  const isEmpty = invoices.length === 0 && billings.length === 0;

  return (
    <div className="space-y-6">
      {/* Header summary intro */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            ภาพรวมประจำงวดภาษี {formatPeriodLabel(period)}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            สรุปการตรวจรับเอกสารภาษีซื้อและยอดวางบิล
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isEmpty && (
            <button
              type="button"
              disabled={seeding}
              onClick={onLoadSample}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {seeding ? 'กำลังนำเข้าตัวอย่าง...' : 'โหลดตัวอย่าง ธ.ค. 2569'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('verify')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            ไปหน้าตรวจสอบภาษีซื้อ
          </button>
        </div>
      </div>

      {/* 4-column flat KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ยอดก่อนภาษีซื้อรวม</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatMoney(stats.base)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {invoices.length} รายการใบกำกับภาษี
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ภาษีซื้อ (VAT 7%)</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#1e3a5f]">
            {formatMoney(stats.vat)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            รวมสุทธิ {formatMoney(stats.total)} บ.
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">ความคืบหน้าตรวจเอกสาร</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
            {stats.verifiedCount} / {invoices.length}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ส่งมอบบัญชีแล้ว {stats.handedOverCount} รายการ · {batches.length} ชุด
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">คาดการณ์วางบิลสิ้นเดือน</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatMoney(stats.forecastTotal)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {billings.length > 0
              ? `รับวางบิล ${stats.billingSlipReceivedCount}/${billings.length} · ส่งบัญชี ${stats.billingSlipHandedOverCount}${
                  stats.billingSlipScanWaitingCount > 0
                    ? ` · สแกนรอตัวจริง ${stats.billingSlipScanWaitingCount}`
                    : ''
                }`
              : `รับวางบิล ${stats.invBillingReceivedCount} · ส่งบัญชี ${stats.invBillingHandedOverCount} ใบ`}
          </p>
        </div>
      </div>

      {/* 3-Page Reconciliation Panel separating VAT vs Non-VAT */}
      {!isEmpty && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ตรวจสอบยอดตรงกันระหว่างหน้า (แยกมี VAT / ไม่มี VAT)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                รายงานภาษีซื้อเทียบกับวางบิลส่วนที่มี VAT · สรุปการจ่ายเทียบกับวางบิลรวมทั้งหมด (มี VAT + ไม่มี VAT)
              </p>
            </div>
            {reconcilePlan.isFullyMatched ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                ยอดทั้ง 3 หน้าตรงกันแล้ว
              </span>
            ) : onReconcileAll && reconcilePlan.hasAnyChanges ? (
              <button
                type="button"
                onClick={() => setShowReconcileModal(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                ซิงก์ยอดให้ตรงทั้งหมด
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('verify')}
              className="p-4 text-left hover:bg-slate-50/60 transition-colors"
            >
              <p className="text-slate-500">1. ตรวจสอบภาษีซื้อ (เฉพาะมี VAT)</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                {formatMoney(reconcilePlan.taxInvoiceTotal)} บ.
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {reconcilePlan.taxInvoiceCount} ใบกำกับภาษี (ต้นทางภ.พ.30)
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="p-4 text-left hover:bg-slate-50/60 transition-colors"
            >
              <p className="text-slate-500">2. ติดตามวางบิล (รวมทั้งหมด)</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                {formatMoney(reconcilePlan.billingForecastTotal)} บ.
              </p>
              <div className="mt-0.5 text-[11px] space-y-0.5 tabular-nums">
                <p
                  className={
                    Math.abs(reconcilePlan.billingVatDiffFromTax) <= 1
                      ? 'text-emerald-700'
                      : 'text-amber-700 font-medium'
                  }
                >
                  มี VAT {formatMoney(reconcilePlan.billingVatForecastTotal)}
                  {Math.abs(reconcilePlan.billingVatDiffFromTax) <= 1
                    ? ' (ตรงกับภาษีซื้อ)'
                    : ` (ต่างจากภาษีซื้อ ${reconcilePlan.billingVatDiffFromTax > 0 ? '+' : ''}${formatMoney(reconcilePlan.billingVatDiffFromTax)})`}
                </p>
                {reconcilePlan.billingNonVatCount > 0 && (
                  <p className="text-slate-600">
                    ไม่มี VAT {formatMoney(reconcilePlan.billingNonVatForecastTotal)} ({reconcilePlan.billingNonVatCount} ราย · ไม่รวมในภาษีซื้อ)
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="p-4 text-left hover:bg-slate-50/60 transition-colors"
            >
              <p className="text-slate-500">3. สรุปการจ่ายเงิน (ยอดตามบิลก่อน WHT)</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                {formatMoney(reconcilePlan.paymentGrossTotal)} บ.
              </p>
              <div className="mt-0.5 text-[11px] space-y-0.5 tabular-nums">
                <p
                  className={
                    Math.abs(reconcilePlan.paymentDiffFromBilling) <= 1
                      ? 'text-emerald-700'
                      : 'text-amber-700 font-medium'
                  }
                >
                  {Math.abs(reconcilePlan.paymentDiffFromBilling) <= 1
                    ? 'ตรงกับยอดวางบิลรวมแล้ว'
                    : `ต่างจากยอดวางบิลรวม ${reconcilePlan.paymentDiffFromBilling > 0 ? '+' : ''}${formatMoney(reconcilePlan.paymentDiffFromBilling)} บ.`}
                </p>
                {reconcilePlan.paymentWhtTotal > 0 && (
                  <p className="text-slate-500">
                    จ่ายสุทธิหลังหัก WHT {formatMoney(reconcilePlan.paymentNetTotal)} บ.
                  </p>
                )}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Attention Action Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('verify')}
          className="text-left p-5 bg-white border border-slate-200 rounded-lg hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              ต้องตรวจสอบเพิ่ม
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 tabular-nums">
            พบข้อสังเกต <strong className="text-red-700 font-semibold">{stats.issueCount}</strong>{' '}
            · ขาด GRN <strong className="text-slate-900 font-semibold">{stats.missingGrnCount}</strong> รายการ
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('handover')}
          className="text-left p-5 bg-white border border-slate-200 rounded-lg hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Send className="w-4 h-4 text-[#1e3a5f]" />
              พร้อมส่งมอบบัญชี
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 tabular-nums">
            ยังไม่เข้าชุดส่งมอบ{' '}
            <strong className="text-[#1e3a5f] font-semibold">
              {
                invoices.filter(
                  (r) => r.verifyStatus === 'verified' && !r.handoverBatchId
                ).length
              }
            </strong>{' '}
            รายการ
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('billing')}
          className="text-left p-5 bg-white border border-slate-200 rounded-lg hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
              <CalendarClock className="w-4 h-4 text-emerald-700" />
              ผลต่างวางบิลสิ้นเดือน
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 tabular-nums">
            ผลต่างสุทธิ{' '}
            <strong
              className={`font-semibold font-mono ${
                Math.abs(stats.billingVariance) <= 1
                  ? 'text-emerald-700'
                  : stats.billingVariance > 0
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            >
              {stats.billingVariance > 0 ? '+' : ''}
              {formatMoney(stats.billingVariance)} บ.
            </strong>
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('payments')}
          className="text-left p-5 bg-white border border-slate-200 rounded-lg hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Wallet className="w-4 h-4 text-emerald-700" />
              สรุปการจ่ายซัพพลายเออร์
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 tabular-nums">
            จ่ายแล้ว{' '}
            <strong className="text-emerald-700 font-semibold font-mono">
              {stats.paidCount}/{stats.totalPayCount}
            </strong>{' '}
            ราย · รอจ่าย{' '}
            <strong className="text-amber-700 font-semibold font-mono">
              {formatMoney(stats.unpaidAmount)}
            </strong>
          </p>
        </button>
      </div>

      {/* Document Follow-up Issues Banner */}
      <button
        type="button"
        onClick={() => onNavigate('issues')}
        className="w-full text-left px-5 py-4 bg-white border border-slate-200 rounded-lg hover:border-slate-300 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <ClipboardList className="w-4 h-4 text-[#1e3a5f] shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">
              ติดตามปัญหาเอกสารกับผู้ส่งเอกสาร
            </p>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              ค้างติดตาม{' '}
              <strong className="font-semibold font-mono text-slate-900">
                {stats.activeDocIssuesCount}
              </strong>{' '}
              รายการ
              {stats.overdueDocIssues > 0 && (
                <>
                  {' '}
                  · เกินกำหนด{' '}
                  <strong className="font-semibold font-mono text-red-700">
                    {stats.overdueDocIssues}
                  </strong>{' '}
                  รายการ
                </>
              )}{' '}
              · เปิดเรื่อง/รอผู้ส่งแก้ไข{' '}
              <strong className="font-semibold font-mono text-amber-700">
                {stats.waitingDocIssues}
              </strong>{' '}
              รายการ · ปิดเรื่องแล้ว{' '}
              <strong className="font-semibold font-mono text-emerald-700">
                {stats.resolvedDocIssues}
              </strong>{' '}
              รายการ
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1e3a5f] whitespace-nowrap shrink-0">
          เปิดหน้าติดตามปัญหา
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1e3a5f] transition-colors" />
        </span>
      </button>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                ความคืบหน้าการตรวจเอกสารรายสัปดาห์
              </h2>
              <p className="text-xs text-slate-500">จำนวนรายการแยกตามสถานะ W1 – W5</p>
            </div>
            <CheckCircle2 className="w-4 h-4 text-slate-400" />
          </div>
          {invoices.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-sm text-slate-500">
              <p>ยังไม่มีข้อมูลใบกำกับภาษีในงวดนี้</p>
              <button
                type="button"
                onClick={() => onNavigate('verify')}
                className="mt-3 text-[#1e3a5f] font-medium hover:underline"
              >
                นำเข้าไฟล์ Excel รายงานภาษีซื้อ
              </button>
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weeklyChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="week" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="ตรวจแล้ว" stackId="a" fill="#15803d" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="รอตรวจ" stackId="a" fill="#d97706" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="แก้ไข" stackId="a" fill="#dc2626" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                คาดการณ์วางบิล เทียบกับยอดวางบิลจริง
              </h2>
              <p className="text-xs text-slate-500">เปรียบเทียบรายผู้ขายสูงสุด 6 อันดับ (บาท)</p>
            </div>
            <CalendarClock className="w-4 h-4 text-slate-400" />
          </div>
          {billings.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-sm text-slate-500">
              <p>ยังไม่มีรายการคาดการณ์วางบิลในงวดนี้</p>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="mt-3 text-[#1e3a5f] font-medium hover:underline"
              >
                ไปหน้าติดตามวางบิลประจำเดือน
              </button>
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={billingChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="vendor" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val) => `${formatMoney(Number(val))} บาท`}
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
          )}
        </div>
      </div>

      {/* One-Click Reconciliation Confirmation Modal */}
      {showReconcileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  ยืนยันซิงก์ยอดให้ตรงกันทั้ง 3 หน้า
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  งวด {formatPeriodLabel(period)} · ระบบจะไม่ลบรายการไม่มี VAT, รายการที่เลือก Inv เอง หรือรายการที่จ่ายเงินแล้ว
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowReconcileModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4 tabular-nums">
              <div className="font-medium text-slate-800">
                1. หน้าติดตามวางบิล (ซิงก์จากภาษีซื้อ)
              </div>
              <p className="text-slate-600 pl-3">
                {reconcilePlan.hasBillingChanges
                  ? [
                      reconcilePlan.billingCreates.length > 0
                        ? `เพิ่มใหม่ ${reconcilePlan.billingCreates.length} ราย`
                        : '',
                      reconcilePlan.billingUpdates.length > 0
                        ? `อัปเดตยอด ${reconcilePlan.billingUpdates.length} ราย`
                        : '',
                      reconcilePlan.billingDeleteIds.length > 0
                        ? `ลบรายการเก่าที่ไม่มีในภาษีซื้อแล้ว ${reconcilePlan.billingDeleteIds.length} ราย`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'ตรงกับรายงานภาษีซื้อล่าสุดแล้ว'}
              </p>

              <div className="font-medium text-slate-800 pt-2 border-t border-slate-200">
                2. หน้าสรุปการจ่ายเงิน (ซิงก์จากยอดวางบิลรวม มี VAT + ไม่มี VAT)
              </div>
              <p className="text-slate-600 pl-3">
                {reconcilePlan.hasPaymentChanges
                  ? [
                      reconcilePlan.paymentCreates.length > 0
                        ? `เพิ่มใหม่ ${reconcilePlan.paymentCreates.length} ราย`
                        : '',
                      reconcilePlan.paymentUpdates.length > 0
                        ? `อัปเดตยอดรอจ่าย ${reconcilePlan.paymentUpdates.length} ราย`
                        : '',
                      reconcilePlan.paymentDeleteIds.length > 0
                        ? `ลบรายการรอจ่ายเก่าที่ไม่มีในวางบิลแล้ว ${reconcilePlan.paymentDeleteIds.length} ราย`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'ตรงกับยอดวางบิลรวมแล้ว'}
              </p>

              {(reconcilePlan.billingNonVatCount > 0 ||
                reconcilePlan.selectedBillingCount > 0 ||
                reconcilePlan.protectedPaymentCount > 0) && (
                <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-200">
                  รายการที่ถูกคุ้มครอง (ไม่เขียนทับ):{' '}
                  {[
                    reconcilePlan.billingNonVatCount > 0
                      ? `ไม่มี VAT ${reconcilePlan.billingNonVatCount} ราย`
                      : '',
                    reconcilePlan.selectedBillingCount > 0
                      ? `เลือก Inv เอง ${reconcilePlan.selectedBillingCount} ราย`
                      : '',
                    reconcilePlan.protectedPaymentCount > 0
                      ? `รายการจ่ายแล้ว/แก้ไขเอง ${reconcilePlan.protectedPaymentCount} ราย`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={reconciling}
                onClick={() => setShowReconcileModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={reconciling}
                onClick={handleConfirmReconcile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reconciling ? 'animate-spin' : ''}`} />
                {reconciling ? 'กำลังซิงก์ข้อมูล...' : 'ยืนยันซิงก์ยอดให้ตรง'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
