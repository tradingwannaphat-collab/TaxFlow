import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { compareInvoicesByDate } from './audit';
import type {
  BillingTracker,
  Company,
  CompanySettings,
  DocIssue,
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

const KEY_COMPANIES = 'taxflow_db_companies';
const KEY_SETTINGS = 'taxflow_db_settings';
const KEY_INVOICES = 'taxflow_db_invoices';
const KEY_BATCHES = 'taxflow_db_batches';
const KEY_BILLING = 'taxflow_db_billing';
const KEY_PAYMENTS = 'taxflow_db_payments';

const LIST_LIMIT = 500;
const BATCH_CHUNK = 400;

function safeCompanyId(id?: string): string {
  const cleaned = clipStr(id || DEFAULT_COMPANY_ID, 128).replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || DEFAULT_COMPANY_ID;
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function cleanDocId(id: string | undefined, fallbackPrefix: string): string {
  const cleaned = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || makeSafeId(fallbackPrefix);
}

function cleanPeriod(period?: string): string {
  return period && /^\d{4}-\d{2}$/.test(period) ? period : '2569-12';
}

function cleanCompanyTaxId(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length === 13 ? digits : '';
}

function sanitizeAuditFlags(flags?: string[]): string[] {
  return (flags || [])
    .slice(0, FIELD_LIMITS.auditFlagsMax)
    .map((f) => clipStr(f, FIELD_LIMITS.auditFlagLen));
}

function cleanBatchId(id?: string): string {
  return clipStr(id || '', 128).replace(/[^a-zA-Z0-9_-]/g, '');
}

function sortCompanies(list: Company[]): Company[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'th'));
}

function sortInvoices(list: TaxInvoice[]): TaxInvoice[] {
  return [...list].sort(compareInvoicesByDate);
}

function sortBatches(list: HandoverBatch[]): HandoverBatch[] {
  return [...list].sort((a, b) => b.batchNo.localeCompare(a.batchNo));
}

function sortBillings(list: BillingTracker[]): BillingTracker[] {
  return [...list].sort((a, b) => b.forecastAmount - a.forecastAmount);
}

function sortPayments(list: SupplierPayment[]): SupplierPayment[] {
  return [...list].sort((a, b) => {
    if (a.status === 'paid' && b.status !== 'paid') return -1;
    if (a.status !== 'paid' && b.status === 'paid') return 1;
    return (b.paymentDate || b.dueDate).localeCompare(a.paymentDate || a.dueDate);
  });
}

// ------------------------------------------------------------------
// Companies
// ------------------------------------------------------------------
export async function fetchCompanies(uid: string): Promise<Company[]> {
  const path = 'companies';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return sortCompanies(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCompanies(
  uid: string,
  onData: (companies: Company[]) => void
): () => void {
  const path = 'companies';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortCompanies(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) })))
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createCompany(
  uid: string,
  data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<Company> {
  const id = makeSafeId('comp');
  const path = `companies/${id}`;
  const payload = {
    ownerId: uid,
    name: clipStr(data.name || 'บริษัทใหม่', FIELD_LIMITS.companyName),
    taxId: cleanCompanyTaxId(data.taxId),
    branchCode: clipStr(data.branchCode || '00000 (สำนักงานใหญ่)', 40),
    vatRate: Math.min(20, Math.max(0, Number(data.vatRate) || 7)),
    purchasingLead: clipStr(data.purchasingLead || 'ฝ่ายจัดซื้อ', FIELD_LIMITS.leadName),
    accountingLead: clipStr(data.accountingLead || 'ฝ่ายบัญชี', FIELD_LIMITS.leadName),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'companies', id), payload);
    return {
      id,
      ownerId: uid,
      name: payload.name,
      taxId: payload.taxId,
      branchCode: payload.branchCode,
      vatRate: payload.vatRate,
      purchasingLead: payload.purchasingLead,
      accountingLead: payload.accountingLead,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCompanyProfile(
  companyId: string,
  data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'companies', companyId), {
      name: clipStr(data.name || 'บริษัท', FIELD_LIMITS.companyName),
      taxId: cleanCompanyTaxId(data.taxId),
      branchCode: clipStr(data.branchCode || '00000 (สำนักงานใหญ่)', 40),
      vatRate: Math.min(20, Math.max(0, Number(data.vatRate) || 7)),
      purchasingLead: clipStr(data.purchasingLead || 'ฝ่ายจัดซื้อ', FIELD_LIMITS.leadName),
      accountingLead: clipStr(data.accountingLead || 'ฝ่ายบัญชี', FIELD_LIMITS.leadName),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCompanyProfile(companyId: string): Promise<void> {
  const path = `companies/${companyId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ------------------------------------------------------------------
// Company Settings
// ------------------------------------------------------------------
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
  const path = `companySettings/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'companySettings', uid));
    if (!snap.exists()) return defaultCompanySettings(uid);
    const data = snap.data() as Partial<CompanySettings>;
    return { ...defaultCompanySettings(uid), ...data, ownerId: uid };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCompanySettings(
  uid: string,
  settings: Omit<CompanySettings, 'ownerId' | 'updatedAt'>
): Promise<void> {
  const path = `companySettings/${uid}`;
  const payload = {
    ownerId: uid,
    companyName: clipStr(settings.companyName || 'บริษัทของฉัน', FIELD_LIMITS.companyName),
    taxId: cleanCompanyTaxId(settings.taxId),
    branchCode: clipStr(settings.branchCode, FIELD_LIMITS.branchCode),
    activePeriod: cleanPeriod(settings.activePeriod),
    vatRate: Math.min(20, Math.max(0, Number(settings.vatRate) || 7)),
    purchasingLead: clipStr(settings.purchasingLead, FIELD_LIMITS.leadName),
    accountingLead: clipStr(settings.accountingLead, FIELD_LIMITS.leadName),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'companySettings', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ------------------------------------------------------------------
// Tax Invoices
// ------------------------------------------------------------------
function sanitizeInvoiceCore(
  data: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: cleanPeriod(data.period),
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
    hasBillingSlipReceived: Boolean(data.hasBillingSlipReceived),
    billingSlipHandedOver: Boolean(data.billingSlipHandedOver),
    verifyStatus: data.verifyStatus,
    auditFlags: sanitizeAuditFlags(data.auditFlags),
    handoverBatchId: cleanBatchId(data.handoverBatchId),
    billingNoteDate: clipStr(data.billingNoteDate, FIELD_LIMITS.invoiceDate),
    remarks: clipStr(data.remarks, FIELD_LIMITS.remarks),
  };
}

export async function fetchInvoices(
  uid: string,
  period: string
): Promise<TaxInvoice[]> {
  const path = 'taxInvoices';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(LIST_LIMIT)
    );
    const snap = await getDocs(q);
    return sortInvoices(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaxInvoice, 'id'>) }))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeInvoices(
  uid: string,
  period: string,
  onData: (rows: TaxInvoice[]) => void
): () => void {
  const path = 'taxInvoices';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    where('period', '==', period),
    limit(LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortInvoices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaxInvoice, 'id'>) })))
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createInvoice(
  data: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('inv');
  const path = `taxInvoices/${id}`;
  try {
    await setDoc(doc(db, 'taxInvoices', id), {
      ...sanitizeInvoiceCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bulkCreateInvoices(
  items: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    for (let i = 0; i < items.length; i += BATCH_CHUNK) {
      const slice = items.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const id = makeSafeId('inv');
        batch.set(doc(db, 'taxInvoices', id), {
          ...sanitizeInvoiceCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'taxInvoices');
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
    for (let i = 0; i < updates.length; i += BATCH_CHUNK) {
      const slice = updates.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const u of slice) {
        // Note: Omit companyId so firestore.rules affectedKeys().hasOnly(...) passes.
        batch.update(doc(db, 'taxInvoices', u.id), {
          seqNo: Math.max(0, Math.round(Number(u.patch.seqNo) || 0)),
          invoiceDate: clipStr(u.patch.invoiceDate, FIELD_LIMITS.invoiceDate),
          weekNo: clampWeek(u.patch.weekNo),
          invoiceNo: clipStr(u.patch.invoiceNo || 'NO-REF', FIELD_LIMITS.invoiceNo),
          vendorName: clipStr(u.patch.vendorName || 'ไม่ระบุชื่อผู้ขาย', FIELD_LIMITS.vendorName),
          vendorTaxId: cleanTaxId(u.patch.vendorTaxId),
          branch: clipStr(u.patch.branch || 'สำนักงานใหญ่', FIELD_LIMITS.branch),
          baseAmount: roundMoney(u.patch.baseAmount),
          vatAmount: roundMoney(u.patch.vatAmount),
          totalAmount: roundMoney(u.patch.totalAmount),
          poGrnRef: clipStr(u.patch.poGrnRef, FIELD_LIMITS.poGrnRef),
          hasPhysicalDoc: Boolean(u.patch.hasPhysicalDoc),
          hasGrnDoc: Boolean(u.patch.hasGrnDoc),
          hasBillingSlipReceived: Boolean(u.patch.hasBillingSlipReceived),
          billingSlipHandedOver: Boolean(u.patch.billingSlipHandedOver),
          verifyStatus: u.patch.verifyStatus,
          auditFlags: sanitizeAuditFlags(u.patch.auditFlags),
          billingNoteDate: clipStr(u.patch.billingNoteDate, FIELD_LIMITS.invoiceDate),
          remarks: clipStr(u.patch.remarks, FIELD_LIMITS.remarks),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return updates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'taxInvoices');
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
  > &
    Partial<Pick<TaxInvoice, 'hasBillingSlipReceived' | 'billingSlipHandedOver'>>
): Promise<void> {
  const path = `taxInvoices/${id}`;
  try {
    const payload: Record<string, unknown> = {
      hasPhysicalDoc: Boolean(patch.hasPhysicalDoc),
      hasGrnDoc: Boolean(patch.hasGrnDoc),
      verifyStatus: patch.verifyStatus,
      auditFlags: sanitizeAuditFlags(patch.auditFlags),
      weekNo: clampWeek(patch.weekNo),
      poGrnRef: clipStr(patch.poGrnRef, FIELD_LIMITS.poGrnRef),
      billingNoteDate: clipStr(patch.billingNoteDate, FIELD_LIMITS.invoiceDate),
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    };
    if (patch.hasBillingSlipReceived !== undefined) {
      payload.hasBillingSlipReceived = Boolean(patch.hasBillingSlipReceived);
    }
    if (patch.billingSlipHandedOver !== undefined) {
      payload.billingSlipHandedOver = Boolean(patch.billingSlipHandedOver);
    }
    await updateDoc(doc(db, 'taxInvoices', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceFull(
  id: string,
  patch: Omit<
    TaxInvoice,
    'id' | 'ownerId' | 'period' | 'handoverBatchId' | 'createdAt' | 'updatedAt'
  >
): Promise<void> {
  await bulkUpdateInvoices([{ id, patch }]);
}

export async function deleteInvoice(id: string): Promise<void> {
  const path = `taxInvoices/${id}`;
  try {
    await deleteDoc(doc(db, 'taxInvoices', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCompanyPeriodInvoices(
  uid: string,
  period: string,
  companyId: string
): Promise<number> {
  const targetCompanyId = safeCompanyId(companyId);
  const allInPeriod = await fetchInvoices(uid, period);
  const targets = allInPeriod.filter(
    (inv) => (inv.companyId || DEFAULT_COMPANY_ID) === targetCompanyId
  );
  if (targets.length === 0) return 0;
  try {
    for (let i = 0; i < targets.length; i += BATCH_CHUNK) {
      const slice = targets.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const inv of slice) {
        batch.delete(doc(db, 'taxInvoices', inv.id));
      }
      await batch.commit();
    }
    return targets.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'taxInvoices');
  }
}

export async function replaceCompanyPeriodInvoices(
  uid: string,
  period: string,
  companyId: string,
  items: Omit<TaxInvoice, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<{ deleted: number; created: number }> {
  const deleted = await deleteCompanyPeriodInvoices(uid, period, companyId);
  const sorted = [...items]
    .sort(compareInvoicesByDate)
    .map((item, idx) => ({
      ...item,
      seqNo: idx + 1,
    }));
  const created = await bulkCreateInvoices(sorted);
  return { deleted, created };
}

export async function resequenceCompanyPeriodInvoices(
  uid: string,
  period: string,
  companyId: string
): Promise<number> {
  const targetCompanyId = safeCompanyId(companyId);
  const allInPeriod = await fetchInvoices(uid, period);
  const companyRows = allInPeriod
    .filter((inv) => (inv.companyId || DEFAULT_COMPANY_ID) === targetCompanyId)
    .sort(compareInvoicesByDate);

  const updates: { id: string; seqNo: number }[] = [];
  companyRows.forEach((inv, idx) => {
    const expectedSeq = idx + 1;
    if (inv.seqNo !== expectedSeq) {
      updates.push({ id: inv.id, seqNo: expectedSeq });
    }
  });

  if (updates.length === 0) return 0;

  try {
    for (let i = 0; i < updates.length; i += BATCH_CHUNK) {
      const slice = updates.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const u of slice) {
        batch.update(doc(db, 'taxInvoices', u.id), {
          seqNo: u.seqNo,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return updates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'taxInvoices');
  }
}

// ------------------------------------------------------------------
// Handover Batches
// ------------------------------------------------------------------
export async function fetchHandoverBatches(
  uid: string,
  period: string
): Promise<HandoverBatch[]> {
  const path = 'handoverBatches';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(200)
    );
    const snap = await getDocs(q);
    return sortBatches(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HandoverBatch, 'id'>) }))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeHandoverBatches(
  uid: string,
  period: string,
  onData: (rows: HandoverBatch[]) => void
): () => void {
  const path = 'handoverBatches';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    where('period', '==', period),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortBatches(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HandoverBatch, 'id'>) }))
        )
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createHandoverBatchWithInvoices(
  batchData: Omit<HandoverBatch, 'id' | 'createdAt' | 'updatedAt'>,
  invoiceIds: string[]
): Promise<string> {
  const batchId = makeSafeId('ho');
  const path = `handoverBatches/${batchId}`;
  try {
    const wb = writeBatch(db);
    wb.set(doc(db, 'handoverBatches', batchId), {
      ownerId: batchData.ownerId,
      companyId: safeCompanyId(batchData.companyId),
      batchNo: clipStr(batchData.batchNo, FIELD_LIMITS.batchNo),
      period: cleanPeriod(batchData.period),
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
    const nextStatus = batchData.status === 'submitted' ? 'handed_over' : 'verified';
    for (const invId of invoiceIds) {
      wb.update(doc(db, 'taxInvoices', invId), {
        handoverBatchId: batchId,
        verifyStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }
    await wb.commit();
    return batchId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateHandoverStatus(
  batchId: string,
  status: HandoverBatch['status'],
  notes: string,
  linkedInvoiceIds: string[] = []
): Promise<void> {
  const path = `handoverBatches/${batchId}`;
  try {
    const wb = writeBatch(db);
    wb.update(doc(db, 'handoverBatches', batchId), {
      status,
      notes: clipStr(notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    });
    if (
      linkedInvoiceIds.length > 0 &&
      (status === 'submitted' || status === 'acknowledged' || status === 'returned')
    ) {
      const nextStatus = status === 'returned' ? 'issue' : 'handed_over';
      for (const invId of linkedInvoiceIds) {
        wb.update(doc(db, 'taxInvoices', invId), {
          handoverBatchId: batchId,
          verifyStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteHandoverBatch(
  batchId: string,
  linkedInvoiceIds: string[]
): Promise<void> {
  const path = `handoverBatches/${batchId}`;
  try {
    const wb = writeBatch(db);
    wb.delete(doc(db, 'handoverBatches', batchId));
    for (const invId of linkedInvoiceIds) {
      wb.update(doc(db, 'taxInvoices', invId), {
        handoverBatchId: '',
        verifyStatus: 'verified',
        updatedAt: serverTimestamp(),
      });
    }
    await wb.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ------------------------------------------------------------------
// Billing Trackers
// ------------------------------------------------------------------
function sanitizeSelectedInvoiceIds(ids?: string[]): string[] {
  return Array.from(
    new Set(
      (ids || [])
        .map((id) => clipStr(id, 128).replace(/[^a-zA-Z0-9_-]/g, ''))
        .filter(Boolean)
    )
  ).slice(0, 200);
}

function sanitizeCreditTermDays(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 30;
  return Math.min(365, Math.max(0, Math.round(num)));
}

function sanitizeBillingCore(
  data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
) {
  const mode = data.billingMode === 'selected' ? 'selected' : 'all';
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: cleanPeriod(data.period),
    vendorName: clipStr(data.vendorName || 'ไม่ระบุผู้ขาย', FIELD_LIMITS.vendorName),
    vendorTaxId: cleanTaxId(data.vendorTaxId),
    creditTermDays: sanitizeCreditTermDays(data.creditTermDays),
    expectedBillingDate: clipStr(data.expectedBillingDate, FIELD_LIMITS.invoiceDate),
    forecastAmount: roundMoney(data.forecastAmount),
    actualBillingDate: clipStr(data.actualBillingDate, FIELD_LIMITS.invoiceDate),
    billingSlipNo: clipStr(data.billingSlipNo, FIELD_LIMITS.billingSlipNo),
    actualAmount: roundMoney(data.actualAmount),
    hasBillingSlipReceived: Boolean(data.hasBillingSlipReceived),
    billingSlipScanReceived: Boolean(data.billingSlipScanReceived),
    billingSlipHandedOver: Boolean(data.billingSlipHandedOver),
    billingSlipHandoverDate: clipStr(data.billingSlipHandoverDate, FIELD_LIMITS.invoiceDate),
    billingSlipReceiver: clipStr(data.billingSlipReceiver, FIELD_LIMITS.leadName),
    billingMode: mode,
    selectedInvoiceIds: sanitizeSelectedInvoiceIds(data.selectedInvoiceIds),
    carryOverInvoiceCount: Math.min(500, Math.max(0, Math.round(Number(data.carryOverInvoiceCount) || 0))),
    carryOverAmount: roundMoney(data.carryOverAmount || 0),
    hasVat: data.hasVat !== false,
    status: data.status,
    invoiceRefNote: clipStr(data.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
    remarks: clipStr(data.remarks, FIELD_LIMITS.remarks),
  };
}

export async function fetchBillingTrackers(
  uid: string,
  period: string
): Promise<BillingTracker[]> {
  const path = 'billingTrackers';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(LIST_LIMIT)
    );
    const snap = await getDocs(q);
    return sortBillings(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BillingTracker, 'id'>) }))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeBillingTrackers(
  uid: string,
  period: string,
  onData: (rows: BillingTracker[]) => void
): () => void {
  const path = 'billingTrackers';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    where('period', '==', period),
    limit(LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortBillings(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BillingTracker, 'id'>) }))
        )
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createBillingTracker(
  data: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('bill');
  const path = `billingTrackers/${id}`;
  try {
    await setDoc(doc(db, 'billingTrackers', id), {
      ...sanitizeBillingCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bulkCreateBillingTrackers(
  items: Omit<BillingTracker, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    for (let i = 0; i < items.length; i += BATCH_CHUNK) {
      const slice = items.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const id = makeSafeId('bill');
        batch.set(doc(db, 'billingTrackers', id), {
          ...sanitizeBillingCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'billingTrackers');
  }
}

export async function updateBillingActual(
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
): Promise<void> {
  const path = `billingTrackers/${id}`;
  try {
    await updateDoc(doc(db, 'billingTrackers', id), {
      actualBillingDate: clipStr(patch.actualBillingDate, FIELD_LIMITS.invoiceDate),
      billingSlipNo: clipStr(patch.billingSlipNo, FIELD_LIMITS.billingSlipNo),
      actualAmount: roundMoney(patch.actualAmount),
      hasBillingSlipReceived: Boolean(patch.hasBillingSlipReceived),
      billingSlipScanReceived: Boolean(patch.billingSlipScanReceived),
      billingSlipHandedOver: Boolean(patch.billingSlipHandedOver),
      billingSlipHandoverDate: clipStr(patch.billingSlipHandoverDate, FIELD_LIMITS.invoiceDate),
      billingSlipReceiver: clipStr(patch.billingSlipReceiver, FIELD_LIMITS.leadName),
      status: patch.status,
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateBillingDocFlags(
  id: string,
  patch: {
    hasBillingSlipReceived: boolean;
    billingSlipScanReceived: boolean;
    billingSlipHandedOver: boolean;
    billingSlipHandoverDate: string;
    billingSlipReceiver: string;
  }
): Promise<void> {
  const path = `billingTrackers/${id}`;
  try {
    await updateDoc(doc(db, 'billingTrackers', id), {
      hasBillingSlipReceived: Boolean(patch.hasBillingSlipReceived),
      billingSlipScanReceived: Boolean(patch.billingSlipScanReceived),
      billingSlipHandedOver: Boolean(patch.billingSlipHandedOver),
      billingSlipHandoverDate: clipStr(patch.billingSlipHandoverDate, FIELD_LIMITS.invoiceDate),
      billingSlipReceiver: clipStr(patch.billingSlipReceiver, FIELD_LIMITS.leadName),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateBillingFull(
  id: string,
  patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `billingTrackers/${id}`;
  try {
    await updateDoc(doc(db, 'billingTrackers', id), {
      vendorName: clipStr(patch.vendorName || 'ไม่ระบุผู้ขาย', FIELD_LIMITS.vendorName),
      vendorTaxId: cleanTaxId(patch.vendorTaxId),
      creditTermDays: sanitizeCreditTermDays(patch.creditTermDays),
      expectedBillingDate: clipStr(patch.expectedBillingDate, FIELD_LIMITS.invoiceDate),
      forecastAmount: roundMoney(patch.forecastAmount),
      actualBillingDate: clipStr(patch.actualBillingDate, FIELD_LIMITS.invoiceDate),
      billingSlipNo: clipStr(patch.billingSlipNo, FIELD_LIMITS.billingSlipNo),
      actualAmount: roundMoney(patch.actualAmount),
      hasBillingSlipReceived: Boolean(patch.hasBillingSlipReceived),
      billingSlipScanReceived: Boolean(patch.billingSlipScanReceived),
      billingSlipHandedOver: Boolean(patch.billingSlipHandedOver),
      billingSlipHandoverDate: clipStr(patch.billingSlipHandoverDate, FIELD_LIMITS.invoiceDate),
      billingSlipReceiver: clipStr(patch.billingSlipReceiver, FIELD_LIMITS.leadName),
      billingMode: patch.billingMode === 'selected' ? 'selected' : 'all',
      selectedInvoiceIds: sanitizeSelectedInvoiceIds(patch.selectedInvoiceIds),
      carryOverInvoiceCount: Math.min(
        500,
        Math.max(0, Math.round(Number(patch.carryOverInvoiceCount) || 0))
      ),
      carryOverAmount: roundMoney(patch.carryOverAmount || 0),
      hasVat: patch.hasVat !== false,
      status: patch.status,
      invoiceRefNote: clipStr(patch.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateBillingSelection(
  id: string,
  patch: {
    billingMode: 'all' | 'selected';
    selectedInvoiceIds: string[];
    carryOverInvoiceCount: number;
    carryOverAmount: number;
    forecastAmount: number;
    invoiceRefNote: string;
    status: BillingTracker['status'];
    remarks: string;
  }
): Promise<void> {
  const path = `billingTrackers/${id}`;
  try {
    await updateDoc(doc(db, 'billingTrackers', id), {
      billingMode: patch.billingMode === 'selected' ? 'selected' : 'all',
      selectedInvoiceIds: sanitizeSelectedInvoiceIds(patch.selectedInvoiceIds),
      carryOverInvoiceCount: Math.min(
        500,
        Math.max(0, Math.round(Number(patch.carryOverInvoiceCount) || 0))
      ),
      carryOverAmount: roundMoney(patch.carryOverAmount || 0),
      forecastAmount: roundMoney(patch.forecastAmount),
      invoiceRefNote: clipStr(patch.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
      status: patch.status,
      remarks: clipStr(patch.remarks, FIELD_LIMITS.remarks),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBillingTracker(id: string): Promise<void> {
  const path = `billingTrackers/${id}`;
  try {
    await deleteDoc(doc(db, 'billingTrackers', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkUpdateBillingTrackers(
  updates: {
    id: string;
    patch: Omit<BillingTracker, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
  }[]
): Promise<number> {
  if (updates.length === 0) return 0;
  try {
    for (let i = 0; i < updates.length; i += BATCH_CHUNK) {
      const slice = updates.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const u of slice) {
        // Omit ownerId, period, companyId, createdAt so firestore.rules affectedKeys().hasOnly(...) passes.
        batch.update(doc(db, 'billingTrackers', u.id), {
          vendorName: clipStr(u.patch.vendorName || 'ไม่ระบุผู้ขาย', FIELD_LIMITS.vendorName),
          vendorTaxId: cleanTaxId(u.patch.vendorTaxId),
          creditTermDays: sanitizeCreditTermDays(u.patch.creditTermDays),
          expectedBillingDate: clipStr(u.patch.expectedBillingDate, FIELD_LIMITS.invoiceDate),
          forecastAmount: roundMoney(u.patch.forecastAmount),
          actualBillingDate: clipStr(u.patch.actualBillingDate, FIELD_LIMITS.invoiceDate),
          billingSlipNo: clipStr(u.patch.billingSlipNo, FIELD_LIMITS.billingSlipNo),
          actualAmount: roundMoney(u.patch.actualAmount),
          hasBillingSlipReceived: Boolean(u.patch.hasBillingSlipReceived),
          billingSlipScanReceived: Boolean(u.patch.billingSlipScanReceived),
          billingSlipHandedOver: Boolean(u.patch.billingSlipHandedOver),
          billingSlipHandoverDate: clipStr(
            u.patch.billingSlipHandoverDate,
            FIELD_LIMITS.invoiceDate
          ),
          billingSlipReceiver: clipStr(u.patch.billingSlipReceiver, FIELD_LIMITS.leadName),
          billingMode: u.patch.billingMode === 'selected' ? 'selected' : 'all',
          selectedInvoiceIds: sanitizeSelectedInvoiceIds(u.patch.selectedInvoiceIds),
          carryOverInvoiceCount: Math.min(
            500,
            Math.max(0, Math.round(Number(u.patch.carryOverInvoiceCount) || 0))
          ),
          carryOverAmount: roundMoney(u.patch.carryOverAmount || 0),
          hasVat: u.patch.hasVat !== false,
          status: u.patch.status,
          invoiceRefNote: clipStr(u.patch.invoiceRefNote, FIELD_LIMITS.invoiceRefNote),
          remarks: clipStr(u.patch.remarks, FIELD_LIMITS.remarks),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return updates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'billingTrackers');
  }
}

export async function bulkDeleteBillingTrackers(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  try {
    for (let i = 0; i < ids.length; i += BATCH_CHUNK) {
      const slice = ids.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const id of slice) {
        batch.delete(doc(db, 'billingTrackers', id));
      }
      await batch.commit();
    }
    return ids.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'billingTrackers');
  }
}

export async function deleteCompanyPeriodBillingTrackers(
  uid: string,
  period: string,
  companyId: string
): Promise<number> {
  const targetCompanyId = safeCompanyId(companyId);
  const allInPeriod = await fetchBillingTrackers(uid, period);
  const targets = allInPeriod.filter(
    (t) => (t.companyId || DEFAULT_COMPANY_ID) === targetCompanyId
  );
  return bulkDeleteBillingTrackers(targets.map((t) => t.id));
}

// ------------------------------------------------------------------
// Supplier Payments
// ------------------------------------------------------------------
function sanitizePaymentCore(
  data: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: cleanPeriod(data.period),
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

export async function fetchSupplierPayments(
  uid: string,
  period: string
): Promise<SupplierPayment[]> {
  const path = 'supplierPayments';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('period', '==', period),
      limit(LIST_LIMIT)
    );
    const snap = await getDocs(q);
    return sortPayments(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierPayment, 'id'>) }))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeSupplierPayments(
  uid: string,
  period: string,
  onData: (rows: SupplierPayment[]) => void
): () => void {
  const path = 'supplierPayments';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    where('period', '==', period),
    limit(LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortPayments(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierPayment, 'id'>) }))
        )
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createSupplierPayment(
  data: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('pay');
  const path = `supplierPayments/${id}`;
  try {
    await setDoc(doc(db, 'supplierPayments', id), {
      ...sanitizePaymentCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bulkCreateSupplierPayments(
  items: Omit<SupplierPayment, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    for (let i = 0; i < items.length; i += BATCH_CHUNK) {
      const slice = items.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const id = makeSafeId('pay');
        batch.set(doc(db, 'supplierPayments', id), {
          ...sanitizePaymentCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'supplierPayments');
  }
}

export async function bulkUpdateSupplierPayments(
  updates: {
    id: string;
    patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>;
  }[]
): Promise<number> {
  if (updates.length === 0) return 0;
  try {
    for (let i = 0; i < updates.length; i += BATCH_CHUNK) {
      const slice = updates.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const u of slice) {
        // Note: Omit companyId so firestore.rules affectedKeys().hasOnly(...) passes.
        batch.update(doc(db, 'supplierPayments', u.id), {
          vendorName: clipStr(
            u.patch.vendorName || 'ไม่ระบุซัพพลายเออร์',
            FIELD_LIMITS.vendorName
          ),
          vendorTaxId: cleanTaxId(u.patch.vendorTaxId),
          invoiceRef: clipStr(u.patch.invoiceRef, FIELD_LIMITS.invoiceRefNote),
          dueDate: clipStr(u.patch.dueDate, FIELD_LIMITS.invoiceDate),
          paymentDate: clipStr(u.patch.paymentDate, FIELD_LIMITS.invoiceDate),
          grossAmount: roundMoney(u.patch.grossAmount),
          whtAmount: roundMoney(u.patch.whtAmount),
          netAmount: roundMoney(u.patch.netAmount),
          paymentMethod: u.patch.paymentMethod,
          paymentRef: clipStr(u.patch.paymentRef, FIELD_LIMITS.paymentRef),
          status: u.patch.status,
          remarks: clipStr(u.patch.remarks, FIELD_LIMITS.remarks),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return updates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'supplierPayments');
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
  const path = `supplierPayments/${id}`;
  try {
    await updateDoc(doc(db, 'supplierPayments', id), {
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
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSupplierPaymentFull(
  id: string,
  patch: Omit<SupplierPayment, 'id' | 'ownerId' | 'period' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  await bulkUpdateSupplierPayments([{ id, patch }]);
}

export async function deleteSupplierPayment(id: string): Promise<void> {
  const path = `supplierPayments/${id}`;
  try {
    await deleteDoc(doc(db, 'supplierPayments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkDeleteSupplierPayments(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  try {
    for (let i = 0; i < ids.length; i += BATCH_CHUNK) {
      const slice = ids.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const id of slice) {
        batch.delete(doc(db, 'supplierPayments', id));
      }
      await batch.commit();
    }
    return ids.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'supplierPayments');
  }
}

// ------------------------------------------------------------------
// One-time Local -> Cloud Migration Helper
// ------------------------------------------------------------------
function readLocalList<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export interface LocalMigrationSummary {
  companies: number;
  invoices: number;
  batches: number;
  billings: number;
  payments: number;
  total: number;
}

export function getLocalMigrationSummary(): LocalMigrationSummary {
  const companies = readLocalList<Company>(KEY_COMPANIES).length;
  const invoices = readLocalList<TaxInvoice>(KEY_INVOICES).length;
  const batches = readLocalList<HandoverBatch>(KEY_BATCHES).length;
  const billings = readLocalList<BillingTracker>(KEY_BILLING).length;
  const payments = readLocalList<SupplierPayment>(KEY_PAYMENTS).length;
  return {
    companies,
    invoices,
    batches,
    billings,
    payments,
    total: companies + invoices + batches + billings + payments,
  };
}

export function clearLocalMigrationData(): void {
  try {
    [KEY_COMPANIES, KEY_SETTINGS, KEY_INVOICES, KEY_BATCHES, KEY_BILLING, KEY_PAYMENTS].forEach(
      (k) => window.localStorage.removeItem(k)
    );
  } catch {
    // ignore storage errors
  }
}

export async function migrateLocalDataToCloud(uid: string): Promise<number> {
  const companies = readLocalList<Company>(KEY_COMPANIES);
  const invoices = readLocalList<TaxInvoice>(KEY_INVOICES);
  const batches = readLocalList<HandoverBatch>(KEY_BATCHES);
  const billings = readLocalList<BillingTracker>(KEY_BILLING);
  const payments = readLocalList<SupplierPayment>(KEY_PAYMENTS);

  const ops: { col: string; id: string; data: Record<string, unknown> }[] = [];

  for (const c of companies) {
    ops.push({
      col: 'companies',
      id: cleanDocId(c.id, 'comp'),
      data: {
        ownerId: uid,
        name: clipStr(c.name || 'บริษัท', FIELD_LIMITS.companyName),
        taxId: cleanCompanyTaxId(c.taxId),
        branchCode: clipStr(c.branchCode || '00000 (สำนักงานใหญ่)', 40),
        vatRate: Math.min(20, Math.max(0, Number(c.vatRate) || 7)),
        purchasingLead: clipStr(c.purchasingLead || 'ฝ่ายจัดซื้อ', FIELD_LIMITS.leadName),
        accountingLead: clipStr(c.accountingLead || 'ฝ่ายบัญชี', FIELD_LIMITS.leadName),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const inv of invoices) {
    ops.push({
      col: 'taxInvoices',
      id: cleanDocId(inv.id, 'inv'),
      data: {
        ...sanitizeInvoiceCore({ ...inv, ownerId: uid }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const b of batches) {
    ops.push({
      col: 'handoverBatches',
      id: cleanDocId(b.id, 'ho'),
      data: {
        ownerId: uid,
        companyId: safeCompanyId(b.companyId),
        batchNo: clipStr(b.batchNo || 'HO', FIELD_LIMITS.batchNo),
        period: cleanPeriod(b.period),
        weekNo: clampWeek(b.weekNo),
        handoverDate: clipStr(b.handoverDate, FIELD_LIMITS.invoiceDate),
        senderName: clipStr(b.senderName, FIELD_LIMITS.leadName),
        receiverName: clipStr(b.receiverName, FIELD_LIMITS.leadName),
        invoiceCount: Math.max(0, Math.round(Number(b.invoiceCount) || 0)),
        totalBaseAmount: roundMoney(b.totalBaseAmount),
        totalVatAmount: roundMoney(b.totalVatAmount),
        totalAmount: roundMoney(b.totalAmount),
        status: b.status === 'submitted' ? 'submitted' : 'draft',
        hasTaxInvoice: Boolean(b.hasTaxInvoice),
        hasGrn: Boolean(b.hasGrn),
        hasPo: Boolean(b.hasPo),
        hasBillingSlip: Boolean(b.hasBillingSlip),
        notes: clipStr(b.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const bill of billings) {
    ops.push({
      col: 'billingTrackers',
      id: cleanDocId(bill.id, 'bill'),
      data: {
        ...sanitizeBillingCore({ ...bill, ownerId: uid }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const pay of payments) {
    ops.push({
      col: 'supplierPayments',
      id: cleanDocId(pay.id, 'pay'),
      data: {
        ...sanitizePaymentCore({ ...pay, ownerId: uid }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  try {
    // Also migrate primary company settings if saved locally.
    const rawSettings = window.localStorage.getItem(KEY_SETTINGS);
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings) as Partial<CompanySettings>;
      await saveCompanySettings(uid, {
        companyName: parsed.companyName || defaultCompanySettings(uid).companyName,
        taxId: parsed.taxId || '',
        branchCode: parsed.branchCode || '00000 (สำนักงานใหญ่)',
        activePeriod: cleanPeriod(parsed.activePeriod),
        vatRate: Number(parsed.vatRate) || 7,
        purchasingLead: parsed.purchasingLead || 'ฝ่ายจัดซื้อ',
        accountingLead: parsed.accountingLead || 'ฝ่ายบัญชี',
      });
    }

    for (let i = 0; i < ops.length; i += BATCH_CHUNK) {
      const slice = ops.slice(i, i + BATCH_CHUNK);
      const wb = writeBatch(db);
      for (const op of slice) {
        wb.set(doc(db, op.col, op.id), op.data);
      }
      await wb.commit();
    }

    clearLocalMigrationData();
    return ops.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'migration');
  }
}

// ------------------------------------------------------------------
// Cross-Account Workspace Sharing (knichari3@gmail.com -> tradingwannaphat@gmail.com)
// ------------------------------------------------------------------
export const SHARE_OWNER_EMAIL = 'knichari3@gmail.com';
export const SHARE_MEMBER_EMAIL = 'tradingwannaphat@gmail.com';

export interface WorkspaceAccessGrant {
  memberEmail: string;
  ownerId: string;
  ownerEmail: string;
  role: 'editor';
  updatedAt?: unknown;
}

export function subscribeSharedWorkspaceAccess(
  memberEmail: string,
  onData: (grant: WorkspaceAccessGrant | null) => void
): () => void {
  const email = memberEmail.trim().toLowerCase();
  const path = `workspaceAccess/${email}`;
  return onSnapshot(
    doc(db, 'workspaceAccess', email),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as WorkspaceAccessGrant);
    },
    (error) => {
      console.error('Shared workspace listener error:', path, error);
      onData(null);
    }
  );
}

export async function fetchOwnerShareStatus(
  memberEmail: string
): Promise<WorkspaceAccessGrant | null> {
  const email = memberEmail.trim().toLowerCase();
  const path = `workspaceAccess/${email}`;
  try {
    const snap = await getDoc(doc(db, 'workspaceAccess', email));
    if (!snap.exists()) return null;
    return snap.data() as WorkspaceAccessGrant;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureOwnerShareGrant(
  ownerUid: string,
  ownerEmail: string,
  memberEmail: string
): Promise<WorkspaceAccessGrant> {
  const member = memberEmail.trim().toLowerCase();
  const owner = ownerEmail.trim().toLowerCase();
  const path = `workspaceAccess/${member}`;
  try {
    const ref = doc(db, 'workspaceAccess', member);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as WorkspaceAccessGrant;
      if (existing.ownerId === ownerUid && existing.role === 'editor') {
        return existing;
      }
      await updateDoc(ref, {
        role: 'editor',
        updatedAt: serverTimestamp(),
      });
      return { ...existing, role: 'editor', updatedAt: new Date() };
    }
    const payload = {
      memberEmail: member,
      ownerId: ownerUid,
      ownerEmail: owner,
      role: 'editor' as const,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      memberEmail: member,
      ownerId: ownerUid,
      ownerEmail: owner,
      role: 'editor',
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeOwnerShareGrant(memberEmail: string): Promise<void> {
  const email = memberEmail.trim().toLowerCase();
  const path = `workspaceAccess/${email}`;
  try {
    await deleteDoc(doc(db, 'workspaceAccess', email));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ------------------------------------------------------------------
// Document Follow-up Issues (ติดตามปัญหาเอกสารกับผู้ส่ง)
// ------------------------------------------------------------------
function sanitizeMissingDocs(docs?: string[]): string[] {
  return (docs || []).slice(0, 10).map((d) => clipStr(d, 60)).filter(Boolean);
}

function sortDocIssues(list: DocIssue[]): DocIssue[] {
  const statusRank: Record<DocIssue['status'], number> = {
    open: 0,
    following_up: 1,
    waiting_sender: 2,
    resolved: 3,
    cancelled: 4,
  };
  const priorityRank: Record<DocIssue['priority'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return [...list].sort((a, b) => {
    const sr = statusRank[a.status] - statusRank[b.status];
    if (sr !== 0) return sr;
    const pr = priorityRank[a.priority] - priorityRank[b.priority];
    if (pr !== 0) return pr;
    return (a.followUpDate || '99/99/9999').localeCompare(b.followUpDate || '99/99/9999');
  });
}

function sanitizeDocIssueCore(
  data: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>
) {
  return {
    ownerId: data.ownerId,
    companyId: safeCompanyId(data.companyId),
    period: cleanPeriod(data.period),
    issueType: data.issueType,
    invoiceNo: clipStr(data.invoiceNo, FIELD_LIMITS.invoiceNo),
    poGrnRef: clipStr(data.poGrnRef, FIELD_LIMITS.poGrnRef),
    vendorName: clipStr(data.vendorName || 'ไม่ระบุผู้ขาย / ผู้ส่ง', FIELD_LIMITS.vendorName),
    docSender: clipStr(data.docSender, 120),
    missingDocs: sanitizeMissingDocs(data.missingDocs),
    amount: roundMoney(data.amount),
    priority: data.priority,
    status: data.status,
    reportedDate: clipStr(data.reportedDate, FIELD_LIMITS.invoiceDate),
    followUpDate: clipStr(data.followUpDate, FIELD_LIMITS.invoiceDate),
    resolvedDate: clipStr(data.resolvedDate, FIELD_LIMITS.invoiceDate),
    lastContactNote: clipStr(data.lastContactNote, 1000),
  };
}

export function subscribeDocIssues(
  uid: string,
  period: string,
  onData: (rows: DocIssue[]) => void
): () => void {
  const path = 'docIssues';
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    where('period', '==', period),
    limit(LIST_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        sortDocIssues(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DocIssue, 'id'>) }))
        )
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createDocIssue(
  data: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('iss');
  const path = `docIssues/${id}`;
  try {
    await setDoc(doc(db, 'docIssues', id), {
      ...sanitizeDocIssueCore(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bulkCreateDocIssues(
  items: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>[]
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    for (let i = 0; i < items.length; i += BATCH_CHUNK) {
      const slice = items.slice(i, i + BATCH_CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const id = makeSafeId('iss');
        batch.set(doc(db, 'docIssues', id), {
          ...sanitizeDocIssueCore(item),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'docIssues');
  }
}

export async function updateDocIssueFollowUp(
  id: string,
  patch: Pick<
    DocIssue,
    'status' | 'followUpDate' | 'resolvedDate' | 'lastContactNote' | 'missingDocs' | 'priority'
  >
): Promise<void> {
  const path = `docIssues/${id}`;
  try {
    await updateDoc(doc(db, 'docIssues', id), {
      status: patch.status,
      followUpDate: clipStr(patch.followUpDate, FIELD_LIMITS.invoiceDate),
      resolvedDate: clipStr(patch.resolvedDate, FIELD_LIMITS.invoiceDate),
      lastContactNote: clipStr(patch.lastContactNote, 1000),
      missingDocs: sanitizeMissingDocs(patch.missingDocs),
      priority: patch.priority,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateDocIssueFull(
  id: string,
  patch: Omit<DocIssue, 'id' | 'ownerId' | 'period' | 'companyId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `docIssues/${id}`;
  try {
    await updateDoc(doc(db, 'docIssues', id), {
      issueType: patch.issueType,
      invoiceNo: clipStr(patch.invoiceNo, FIELD_LIMITS.invoiceNo),
      poGrnRef: clipStr(patch.poGrnRef, FIELD_LIMITS.poGrnRef),
      vendorName: clipStr(patch.vendorName || 'ไม่ระบุผู้ขาย / ผู้ส่ง', FIELD_LIMITS.vendorName),
      docSender: clipStr(patch.docSender, 120),
      missingDocs: sanitizeMissingDocs(patch.missingDocs),
      amount: roundMoney(patch.amount),
      priority: patch.priority,
      status: patch.status,
      reportedDate: clipStr(patch.reportedDate, FIELD_LIMITS.invoiceDate),
      followUpDate: clipStr(patch.followUpDate, FIELD_LIMITS.invoiceDate),
      resolvedDate: clipStr(patch.resolvedDate, FIELD_LIMITS.invoiceDate),
      lastContactNote: clipStr(patch.lastContactNote, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDocIssue(id: string): Promise<void> {
  const path = `docIssues/${id}`;
  try {
    await deleteDoc(doc(db, 'docIssues', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}


