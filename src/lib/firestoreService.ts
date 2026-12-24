import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  BillingTracker,
  Company,
  CompanySettings,
  HandoverBatch,
  SupplierPayment,
  TaxInvoice,
} from '../types/tax';
import {
  DEFAULT_COMPANY_ID,
  FIELD_LIMITS,
  clampWeek,
  cleanTaxId,
  clipStr,
  roundMoney,
} from '../types/tax';

const COL_COMPANIES = 'companies';
const COL_SETTINGS = 'companySettings';
const COL_INVOICES = 'taxInvoices';
const COL_BATCHES = 'handoverBatches';
const COL_BILLING = 'billingTrackers';
const COL_PAYMENTS = 'supplierPayments';

function safeCompanyId(id?: string): string {
  const cleaned = clipStr(id || DEFAULT_COMPANY_ID, 128).replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || DEFAULT_COMPANY_ID;
}

export async function fetchCompanies(uid: string): Promise<Company[]> {
  try {
    const q = query(
      collection(db, COL_COMPANIES),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) }) as Company)
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COL_COMPANIES);
  }
}

export async function createCompany(
  uid: string,
  data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<Company> {
  const id = makeSafeId('comp');
  const rawTax = data.taxId.replace(/\D/g, '');
  const payload = {
    ownerId: uid,
    name: clipStr(data.name || 'บริษัทใหม่', FIELD_LIMITS.companyName),
    taxId: rawTax.length === 13 ? rawTax : '',
    branchCode: clipStr(data.branchCode || '00000 (สำนักงานใหญ่)', 40),
    vatRate: Math.min(20, Math.max(0, Number(data.vatRate) || 7)),
    purchasingLead: clipStr(data.purchasingLead || 'ฝ่ายจัดซื้อ', FIELD_LIMITS.leadName),
    accountingLead: clipStr(data.accountingLead || 'ฝ่ายบัญชี', FIELD_LIMITS.leadName),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, COL_COMPANIES, id), payload);
    return {
      id,
      ownerId: uid,
      name: payload.name,
      taxId: payload.taxId,
      branchCode: payload.branchCode,
      vatRate: payload.vatRate,
      purchasingLead: payload.purchasingLead,
      accountingLead: payload.accountingLead,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${COL_COMPANIES}/${id}`);
  }
}

export async function updateCompanyProfile(
  companyId: string,
  data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const rawTax = data.taxId.replace(/\D/g, '');
  try {
    await updateDoc(doc(db, COL_COMPANIES, companyId), {
      name: clipStr(data.name || 'บริษัท', FIELD_LIMITS.companyName),
      taxId: rawTax.length === 13 ? rawTax : '',
      branchCode: clipStr(data.branchCode || '00000 (สำนักงานใหญ่)', 40),
      vatRate: Math.min(20, Math.max(0, Number(data.vatRate) || 7)),
      purchasingLead: clipStr(data.purchasingLead || 'ฝ่ายจัดซื้อ', FIELD_LIMITS.leadName),
      accountingLead: clipStr(data.accountingLead || 'ฝ่ายบัญชี', FIELD_LIMITS.leadName),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_COMPANIES}/${companyId}`);
  }
}

export async function deleteCompanyProfile(companyId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, COL_COMPANIES, companyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COL_COMPANIES}/${companyId}`);
  }
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function defaultCompanySettings(ownerId: string): CompanySettings {
  return {
    ownerId,
    companyName: 'บริษัท วรรณพัฒน์ เทรดดิ้ง แอนด์ แพ็คเกจจิ้ง จำกัด',
    taxId: '0115562021319',
    branchCode: '00000 (สำนักงานใหญ่)',
    activePeriod: '2569-12',
    vatRate: 7,
    purchasingLead: 'ฝ่ายจัดซื้อ',
    accountingLead: 'ฝ่ายบัญชี',
  };
}

export async function fetchCompanySettings(uid: string): Promise<CompanySettings> {
  const path = `${COL_SETTINGS}/${uid}`;
  try {
    const snap = await getDoc(doc(db, COL_SETTINGS, uid));
    if (!snap.exists()) {
      return defaultCompanySettings(uid);
    }
    const data = snap.data() as CompanySettings;
    return { ...defaultCompanySettings(uid), ...data, ownerId: uid };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCompanySettings(
  uid: string,
  settings: Omit<CompanySettings, 'ownerId' | 'updatedAt'>
): Promise<void> {
  const path = `${COL_SETTINGS}/${uid}`;
  const rawTax = settings.taxId.replace(/\D/g, '');
  const safeTax = rawTax.length === 13 ? rawTax : '';
  const payload = {
    ownerId: uid,
    companyName: clipStr(settings.companyName || 'บริษัทของฉัน', FIELD_LIMITS.companyName),
    taxId: safeTax,
    branchCode: clipStr(settings.branchCode, FIELD_LIMITS.branchCode),
    activePeriod: /^\d{4}-\d{2}$/.test(settings.activePeriod)
      ? settings.activePeriod
      : '2569-12',
    vatRate: Math.min(20, Math.max(0, Number(settings.vatRate) || 7)),
    purchasingLead: clipStr(settings.purchasingLead, FIELD_LIMITS.leadName),
    accountingLead: clipStr(settings.accountingLead, FIELD_LIMITS.leadName),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(doc(db, COL_SETTINGS, uid));
    if (existing.exists()) {
      const { ownerId: _omit, ...updatePayload } = payload;
      await updateDoc(doc(db, COL_SETTINGS, uid), updatePayload);
    } else {
      await setDoc(doc(db, COL_SETTINGS, uid), payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchInvoices(
  uid: string,
  period: string
): Promise<TaxInvoice[]> {
  try {
    const q = query(
      collection(db, COL_INVOICES),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(500)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<TaxInvoice, 'id'>) }) as TaxInvoice
    );
    return list.sort((a, b) => a.seqNo - b.seqNo || a.invoiceNo.localeCompare(b.invoiceNo));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COL_INVOICES);
  }
}

function sanitizeInvoiceCore(
  data: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: /^\d{4}-\d{2}$/.test(data.period) ? data.period : '2569-12',
    seqNo: Math.max(0, Math.round(Number(data.seqNo) || 0)),
    invoiceDate: clipStr(data.invoiceDate, FIELD_LIMITS.invoiceDate),
    weekNo: clampWeek(data.weekNo),
    invoiceNo: clipStr(data.invoiceNo || 'NO-REF', FIELD_LIMITS.invoiceNo),
    vendorName: clipStr(data.vendorName || 'ไม่ระบุชื่อผู้ขาย', FIELD_LIMITS.vendorName),
    vendorTaxId: cleanTaxId(data.vendorTaxId),
    branch: clipStr(data.branch || 'สำนักงานใหญ่', FIELD_LIMITS.branch),
    baseAmount: roundMoney(data.baseAmount),
    vatAmount: roundMoney(data.vatAmount),
    totalAmount: roundMoney(data.totalAmount),
    poGrnRef: clipStr(data.poGrnRef, FIELD_LIMITS.poGrnRef),
    hasPhysicalDoc: Boolean(data.hasPhysicalDoc),
    hasGrnDoc: Boolean(data.hasGrnDoc),
    verifyStatus: data.verifyStatus,
    auditFlags: (data.auditFlags || [])
      .slice(0, FIELD_LIMITS.auditFlagsMax)
      .map((f) => clipStr(f, FIELD_LIMITS.auditFlagLen)),
    handoverBatchId: clipStr(data.handoverBatchId || '', 128).replace(
      /[^a-zA-Z0-9_-]/g,
      ''
    ),
    billingNoteDate: clipStr(data.billingNoteDate, FIELD_LIMITS.invoiceDate),
    remarks: clipStr(data.remarks, FIELD_LIMITS.remarks),
  };
}

export async function createInvoice(
  data: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('inv');
  try {
    await setDoc(doc(db, COL_INVOICES, id), {
      ...sanitizeInvoiceCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${COL_INVOICES}/${id}`);
  }
}

export async function bulkCreateInvoices(
  items: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const chunkSize = 350;
    let total = 0;
    for (let i = 0; i < items.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = items.slice(i, i + chunkSize);
      for (const item of chunk) {
        const id = makeSafeId('inv');
        batch.set(doc(db, COL_INVOICES, id), {
          ...sanitizeInvoiceCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      total += chunk.length;
    }
    return total;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COL_INVOICES);
  }
}

export async function bulkUpdateInvoices(
  updates: {
    id: string;
    patch: Omit<
      TaxInvoice,
      'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
    >;
  }[]
): Promise<number> {
  if (updates.length === 0) return 0;
  try {
    const chunkSize = 350;
    let total = 0;
    for (let i = 0; i < updates.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = updates.slice(i, i + chunkSize);
      for (const { id, patch } of chunk) {
        batch.update(doc(db, COL_INVOICES, id), {
          seqNo: Math.max(0, Math.round(Number(patch.seqNo) || 0)),
          invoiceDate: clipStr(patch.invoiceDate, FIELD_LIMITS.invoiceDate),
          weekNo: clampWeek(patch.weekNo),
          invoiceNo: clipStr(patch.invoiceNo || 'NO-REF', FIELD_LIMITS.invoiceNo),
          vendorName: clipStr(patch.vendorName || 'ไม่ระบุชื่อผู้ขาย', FIELD_LIMITS.vendorName),
          vendorTaxId: cleanTaxId(patch.vendorTaxId),
          branch: clipStr(patch.branch || 'สำนักงานใหญ่', FIELD_LIMITS.branch),
          baseAmount: roundMoney(patch.baseAmount),
          vatAmount: roundMoney(patch.vatAmount),
          totalAmount: roundMoney(patch.totalAmount),
          poGrnRef: clipStr(patch.poGrnRef, FIELD_LIMITS.poGrnRef),
          hasPhysicalDoc: Boolean(patch.hasPhysicalDoc),
          hasGrnDoc: Boolean(patch.hasGrnDoc),
          verifyStatus: patch.verifyStatus,
          auditFlags: (patch.auditFlags || [])
            .slice(0, FIELD_LIMITS.auditFlagsMax)
            .map((f) => clipStr(f, FIELD_LIMITS.auditFlagLen)),
          billingNoteDate: clipStr(patch.billingNoteDate, FIELD_LIMITS.invoiceDate),
          remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      total += chunk.length;
    }
    return total;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COL_INVOICES);
  }
}

export async function updateInvoiceVerification(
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
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_INVOICES, id), {
      hasPhysicalDoc: Boolean(patch.hasPhysicalDoc),
      hasGrnDoc: Boolean(patch.hasGrnDoc),
      verifyStatus: patch.verifyStatus,
      auditFlags: (patch.auditFlags || [])
        .slice(0, FIELD_LIMITS.auditFlagsMax)
        .map((f) => clipStr(f, FIELD_LIMITS.auditFlagLen)),
      weekNo: clampWeek(patch.weekNo),
      poGrnRef: clipStr(patch.poGrnRef, FIELD_LIMITS.poGrnRef),
      billingNoteDate: clipStr(patch.billingNoteDate, FIELD_LIMITS.invoiceDate),
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_INVOICES}/${id}`);
  }
}

export async function updateInvoiceFull(
  id: string,
  patch: Omit<TaxInvoice, 'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_INVOICES, id), {
      seqNo: Math.max(0, Math.round(Number(patch.seqNo) || 0)),
      invoiceDate: clipStr(patch.invoiceDate, FIELD_LIMITS.invoiceDate),
      weekNo: clampWeek(patch.weekNo),
      invoiceNo: clipStr(patch.invoiceNo || 'NO-REF', FIELD_LIMITS.invoiceNo),
      vendorName: clipStr(patch.vendorName || 'ไม่ระบุชื่อผู้ขาย', FIELD_LIMITS.vendorName),
      vendorTaxId: cleanTaxId(patch.vendorTaxId),
      branch: clipStr(patch.branch || 'สำนักงานใหญ่', FIELD_LIMITS.branch),
      baseAmount: roundMoney(patch.baseAmount),
      vatAmount: roundMoney(patch.vatAmount),
      totalAmount: roundMoney(patch.totalAmount),
      poGrnRef: clipStr(patch.poGrnRef, FIELD_LIMITS.poGrnRef),
      hasPhysicalDoc: Boolean(patch.hasPhysicalDoc),
      hasGrnDoc: Boolean(patch.hasGrnDoc),
      verifyStatus: patch.verifyStatus,
      auditFlags: (patch.auditFlags || [])
        .slice(0, FIELD_LIMITS.auditFlagsMax)
        .map((f) => clipStr(f, FIELD_LIMITS.auditFlagLen)),
      billingNoteDate: clipStr(patch.billingNoteDate, FIELD_LIMITS.invoiceDate),
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_INVOICES}/${id}`);
  }
}

export async function deleteInvoice(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, COL_INVOICES, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COL_INVOICES}/${id}`);
  }
}

export async function fetchHandoverBatches(
  uid: string,
  period: string
): Promise<HandoverBatch[]> {
  try {
    const q = query(
      collection(db, COL_BATCHES),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<HandoverBatch, 'id'>) }) as HandoverBatch)
      .sort((a, b) => b.batchNo.localeCompare(a.batchNo));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COL_BATCHES);
  }
}

export async function createHandoverBatchWithInvoices(
  batchData: Omit<HandoverBatch, 'id' | 'createdAt' | 'updatedAt'>,
  invoiceIds: string[]
): Promise<string> {
  const batchId = makeSafeId('ho');
  try {
    const wb = writeBatch(db);
    wb.set(doc(db, COL_BATCHES, batchId), {
      ownerId: batchData.ownerId,
      companyId: safeCompanyId(batchData.companyId),
      batchNo: clipStr(batchData.batchNo, FIELD_LIMITS.batchNo),
      period: /^\d{4}-\d{2}$/.test(batchData.period) ? batchData.period : '2569-12',
      weekNo: clampWeek(batchData.weekNo),
      handoverDate: clipStr(batchData.handoverDate, FIELD_LIMITS.invoiceDate),
      senderName: clipStr(batchData.senderName, FIELD_LIMITS.leadName),
      receiverName: clipStr(batchData.receiverName, FIELD_LIMITS.leadName),
      invoiceCount: Math.max(0, Math.round(batchData.invoiceCount)),
      totalBaseAmount: roundMoney(batchData.totalBaseAmount),
      totalVatAmount: roundMoney(batchData.totalVatAmount),
      totalAmount: roundMoney(batchData.totalAmount),
      status: batchData.status === 'submitted' ? 'submitted' : 'draft',
      hasTaxInvoice: Boolean(batchData.hasTaxInvoice),
      hasGrn: Boolean(batchData.hasGrn),
      hasPo: Boolean(batchData.hasPo),
      hasBillingSlip: Boolean(batchData.hasBillingSlip),
      notes: clipStr(batchData.notes, FIELD_LIMITS.notes),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const invId of invoiceIds) {
      wb.update(doc(db, COL_INVOICES, invId), {
        handoverBatchId: batchId,
        verifyStatus: batchData.status === 'submitted' ? 'handed_over' : 'verified',
        updatedAt: serverTimestamp(),
      });
    }

    await wb.commit();
    return batchId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${COL_BATCHES}/${batchId}`);
  }
}

export async function updateHandoverStatus(
  batchId: string,
  status: HandoverBatch['status'],
  notes: string,
  linkedInvoiceIds: string[] = []
): Promise<void> {
  try {
    const wb = writeBatch(db);
    wb.update(doc(db, COL_BATCHES, batchId), {
      status,
      notes: clipStr(notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    });
    if (status === 'submitted' || status === 'acknowledged') {
      for (const invId of linkedInvoiceIds) {
        wb.update(doc(db, COL_INVOICES, invId), {
          handoverBatchId: batchId,
          verifyStatus: 'handed_over',
          updatedAt: serverTimestamp(),
        });
      }
    } else if (status === 'returned') {
      for (const invId of linkedInvoiceIds) {
        wb.update(doc(db, COL_INVOICES, invId), {
          handoverBatchId: batchId,
          verifyStatus: 'issue',
          updatedAt: serverTimestamp(),
        });
      }
    }
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_BATCHES}/${batchId}`);
  }
}

export async function deleteHandoverBatch(
  batchId: string,
  linkedInvoiceIds: string[]
): Promise<void> {
  try {
    const wb = writeBatch(db);
    wb.delete(doc(db, COL_BATCHES, batchId));
    for (const invId of linkedInvoiceIds) {
      wb.update(doc(db, COL_INVOICES, invId), {
        handoverBatchId: '',
        verifyStatus: 'verified',
        updatedAt: serverTimestamp(),
      });
    }
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COL_BATCHES}/${batchId}`);
  }
}

export async function fetchBillingTrackers(
  uid: string,
  period: string
): Promise<BillingTracker[]> {
  try {
    const q = query(
      collection(db, COL_BILLING),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map(
        (d) => ({ id: d.id, ...(d.data() as Omit<BillingTracker, 'id'>) }) as BillingTracker
      )
      .sort((a, b) => b.forecastAmount - a.forecastAmount);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COL_BILLING);
  }
}

function sanitizeBillingCore(
  data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: /^\d{4}-\d{2}$/.test(data.period) ? data.period : '2569-12',
    vendorName: clipStr(data.vendorName || 'ไม่ระบุผู้ขาย', FIELD_LIMITS.vendorName),
    vendorTaxId: cleanTaxId(data.vendorTaxId),
    creditTermDays: Math.min(365, Math.max(0, Number(data.creditTermDays) || 30)),
    expectedBillingDate: clipStr(data.expectedBillingDate, FIELD_LIMITS.invoiceDate),
    forecastAmount: roundMoney(data.forecastAmount),
    actualBillingDate: clipStr(data.actualBillingDate, FIELD_LIMITS.invoiceDate),
    billingSlipNo: clipStr(data.billingSlipNo, FIELD_LIMITS.billingSlipNo),
    actualAmount: roundMoney(data.actualAmount),
    status: data.status,
    invoiceRefNote: clipStr(data.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
    remarks: clipStr(data.remarks, FIELD_LIMITS.remarks),
  };
}

export async function createBillingTracker(
  data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('bill');
  try {
    await setDoc(doc(db, COL_BILLING, id), {
      ...sanitizeBillingCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${COL_BILLING}/${id}`);
  }
}

export async function bulkCreateBillingTrackers(
  items: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const wb = writeBatch(db);
    for (const item of items.slice(0, 300)) {
      const id = makeSafeId('bill');
      wb.set(doc(db, COL_BILLING, id), {
        ...sanitizeBillingCore(item),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await wb.commit();
    return Math.min(items.length, 300);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COL_BILLING);
  }
}

export async function updateBillingActual(
  id: string,
  patch: Pick<
    BillingTracker,
    'actualBillingDate' | 'billingSlipNo' | 'actualAmount' | 'status' | 'remarks'
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_BILLING, id), {
      actualBillingDate: clipStr(patch.actualBillingDate, FIELD_LIMITS.invoiceDate),
      billingSlipNo: clipStr(patch.billingSlipNo, FIELD_LIMITS.billingSlipNo),
      actualAmount: roundMoney(patch.actualAmount),
      status: patch.status,
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_BILLING}/${id}`);
  }
}

export async function updateBillingFull(
  id: string,
  patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_BILLING, id), {
      vendorName: clipStr(patch.vendorName || 'ไม่ระบุผู้ขาย', FIELD_LIMITS.vendorName),
      vendorTaxId: cleanTaxId(patch.vendorTaxId),
      creditTermDays: Math.min(365, Math.max(0, Number(patch.creditTermDays) || 30)),
      expectedBillingDate: clipStr(patch.expectedBillingDate, FIELD_LIMITS.invoiceDate),
      forecastAmount: roundMoney(patch.forecastAmount),
      actualBillingDate: clipStr(patch.actualBillingDate, FIELD_LIMITS.invoiceDate),
      billingSlipNo: clipStr(patch.billingSlipNo, FIELD_LIMITS.billingSlipNo),
      actualAmount: roundMoney(patch.actualAmount),
      status: patch.status,
      invoiceRefNote: clipStr(patch.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_BILLING}/${id}`);
  }
}

export async function deleteBillingTracker(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, COL_BILLING, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COL_BILLING}/${id}`);
  }
}

export async function fetchSupplierPayments(
  uid: string,
  period: string
): Promise<SupplierPayment[]> {
  try {
    const q = query(
      collection(db, COL_PAYMENTS),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(300)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map(
        (d) =>
          ({ id: d.id, ...(d.data() as Omit<SupplierPayment, 'id'>) }) as SupplierPayment
      )
      .sort((a, b) => {
        if (a.status === 'paid' && b.status !== 'paid') return -1;
        if (a.status !== 'paid' && b.status === 'paid') return 1;
        return (b.paymentDate || b.dueDate).localeCompare(a.paymentDate || a.dueDate);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COL_PAYMENTS);
  }
}

function sanitizePaymentCore(
  data: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: /^\d{4}-\d{2}$/.test(data.period) ? data.period : '2569-12',
    vendorName: clipStr(data.vendorName || 'ไม่ระบุซัพพลายเออร์', FIELD_LIMITS.vendorName),
    vendorTaxId: cleanTaxId(data.vendorTaxId),
    invoiceRef: clipStr(data.invoiceRef, FIELD_LIMITS.invoiceRefNote),
    dueDate: clipStr(data.dueDate, FIELD_LIMITS.invoiceDate),
    paymentDate: clipStr(data.paymentDate, FIELD_LIMITS.invoiceDate),
    grossAmount: roundMoney(data.grossAmount),
    whtAmount: roundMoney(data.whtAmount),
    netAmount: roundMoney(data.netAmount),
    paymentMethod: data.paymentMethod,
    paymentRef: clipStr(data.paymentRef, FIELD_LIMITS.paymentRef),
    status: data.status,
    remarks: clipStr(data.remarks, FIELD_LIMITS.remarks),
  };
}

export async function createSupplierPayment(
  data: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('pay');
  try {
    await setDoc(doc(db, COL_PAYMENTS, id), {
      ...sanitizePaymentCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${COL_PAYMENTS}/${id}`);
  }
}

export async function bulkCreateSupplierPayments(
  items: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const chunkSize = 350;
    let total = 0;
    for (let i = 0; i < items.length; i += chunkSize) {
      const wb = writeBatch(db);
      const chunk = items.slice(i, i + chunkSize);
      for (const item of chunk) {
        const id = makeSafeId('pay');
        wb.set(doc(db, COL_PAYMENTS, id), {
          ...sanitizePaymentCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await wb.commit();
      total += chunk.length;
    }
    return total;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COL_PAYMENTS);
  }
}

export async function bulkUpdateSupplierPayments(
  updates: {
    id: string;
    patch: Omit<
      SupplierPayment,
      'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'
    >;
  }[]
): Promise<number> {
  if (updates.length === 0) return 0;
  try {
    const chunkSize = 350;
    let total = 0;
    for (let i = 0; i < updates.length; i += chunkSize) {
      const wb = writeBatch(db);
      const chunk = updates.slice(i, i + chunkSize);
      for (const { id, patch } of chunk) {
        wb.update(doc(db, COL_PAYMENTS, id), {
          vendorName: clipStr(patch.vendorName || 'ไม่ระบุซัพพลายเออร์', FIELD_LIMITS.vendorName),
          vendorTaxId: cleanTaxId(patch.vendorTaxId),
          invoiceRef: clipStr(patch.invoiceRef, FIELD_LIMITS.invoiceRefNote),
          dueDate: clipStr(patch.dueDate, FIELD_LIMITS.invoiceDate),
          paymentDate: clipStr(patch.paymentDate, FIELD_LIMITS.invoiceDate),
          grossAmount: roundMoney(patch.grossAmount),
          whtAmount: roundMoney(patch.whtAmount),
          netAmount: roundMoney(patch.netAmount),
          paymentMethod: patch.paymentMethod,
          paymentRef: clipStr(patch.paymentRef, FIELD_LIMITS.paymentRef),
          status: patch.status,
          remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
          updatedAt: serverTimestamp(),
        });
      }
      await wb.commit();
      total += chunk.length;
    }
    return total;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COL_PAYMENTS);
  }
}

export async function recordSupplierPaymentPaid(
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
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_PAYMENTS, id), {
      paymentDate: clipStr(patch.paymentDate, FIELD_LIMITS.invoiceDate),
      whtAmount: roundMoney(patch.whtAmount),
      netAmount: roundMoney(patch.netAmount),
      paymentMethod: patch.paymentMethod,
      paymentRef: clipStr(patch.paymentRef, FIELD_LIMITS.paymentRef),
      status: patch.status,
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_PAYMENTS}/${id}`);
  }
}

export async function updateSupplierPaymentFull(
  id: string,
  patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  try {
    await updateDoc(doc(db, COL_PAYMENTS, id), {
      vendorName: clipStr(patch.vendorName || 'ไม่ระบุซัพพลายเออร์', FIELD_LIMITS.vendorName),
      vendorTaxId: cleanTaxId(patch.vendorTaxId),
      invoiceRef: clipStr(patch.invoiceRef, FIELD_LIMITS.invoiceRefNote),
      dueDate: clipStr(patch.dueDate, FIELD_LIMITS.invoiceDate),
      paymentDate: clipStr(patch.paymentDate, FIELD_LIMITS.invoiceDate),
      grossAmount: roundMoney(patch.grossAmount),
      whtAmount: roundMoney(patch.whtAmount),
      netAmount: roundMoney(patch.netAmount),
      paymentMethod: patch.paymentMethod,
      paymentRef: clipStr(patch.paymentRef, FIELD_LIMITS.paymentRef),
      status: patch.status,
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COL_PAYMENTS}/${id}`);
  }
}

export async function deleteSupplierPayment(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, COL_PAYMENTS, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COL_PAYMENTS}/${id}`);
  }
}

