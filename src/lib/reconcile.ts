import type {
  BillingStatus,
  BillingTracker,
  SupplierPayment,
  TaxInvoice,
} from '../types/tax';
import { roundMoney } from '../types/tax';
import { computeBillingStatus } from './audit';

export const makeVendorKey = (taxId: string, name: string): string =>
  taxId.replace(/\D/g, '') || name.trim().toLowerCase();

export interface BillingUpdateItem {
  id: string;
  patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
}

export interface PaymentUpdateItem {
  id: string;
  patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
}

export interface ReconciliationPlan {
  taxInvoiceTotal: number;
  taxInvoiceCount: number;

  billingForecastTotal: number;
  billingVatForecastTotal: number;
  billingNonVatForecastTotal: number;
  billingNonVatCount: number;
  billingActualTotal: number;
  billingCount: number;

  paymentGrossTotal: number;
  paymentNetTotal: number;
  paymentWhtTotal: number;
  paymentCount: number;

  // Compare VAT-only billing items against the Input Tax Report (ภ.พ.30)
  billingVatDiffFromTax: number;
  // Total difference including non-VAT items (informational)
  billingDiffFromTax: number;
  // Payments (gross, pre-WHT) should equal ALL billing items (VAT + Non-VAT)
  paymentDiffFromBilling: number;
  paymentDiffFromTax: number;

  selectedBillingCount: number;
  protectedPaymentCount: number;

  billingCreates: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[];
  billingUpdates: BillingUpdateItem[];
  billingDeleteIds: string[];

  paymentCreates: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[];
  paymentUpdates: PaymentUpdateItem[];
  paymentDeleteIds: string[];

  hasBillingChanges: boolean;
  hasPaymentChanges: boolean;
  hasAnyChanges: boolean;
  isFullyMatched: boolean;
}

interface ProjectedBilling {
  vendorKey: string;
  vendorName: string;
  vendorTaxId: string;
  expectedBillingDate: string;
  billingSlipNo: string;
  invoiceRefNote: string;
  forecastAmount: number;
  actualAmount: number;
  hasVat: boolean;
  billingMode: 'all' | 'selected';
  selectedInvoiceCount: number;
  carryOverInvoiceCount: number;
}

export function buildReconciliationPlan(params: {
  ownerId: string;
  period: string;
  invoices: TaxInvoice[];
  billings: BillingTracker[];
  payments: SupplierPayment[];
}): ReconciliationPlan {
  const { ownerId, period, invoices, billings, payments } = params;
  const [yr, mo] = period.split('-');
  const defaultBillingDate = `28/${mo || '12'}/${yr || '2569'}`;
  const defaultDueDate = `30/${mo || '12'}/${yr || '2569'}`;

  const taxInvoiceTotal = roundMoney(invoices.reduce((s, r) => s + r.totalAmount, 0));
  const billingForecastTotal = roundMoney(billings.reduce((s, b) => s + b.forecastAmount, 0));
  const billingVatItems = billings.filter((b) => b.hasVat !== false);
  const billingNonVatItems = billings.filter((b) => b.hasVat === false);
  const billingVatForecastTotal = roundMoney(
    billingVatItems.reduce((s, b) => s + b.forecastAmount, 0)
  );
  const billingNonVatForecastTotal = roundMoney(
    billingNonVatItems.reduce((s, b) => s + b.forecastAmount, 0)
  );
  const billingActualTotal = roundMoney(billings.reduce((s, b) => s + b.actualAmount, 0));

  const activePayments = payments.filter((p) => p.status !== 'cancelled');
  const paymentGrossTotal = roundMoney(activePayments.reduce((s, p) => s + p.grossAmount, 0));
  const paymentNetTotal = roundMoney(activePayments.reduce((s, p) => s + p.netAmount, 0));
  const paymentWhtTotal = roundMoney(activePayments.reduce((s, p) => s + p.whtAmount, 0));

  const billingVatDiffFromTax = roundMoney(billingVatForecastTotal - taxInvoiceTotal);
  const billingDiffFromTax = roundMoney(billingForecastTotal - taxInvoiceTotal);
  const billingBaseline = billings.length > 0 ? billingForecastTotal : taxInvoiceTotal;
  const paymentDiffFromBilling = roundMoney(paymentGrossTotal - billingBaseline);
  const paymentDiffFromTax = roundMoney(paymentGrossTotal - taxInvoiceTotal);

  // 1) Group VAT invoices by vendor
  const invoiceGroups = new Map<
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
    const curr = invoiceGroups.get(key) || {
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
    invoiceGroups.set(key, curr);
  }

  // 2) Plan billing tracker sync from VAT invoices (preserving non-VAT and selected-mode rows!)
  const vatBillingByKey = new Map<string, BillingTracker>();
  const projectedBillings: ProjectedBilling[] = [];
  let selectedBillingCount = 0;

  for (const b of billings) {
    const k = makeVendorKey(b.vendorTaxId, b.vendorName);
    if (b.hasVat === false) {
      // Non-VAT billing items are ALWAYS preserved untouched and included in payment totals
      projectedBillings.push({
        vendorKey: `${k}__novat__${b.id}`,
        vendorName: b.vendorName,
        vendorTaxId: b.vendorTaxId,
        expectedBillingDate: b.expectedBillingDate || defaultBillingDate,
        billingSlipNo: b.billingSlipNo,
        invoiceRefNote: b.invoiceRefNote,
        forecastAmount: b.forecastAmount,
        actualAmount: b.actualAmount,
        hasVat: false,
        billingMode: b.billingMode === 'selected' ? 'selected' : 'all',
        selectedInvoiceCount: (b.selectedInvoiceIds || []).length,
        carryOverInvoiceCount: b.carryOverInvoiceCount || 0,
      });
      continue;
    }
    if (!vatBillingByKey.has(k)) vatBillingByKey.set(k, b);
  }

  const billingCreates: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[] = [];
  const billingUpdates: BillingUpdateItem[] = [];

  for (const [key, g] of invoiceGroups.entries()) {
    const existing = vatBillingByKey.get(key);
    const nextRefNote = g.refs.join(', ');
    if (!existing) {
      billingCreates.push({
        ownerId,
        period,
        vendorName: g.vendorName,
        vendorTaxId: g.vendorTaxId,
        creditTermDays: 30,
        expectedBillingDate: defaultBillingDate,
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
      projectedBillings.push({
        vendorKey: key,
        vendorName: g.vendorName,
        vendorTaxId: g.vendorTaxId,
        expectedBillingDate: defaultBillingDate,
        billingSlipNo: '',
        invoiceRefNote: nextRefNote,
        forecastAmount: g.total,
        actualAmount: 0,
        hasVat: true,
        billingMode: 'all',
        selectedInvoiceCount: 0,
        carryOverInvoiceCount: 0,
      });
    } else if (existing.billingMode === 'selected') {
      selectedBillingCount += 1;
      projectedBillings.push({
        vendorKey: key,
        vendorName: existing.vendorName,
        vendorTaxId: existing.vendorTaxId,
        expectedBillingDate: existing.expectedBillingDate || defaultBillingDate,
        billingSlipNo: existing.billingSlipNo,
        invoiceRefNote: existing.invoiceRefNote,
        forecastAmount: existing.forecastAmount,
        actualAmount: existing.actualAmount,
        hasVat: true,
        billingMode: 'selected',
        selectedInvoiceCount: (existing.selectedInvoiceIds || []).length,
        carryOverInvoiceCount: existing.carryOverInvoiceCount || 0,
      });
    } else {
      const amountChanged =
        Math.abs(roundMoney(existing.forecastAmount) - roundMoney(g.total)) > 0.01;
      const refChanged = existing.invoiceRefNote !== nextRefNote;
      if (amountChanged || refChanged) {
        const nextStatus = computeBillingStatus(
          g.total,
          existing.actualAmount,
          existing.actualBillingDate
        );
        billingUpdates.push({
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
      projectedBillings.push({
        vendorKey: key,
        vendorName: g.vendorName || existing.vendorName,
        vendorTaxId: g.vendorTaxId || existing.vendorTaxId,
        expectedBillingDate: existing.expectedBillingDate || defaultBillingDate,
        billingSlipNo: existing.billingSlipNo,
        invoiceRefNote: nextRefNote,
        forecastAmount: g.total,
        actualAmount: existing.actualAmount,
        hasVat: true,
        billingMode: 'all',
        selectedInvoiceCount: 0,
        carryOverInvoiceCount: 0,
      });
    }
  }

  const billingDeleteIds: string[] = [];
  for (const b of billings) {
    if (b.hasVat === false) continue; // NEVER remove non-VAT billing items
    const key = makeVendorKey(b.vendorTaxId, b.vendorName);
    if (invoiceGroups.has(key)) continue;
    if (b.billingMode === 'selected') {
      selectedBillingCount += 1;
      projectedBillings.push({
        vendorKey: key,
        vendorName: b.vendorName,
        vendorTaxId: b.vendorTaxId,
        expectedBillingDate: b.expectedBillingDate || defaultBillingDate,
        billingSlipNo: b.billingSlipNo,
        invoiceRefNote: b.invoiceRefNote,
        forecastAmount: b.forecastAmount,
        actualAmount: b.actualAmount,
        hasVat: true,
        billingMode: 'selected',
        selectedInvoiceCount: (b.selectedInvoiceIds || []).length,
        carryOverInvoiceCount: b.carryOverInvoiceCount || 0,
      });
      continue;
    }
    const hasActualActivity =
      b.actualAmount > 0 ||
      Boolean(b.actualBillingDate.trim()) ||
      Boolean(b.billingSlipNo.trim()) ||
      Boolean(b.billingSlipHandedOver) ||
      Boolean(b.billingSlipScanReceived) ||
      Boolean(b.hasBillingSlipReceived);
    const isAutoCreated = b.remarks.includes('ดึงยอดคาดการณ์จากรายงานภาษีซื้ออัตโนมัติ');
    if (!hasActualActivity && isAutoCreated) {
      billingDeleteIds.push(b.id);
    } else {
      projectedBillings.push({
        vendorKey: key,
        vendorName: b.vendorName,
        vendorTaxId: b.vendorTaxId,
        expectedBillingDate: b.expectedBillingDate || defaultBillingDate,
        billingSlipNo: b.billingSlipNo,
        invoiceRefNote: b.invoiceRefNote,
        forecastAmount: b.forecastAmount,
        actualAmount: b.actualAmount,
        hasVat: true,
        billingMode: 'all',
        selectedInvoiceCount: 0,
        carryOverInvoiceCount: 0,
      });
    }
  }

  // Aggregate projected billings per vendor so a vendor with BOTH VAT & Non-VAT rows sums cleanly in payments
  const aggregatedPaymentTargetByVendor = new Map<
    string,
    {
      vendorName: string;
      vendorTaxId: string;
      dueDate: string;
      amount: number;
      refs: string[];
      hasNonVat: boolean;
      hasSelected: boolean;
      selectedCount: number;
      carryCount: number;
    }
  >();

  for (const pb of projectedBillings) {
    const vKey = makeVendorKey(pb.vendorTaxId, pb.vendorName);
    const amt = pb.actualAmount > 0 ? pb.actualAmount : pb.forecastAmount;
    const ref = pb.billingSlipNo || pb.invoiceRefNote;
    const curr = aggregatedPaymentTargetByVendor.get(vKey) || {
      vendorName: pb.vendorName,
      vendorTaxId: pb.vendorTaxId,
      dueDate: pb.expectedBillingDate || defaultDueDate,
      amount: 0,
      refs: [],
      hasNonVat: false,
      hasSelected: false,
      selectedCount: 0,
      carryCount: 0,
    };
    curr.amount = roundMoney(curr.amount + amt);
    if (ref && !curr.refs.includes(ref)) curr.refs.push(ref);
    if (!pb.hasVat) curr.hasNonVat = true;
    if (pb.billingMode === 'selected') {
      curr.hasSelected = true;
      curr.selectedCount += pb.selectedInvoiceCount;
      curr.carryCount += pb.carryOverInvoiceCount;
    }
    aggregatedPaymentTargetByVendor.set(vKey, curr);
  }

  // 3) Plan supplier payment sync from projected ALL billings (VAT + Non-VAT)
  const paymentByKey = new Map<string, SupplierPayment>();
  for (const p of payments) {
    const k = makeVendorKey(p.vendorTaxId, p.vendorName);
    if (!paymentByKey.has(k)) paymentByKey.set(k, p);
  }

  const paymentCreates: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[] = [];
  const paymentUpdates: PaymentUpdateItem[] = [];
  const paymentDeleteIds: string[] = [];
  let protectedPaymentCount = 0;

  for (const [key, target] of aggregatedPaymentTargetByVendor.entries()) {
    const refNote = target.refs.join(', ').slice(0, 120);
    const notes: string[] = [];
    if (target.hasSelected) {
      notes.push(
        `เลือก ${target.selectedCount} ใบ${
          target.carryCount > 0 ? ` · ข้ามงวด ${target.carryCount} ใบ` : ''
        }`
      );
    }
    if (target.hasNonVat) notes.push('รวมรายการไม่มี VAT');
    const remarksText =
      notes.length > 0
        ? `ดึงยอดวางบิล (${notes.join(' · ')})`
        : 'ดึงยอดรอจ่ายจากรายการติดตามวางบิล';

    const existing = paymentByKey.get(key);
    if (!existing) {
      paymentCreates.push({
        ownerId,
        period,
        vendorName: target.vendorName,
        vendorTaxId: target.vendorTaxId,
        invoiceRef: refNote,
        dueDate: target.dueDate || defaultDueDate,
        paymentDate: '',
        grossAmount: target.amount,
        whtAmount: 0,
        netAmount: target.amount,
        paymentMethod: 'transfer',
        paymentRef: '',
        status: 'pending',
        remarks: remarksText,
      });
    } else if (existing.status === 'pending' && !existing.paymentDate.trim()) {
      const amountChanged =
        Math.abs(roundMoney(existing.grossAmount) - roundMoney(target.amount)) > 0.01;
      const refChanged = existing.invoiceRef !== refNote;
      const nameChanged = Boolean(target.vendorName) && existing.vendorName !== target.vendorName;
      if (amountChanged || refChanged || nameChanged) {
        const nextNet = Math.max(0, roundMoney(target.amount - (existing.whtAmount || 0)));
        paymentUpdates.push({
          id: existing.id,
          patch: {
            vendorName: target.vendorName || existing.vendorName,
            vendorTaxId: target.vendorTaxId || existing.vendorTaxId,
            invoiceRef: refNote,
            dueDate: target.dueDate || existing.dueDate || defaultDueDate,
            paymentDate: '',
            grossAmount: target.amount,
            whtAmount: existing.whtAmount || 0,
            netAmount: nextNet,
            paymentMethod: existing.paymentMethod,
            paymentRef: existing.paymentRef,
            status: 'pending',
            remarks: remarksText,
          },
        });
      }
    } else {
      protectedPaymentCount += 1;
    }
  }

  for (const p of payments) {
    const key = makeVendorKey(p.vendorTaxId, p.vendorName);
    if (aggregatedPaymentTargetByVendor.has(key)) continue;
    const isUnpaidPending = p.status === 'pending' && !p.paymentDate.trim();
    const isAutoSynced =
      p.remarks.includes('ดึงยอดรอจ่าย') ||
      p.remarks.includes('ดึงยอดวางบิล') ||
      p.remarks.includes('ซิงก์จากวางบิล');
    if (isUnpaidPending && isAutoSynced) {
      paymentDeleteIds.push(p.id);
    } else {
      protectedPaymentCount += 1;
    }
  }

  const hasBillingChanges =
    billingCreates.length > 0 || billingUpdates.length > 0 || billingDeleteIds.length > 0;
  const hasPaymentChanges =
    paymentCreates.length > 0 || paymentUpdates.length > 0 || paymentDeleteIds.length > 0;
  const hasAnyChanges = hasBillingChanges || hasPaymentChanges;
  const isFullyMatched =
    invoices.length > 0 &&
    Math.abs(billingVatDiffFromTax) <= 1 &&
    Math.abs(paymentDiffFromBilling) <= 1 &&
    !hasAnyChanges;

  return {
    taxInvoiceTotal,
    taxInvoiceCount: invoices.length,
    billingForecastTotal,
    billingVatForecastTotal,
    billingNonVatForecastTotal,
    billingNonVatCount: billingNonVatItems.length,
    billingActualTotal,
    billingCount: billings.length,
    paymentGrossTotal,
    paymentNetTotal,
    paymentWhtTotal,
    paymentCount: activePayments.length,
    billingVatDiffFromTax,
    billingDiffFromTax,
    paymentDiffFromBilling,
    paymentDiffFromTax,
    selectedBillingCount,
    protectedPaymentCount,
    billingCreates,
    billingUpdates,
    billingDeleteIds,
    paymentCreates,
    paymentUpdates,
    paymentDeleteIds,
    hasBillingChanges,
    hasPaymentChanges,
    hasAnyChanges,
    isFullyMatched,
  };
}
