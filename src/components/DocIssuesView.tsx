import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DocIssue,
  DocIssuePriority,
  DocIssueStatus,
  DocIssueType,
  TaxInvoice,
} from '../types/tax';
import {
  DOC_ISSUE_PRIORITY_META,
  DOC_ISSUE_STATUS_META,
  DOC_ISSUE_TYPE_LIST,
  DOC_ISSUE_TYPE_META,
  MISSING_DOC_OPTIONS,
  roundMoney,
} from '../types/tax';
import {
  formatMoney,
  formatPeriodLabel,
  getCurrentThaiDateStr,
  getSortableDateKey,
} from '../lib/audit';
import { exportDocIssuesExcel } from '../lib/excel';

interface DocIssuesViewProps {
  ownerId: string;
  companyId: string;
  companyName: string;
  period: string;
  issues: DocIssue[];
  invoices: TaxInvoice[];
  loading: boolean;
  onCreate: (data: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onBulkCreate: (items: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>[]) => Promise<void>;
  onUpdateFollowUp: (
    id: string,
    patch: Pick<
      DocIssue,
      'status' | 'followUpDate' | 'resolvedDate' | 'lastContactNote' | 'missingDocs' | 'priority'
    >
  ) => Promise<void>;
  onUpdateFull: (
    id: string,
    patch: Omit<DocIssue, 'id' | 'ownerId' | 'period' | 'companyId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type StatusFilter = 'all' | 'active' | DocIssueStatus;

function detectIssueCandidates(
  ownerId: string,
  companyId: string,
  period: string,
  invoices: TaxInvoice[],
  existingIssues: DocIssue[]
): Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>[] {
  const trackedInvoiceKeys = new Set(
    existingIssues
      .filter((it) => it.status !== 'cancelled' && it.invoiceNo.trim())
      .map((it) => `${it.invoiceNo.trim().toLowerCase()}__${it.issueType}`)
  );
  const today = getCurrentThaiDateStr();
  const candidates: Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>[] = [];

  for (const inv of invoices) {
    if (inv.verifyStatus === 'handed_over') continue;

    let type: DocIssueType | null = null;
    const missingDocs: string[] = [];
    let note = '';
    let priority: DocIssuePriority = 'medium';

    const flagsText = inv.auditFlags.join(' ');
    if (flagsText.includes('เลขที่ใบกำกับภาษีซ้ำ')) {
      type = 'duplicate_invoice';
      note = 'ระบบตรวจพบเลขที่ใบกำกับภาษีซ้ำ';
      priority = 'high';
    } else if (flagsText.includes('VAT คลาดเคลื่อน') || flagsText.includes('ยอดรวมไม่ตรง')) {
      type = 'vat_or_amount_mismatch';
      note = inv.auditFlags.filter((f) => f.includes('VAT') || f.includes('ยอดรวม')).join(' · ');
      priority = 'high';
    } else if (flagsText.includes('เลขผู้เสียภาษีไม่ครบ 13 หลัก')) {
      type = 'wrong_tax_invoice_info';
      note = 'เลขประจำตัวผู้เสียภาษีไม่ครบ 13 หลัก';
      priority = 'medium';
    } else if (!inv.hasPhysicalDoc && inv.hasGrnDoc) {
      type = 'grn_no_original';
      missingDocs.push('Inv ตัวจริง');
      note = 'ทำรับเอกสารแล้ว แต่ยังไม่ได้รับใบกำกับภาษีตัวจริง';
      priority = 'high';
    } else if (inv.hasPhysicalDoc && !inv.hasGrnDoc) {
      type = 'no_grn_has_docs';
      missingDocs.push('ใบรับสินค้า (GRN)');
      note = 'มีเอกสารตัวจริงแล้ว แต่ยังไม่พบการทำรับสินค้า (GRN) ในระบบ';
      priority = 'high';
    } else if (!inv.hasPhysicalDoc && !inv.hasGrnDoc && (inv.verifyStatus === 'issue' || inv.auditFlags.length > 0)) {
      type = 'grn_incomplete_docs';
      missingDocs.push('Inv ตัวจริง', 'ใบรับสินค้า (GRN)');
      note = inv.auditFlags.join(' · ') || 'เอกสารไม่ครบถ้วน ต้องติดตามผู้ส่ง';
      priority = 'medium';
    } else if (flagsText.includes('ไม่พบเลขที่ GRN/PO')) {
      type = 'grn_incomplete_docs';
      missingDocs.push('ใบสั่งซื้อ (PO)', 'ใบรับสินค้า (GRN)');
      note = 'ไม่พบเลขที่ PO/GRN อ้างอิง';
      priority = 'medium';
    } else if (inv.verifyStatus === 'issue') {
      type = 'grn_wrong_data';
      note = inv.remarks || 'พบรายการต้องแก้ไขจากการตรวจสอบภาษีซื้อ';
      priority = 'high';
    }

    if (!type) continue;
    const dedupKey = `${inv.invoiceNo.trim().toLowerCase()}__${type}`;
    if (inv.invoiceNo.trim() && trackedInvoiceKeys.has(dedupKey)) continue;
    if (inv.invoiceNo.trim()) trackedInvoiceKeys.add(dedupKey);

    candidates.push({
      ownerId,
      companyId,
      period,
      issueType: type,
      invoiceNo: inv.invoiceNo,
      poGrnRef: inv.poGrnRef,
      vendorName: inv.vendorName,
      docSender: '',
      missingDocs,
      amount: roundMoney(inv.totalAmount),
      priority,
      status: 'open',
      reportedDate: today,
      followUpDate: today,
      resolvedDate: '',
      lastContactNote: note,
    });
  }

  return candidates;
}

export const DocIssuesView: React.FC<DocIssuesViewProps> = ({
  ownerId,
  companyId,
  companyName,
  period,
  issues,
  invoices,
  loading,
  onCreate,
  onBulkCreate,
  onUpdateFollowUp,
  onUpdateFull,
  onDelete,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [typeFilter, setTypeFilter] = useState<DocIssueType | 'all'>('all');
  const [senderFilter, setSenderFilter] = useState<string>('all');
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [copiedMsg, setCopiedMsg] = useState(false);

  // Add / Edit modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingIssue, setEditingIssue] = useState<DocIssue | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [formState, setFormState] = useState({
    issueType: 'grn_no_original' as DocIssueType,
    invoiceNo: '',
    poGrnRef: '',
    vendorName: '',
    docSender: '',
    missingDocs: [] as string[],
    amount: '',
    priority: 'high' as DocIssuePriority,
    status: 'open' as DocIssueStatus,
    reportedDate: getCurrentThaiDateStr(),
    followUpDate: getCurrentThaiDateStr(),
    resolvedDate: '',
    lastContactNote: '',
  });

  // Quick follow-up log modal
  const [followUpTarget, setFollowUpTarget] = useState<DocIssue | null>(null);
  const [followUpForm, setFollowUpForm] = useState({
    status: 'following_up' as DocIssueStatus,
    priority: 'medium' as DocIssuePriority,
    followUpDate: getCurrentThaiDateStr(),
    missingDocs: [] as string[],
    newNote: '',
  });
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  // Auto-detect preview modal
  const [showDetectModal, setShowDetectModal] = useState(false);
  const [detectedRows, setDetectedRows] = useState<
    Omit<DocIssue, 'id' | 'createdAt' | 'updatedAt'>[]
  >([]);
  const [selectedDetectIdx, setSelectedDetectIdx] = useState<Set<number>>(new Set());
  const [importingDetected, setImportingDetected] = useState(false);

  const todayKey = useMemo(() => getSortableDateKey(getCurrentThaiDateStr()), []);

  const stats = useMemo(() => {
    const valid = issues.filter((r) => r.status !== 'cancelled');
    const active = valid.filter((r) => r.status !== 'resolved');
    const openCount = active.filter((r) => r.status === 'open').length;
    const followingCount = active.filter((r) => r.status === 'following_up').length;
    const waitingCount = active.filter((r) => r.status === 'waiting_sender').length;
    const resolvedCount = valid.filter((r) => r.status === 'resolved').length;
    const overdueCount = active.filter(
      (r) => r.followUpDate && getSortableDateKey(r.followUpDate) < todayKey
    ).length;
    const activeAmount = roundMoney(active.reduce((s, r) => s + r.amount, 0));
    const resolvedRate = valid.length > 0 ? Math.round((resolvedCount / valid.length) * 100) : 0;

    return {
      totalValid: valid.length,
      activeCount: active.length,
      openCount,
      followingCount,
      waitingCount,
      resolvedCount,
      overdueCount,
      activeAmount,
      resolvedRate,
    };
  }, [issues, todayKey]);

  const countsByType = useMemo(() => {
    const map = new Map<DocIssueType, number>();
    for (const r of issues) {
      if (r.status === 'cancelled' || r.status === 'resolved') continue;
      map.set(r.issueType, (map.get(r.issueType) || 0) + 1);
    }
    return map;
  }, [issues]);

  const senders = useMemo(() => {
    const set = new Set<string>();
    for (const r of issues) {
      if (r.docSender.trim()) set.add(r.docSender.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [issues]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((r) => {
      if (statusFilter === 'active') {
        if (r.status === 'resolved' || r.status === 'cancelled') return false;
      } else if (statusFilter !== 'all' && r.status !== statusFilter) {
        return false;
      }
      if (typeFilter !== 'all' && r.issueType !== typeFilter) return false;
      if (senderFilter !== 'all' && (r.docSender.trim() || '') !== senderFilter) return false;
      if (!q) return true;
      return (
        r.vendorName.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q) ||
        r.poGrnRef.toLowerCase().includes(q) ||
        r.docSender.toLowerCase().includes(q) ||
        r.lastContactNote.toLowerCase().includes(q) ||
        (DOC_ISSUE_TYPE_META[r.issueType]?.label || '').toLowerCase().includes(q)
      );
    });
  }, [issues, search, statusFilter, typeFilter, senderFilter]);

  const openAddModal = (presetType?: DocIssueType) => {
    setEditingIssue(null);
    const today = getCurrentThaiDateStr();
    setFormState({
      issueType: presetType || (typeFilter !== 'all' ? typeFilter : 'grn_no_original'),
      invoiceNo: '',
      poGrnRef: '',
      vendorName: '',
      docSender: '',
      missingDocs: presetType === 'grn_no_original' ? ['Inv ตัวจริง'] : [],
      amount: '',
      priority: 'high',
      status: 'open',
      reportedDate: today,
      followUpDate: today,
      resolvedDate: '',
      lastContactNote: '',
    });
    setShowFormModal(true);
  };

  const openEditModal = (it: DocIssue) => {
    setEditingIssue(it);
    setFormState({
      issueType: it.issueType,
      invoiceNo: it.invoiceNo,
      poGrnRef: it.poGrnRef,
      vendorName: it.vendorName,
      docSender: it.docSender,
      missingDocs: [...it.missingDocs],
      amount: it.amount ? String(it.amount) : '',
      priority: it.priority,
      status: it.status,
      reportedDate: it.reportedDate,
      followUpDate: it.followUpDate,
      resolvedDate: it.resolvedDate,
      lastContactNote: it.lastContactNote,
    });
    setShowFormModal(true);
  };

  const openFollowUpModal = (it: DocIssue) => {
    setFollowUpTarget(it);
    setFollowUpForm({
      status: it.status === 'open' ? 'following_up' : it.status,
      priority: it.priority,
      followUpDate: it.followUpDate || getCurrentThaiDateStr(),
      missingDocs: [...it.missingDocs],
      newNote: '',
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.vendorName.trim()) return;
    setSavingForm(true);
    try {
      const today = getCurrentThaiDateStr();
      const resolvedDate =
        formState.status === 'resolved'
          ? formState.resolvedDate.trim() || today
          : '';
      const payload = {
        issueType: formState.issueType,
        invoiceNo: formState.invoiceNo.trim(),
        poGrnRef: formState.poGrnRef.trim(),
        vendorName: formState.vendorName.trim(),
        docSender: formState.docSender.trim(),
        missingDocs: formState.missingDocs,
        amount: roundMoney(parseFloat(formState.amount) || 0),
        priority: formState.priority,
        status: formState.status,
        reportedDate: formState.reportedDate.trim() || today,
        followUpDate: formState.followUpDate.trim(),
        resolvedDate,
        lastContactNote: formState.lastContactNote.trim(),
      };
      if (editingIssue) {
        await onUpdateFull(editingIssue.id, payload);
      } else {
        await onCreate({
          ownerId,
          companyId,
          period,
          ...payload,
        });
      }
      setShowFormModal(false);
    } finally {
      setSavingForm(false);
    }
  };

  const handleSaveFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpTarget) return;
    setSavingFollowUp(true);
    try {
      const today = getCurrentThaiDateStr();
      const noteText = followUpForm.newNote.trim();
      const combinedNote = noteText
        ? `${today}: ${noteText}${
            followUpTarget.lastContactNote ? ` | ${followUpTarget.lastContactNote}` : ''
          }`.slice(0, 1000)
        : followUpTarget.lastContactNote;
      const resolvedDate =
        followUpForm.status === 'resolved'
          ? followUpTarget.resolvedDate || today
          : '';
      await onUpdateFollowUp(followUpTarget.id, {
        status: followUpForm.status,
        priority: followUpForm.priority,
        followUpDate: followUpForm.followUpDate.trim(),
        resolvedDate,
        missingDocs: followUpForm.missingDocs,
        lastContactNote: combinedNote,
      });
      setFollowUpTarget(null);
    } finally {
      setSavingFollowUp(false);
    }
  };

  const handleOpenDetect = () => {
    const found = detectIssueCandidates(ownerId, companyId, period, invoices, issues);
    setDetectedRows(found);
    setSelectedDetectIdx(new Set(found.map((_, i) => i)));
    setShowDetectModal(true);
  };

  const handleConfirmDetect = async () => {
    const chosen = detectedRows.filter((_, i) => selectedDetectIdx.has(i));
    if (chosen.length === 0) return;
    setImportingDetected(true);
    try {
      await onBulkCreate(chosen);
      setShowDetectModal(false);
      setDetectedRows([]);
    } finally {
      setImportingDetected(false);
    }
  };

  const handleCopyFollowUpText = async () => {
    const active = filtered.filter((r) => r.status !== 'resolved' && r.status !== 'cancelled');
    if (active.length === 0) return;

    const grouped = new Map<string, DocIssue[]>();
    for (const r of active) {
      const key = r.docSender.trim() || 'ยังไม่ระบุผู้ส่งเอกสาร';
      const arr = grouped.get(key) || [];
      arr.push(r);
      grouped.set(key, arr);
    }

    const lines: string[] = [
      `สรุปรายการติดตามเอกสาร (${companyName}) งวด ${formatPeriodLabel(period, true)}`,
      '',
    ];
    for (const [sender, items] of grouped.entries()) {
      lines.push(`▸ ผู้ส่งเอกสาร: ${sender} (${items.length} รายการ)`);
      items.forEach((it, idx) => {
        const missing = it.missingDocs.length > 0 ? ` [ขาด: ${it.missingDocs.join(', ')}]` : '';
        const ref = [it.invoiceNo && `Inv: ${it.invoiceNo}`, it.poGrnRef && `PO/GRN: ${it.poGrnRef}`]
          .filter(Boolean)
          .join(' / ');
        lines.push(
          `  ${idx + 1}. ${it.vendorName}${ref ? ` (${ref})` : ''} — ${
            DOC_ISSUE_TYPE_META[it.issueType].shortLabel
          }${missing}`
        );
      });
      lines.push('');
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n').trim());
      setCopiedMsg(true);
      window.setTimeout(() => setCopiedMsg(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const toggleMissingDoc = (docName: string, target: 'form' | 'followup') => {
    if (target === 'form') {
      setFormState((s) => ({
        ...s,
        missingDocs: s.missingDocs.includes(docName)
          ? s.missingDocs.filter((d) => d !== docName)
          : [...s.missingDocs, docName],
      }));
    } else {
      setFollowUpForm((s) => ({
        ...s,
        missingDocs: s.missingDocs.includes(docName)
          ? s.missingDocs.filter((d) => d !== docName)
          : [...s.missingDocs, docName],
      }));
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500 mb-1">
            งวดภาษี {formatPeriodLabel(period)} · ประสานงานติดตามกับผู้ส่งเอกสาร ซัพพลายเออร์ และคลังรับของ
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            ติดตามปัญหาเอกสารและผลการแก้ไข
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenDetect}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            ดึงรายการมีปัญหาอัตโนมัติ
          </button>
          <button
            type="button"
            disabled={filtered.filter((r) => r.status !== 'resolved' && r.status !== 'cancelled').length === 0}
            onClick={handleCopyFollowUpText}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {copiedMsg ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedMsg ? 'คัดลอกแล้ว' : 'คัดลอกข้อความติดตาม'}
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => exportDocIssuesExcel(filtered, period, companyName)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก Excel
          </button>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            แจ้งปัญหาใหม่
          </button>
        </div>
      </div>

      {/* 4-column flat KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">เรื่องค้างติดตามทั้งหมด</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {stats.activeCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            มูลค่าที่เกี่ยวข้อง {formatMoney(stats.activeAmount)} บ.
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">เปิดเรื่อง / รอผู้ส่งแก้ไข</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-red-700">
            {stats.openCount + stats.waitingCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            เปิดเรื่อง {stats.openCount} · รอผู้ส่งแก้ไข {stats.waitingCount}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">กำลังติดตามผล</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-700">
            {stats.followingCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {stats.overdueCount > 0 ? (
              <span className="text-red-700 font-medium">เกินกำหนดติดตาม {stats.overdueCount} รายการ</span>
            ) : (
              'ยังไม่มีรายการเกินกำหนด'
            )}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">แก้ไขปิดเรื่องแล้ว</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
            {stats.resolvedCount} / {stats.totalValid}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            ความคืบหน้า {stats.resolvedRate}%
          </p>
        </div>
      </div>

      {/* Category Breakdown Grid (12 preset Thai purchasing issues) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-slate-700">
            หัวข้อปัญหาที่ติดตาม (คลิกเพื่อกรอง หรือกด + บนรายการเพื่อเพิ่มได้ทันที)
          </h2>
          {typeFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className="text-xs text-[#1e3a5f] hover:underline"
            >
              แสดงทุกหัวข้อ
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
          {DOC_ISSUE_TYPE_LIST.map((cat) => {
            const count = countsByType.get(cat.key) || 0;
            const active = typeFilter === cat.key;
            return (
              <div
                key={cat.key}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                  active
                    ? 'border-[#1e3a5f] bg-[#1e3a5f]/5 text-[#1e3a5f]'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setTypeFilter((cur) => (cur === cat.key ? 'all' : cat.key))}
                  className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                  title={cat.description}
                >
                  <span className="truncate font-medium">{cat.shortLabel}</span>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${
                      count > 0 ? 'text-red-700' : 'text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddModal(cat.key)}
                  title={`เพิ่มรายการ: ${cat.label}`}
                  className="p-0.5 text-slate-400 hover:text-[#1e3a5f] shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['active', 'ค้างติดตาม'],
                ['open', 'เปิดเรื่อง'],
                ['following_up', 'กำลังติดตาม'],
                ['waiting_sender', 'รอผู้ส่งแก้ไข'],
                ['resolved', 'ปิดเรื่องแล้ว'],
                ['all', 'ทั้งหมด'],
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
          {senders.length > 0 && (
            <select
              value={senderFilter}
              onChange={(e) => setSenderFilter(e.target.value)}
              aria-label="กรองตามผู้ส่งเอกสาร"
              className="px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
            >
              <option value="all">ทุกผู้ส่งเอกสาร</option>
              {senders.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="relative w-full xl:w-72 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาผู้ขาย ผู้ส่ง เลขที่ Inv/PO..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
          />
        </div>
      </div>

      {/* Main Issues Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">กำลังโหลดรายการติดตามปัญหา...</div>
        ) : issues.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center text-center">
            <MessageSquarePlus className="w-10 h-10 text-slate-300 mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              ยังไม่มีรายการติดตามปัญหาเอกสารในงวด {formatPeriodLabel(period)}
            </h3>
            <p className="mt-1 text-sm text-slate-500 max-w-lg">
              กด <strong>ดึงรายการมีปัญหาอัตโนมัติ</strong> เพื่อดึงใบกำกับที่ขาดเอกสารตัวจริง ขาด GRN ยอดไม่ตรง หรือซ้ำ มาติดตามกับผู้ส่งเอกสารได้ทันที หรือกดแจ้งปัญหาใหม่เอง
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleOpenDetect}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a]"
              >
                <Sparkles className="w-4 h-4" />
                ดึงรายการมีปัญหาอัตโนมัติ
              </button>
              <button
                type="button"
                onClick={() => openAddModal()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Plus className="w-4 h-4" />
                แจ้งปัญหาใหม่
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-3 pl-4 pr-2 whitespace-nowrap">กำหนดติดตาม</th>
                  <th className="py-3 px-2 min-w-[200px]">หัวข้อปัญหา / เอกสารที่ขาด</th>
                  <th className="py-3 px-2 min-w-[180px]">ผู้ขาย / อ้างอิง</th>
                  <th className="py-3 px-2 whitespace-nowrap">ผู้ส่งเอกสาร</th>
                  <th className="py-3 px-2 text-right whitespace-nowrap">มูลค่า</th>
                  <th className="py-3 px-2 whitespace-nowrap">ความเร่งด่วน</th>
                  <th className="py-3 px-2 whitespace-nowrap">สถานะ</th>
                  <th className="py-3 px-2 min-w-[200px]">ผลติดตามล่าสุด</th>
                  <th className="py-3 pl-2 pr-4 text-right whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filtered.map((it) => {
                  const typeMeta = DOC_ISSUE_TYPE_META[it.issueType];
                  const prioMeta = DOC_ISSUE_PRIORITY_META[it.priority];
                  const statusMeta = DOC_ISSUE_STATUS_META[it.status];
                  const isOverdue =
                    it.status !== 'resolved' &&
                    it.status !== 'cancelled' &&
                    Boolean(it.followUpDate) &&
                    getSortableDateKey(it.followUpDate) < todayKey;
                  return (
                    <tr
                      key={it.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isOverdue ? 'bg-red-50/25' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 whitespace-nowrap font-mono tabular-nums">
                        <div className={isOverdue ? 'text-red-700 font-semibold' : 'text-slate-800'}>
                          {it.followUpDate || '-'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {it.status === 'resolved' && it.resolvedDate
                            ? `ปิด: ${it.resolvedDate}`
                            : isOverdue
                            ? 'เกินกำหนด'
                            : `แจ้ง: ${it.reportedDate || '-'}`}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 max-w-[260px]">
                        <div className="font-medium text-slate-900">{typeMeta.label}</div>
                        {it.missingDocs.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-amber-800">
                            ขาด: {it.missingDocs.join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 max-w-[220px]">
                        <div className="font-medium text-slate-900 truncate" title={it.vendorName}>
                          {it.vendorName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {[it.invoiceNo, it.poGrnRef].filter(Boolean).join(' · ') || '-'}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap text-slate-700">
                        {it.docSender || <span className="text-slate-400">ยังไม่ระบุ</span>}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {it.amount > 0 ? formatMoney(it.amount) : '-'}
                      </td>
                      <td className={`py-2.5 px-2 whitespace-nowrap font-medium ${prioMeta.textClass}`}>
                        {prioMeta.label}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <select
                          value={it.status}
                          onChange={(e) => {
                            const nextStatus = e.target.value as DocIssueStatus;
                            void onUpdateFollowUp(it.id, {
                              status: nextStatus,
                              priority: it.priority,
                              followUpDate: it.followUpDate,
                              resolvedDate:
                                nextStatus === 'resolved'
                                  ? it.resolvedDate || getCurrentThaiDateStr()
                                  : '',
                              missingDocs: it.missingDocs,
                              lastContactNote: it.lastContactNote,
                            });
                          }}
                          aria-label={`สถานะ ${it.vendorName}`}
                          className={`text-xs font-medium bg-transparent border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[#1e3a5f] ${statusMeta.textClass}`}
                        >
                          <option value="open">เปิดเรื่อง</option>
                          <option value="following_up">กำลังติดตามผล</option>
                          <option value="waiting_sender">รอผู้ส่งแก้ไข</option>
                          <option value="resolved">แก้ไขเสร็จแล้ว</option>
                          <option value="cancelled">ยกเลิก</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-2 max-w-[260px] text-[11px] text-slate-600">
                        <div className="line-clamp-2" title={it.lastContactNote}>
                          {it.lastContactNote || <span className="text-slate-400">ยังไม่มีบันทึก</span>}
                        </div>
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openFollowUpModal(it)}
                            className="p-1.5 text-[#1e3a5f] hover:bg-slate-100 rounded"
                            title="บันทึกผลการติดตาม"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(it)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                            title="แก้ไขรายละเอียด"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingIds.has(it.id)}
                            onClick={async () => {
                              if (deletingIds.has(it.id)) return;
                              setDeletingIds((prev) => new Set(prev).add(it.id));
                              try {
                                await onDelete(it.id);
                              } finally {
                                setDeletingIds((prev) => {
                                  const next = new Set(prev);
                                  next.delete(it.id);
                                  return next;
                                });
                              }
                            }}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded disabled:opacity-30"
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
                    <td colSpan={9} className="py-10 text-center text-sm text-slate-500">
                      ไม่พบรายการที่ตรงกับเงื่อนไขการกรอง
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Issue Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForm}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingIssue ? 'แก้ไขรายการติดตามปัญหาเอกสาร' : 'แจ้งปัญหาเอกสารใหม่'}
              </h2>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">หัวข้อปัญหา *</label>
                <select
                  value={formState.issueType}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, issueType: e.target.value as DocIssueType }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900"
                >
                  {DOC_ISSUE_TYPE_LIST.map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {cat.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  {DOC_ISSUE_TYPE_META[formState.issueType]?.description}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ชื่อผู้ขาย / ซัพพลายเออร์ *</label>
                  <input
                    type="text"
                    required
                    value={formState.vendorName}
                    onChange={(e) => setFormState((s) => ({ ...s, vendorName: e.target.value }))}
                    placeholder="เช่น บริษัท เอบีซี จำกัด"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    ผู้ส่งเอกสารที่ต้องติดตาม
                  </label>
                  <input
                    type="text"
                    value={formState.docSender}
                    onChange={(e) => setFormState((s) => ({ ...s, docSender: e.target.value }))}
                    placeholder="เช่น คลังสินค้า / เซลล์คุณเอ / บัญชีผู้ขาย"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">เลขที่ใบกำกับภาษี (Inv)</label>
                  <input
                    type="text"
                    value={formState.invoiceNo}
                    onChange={(e) => setFormState((s) => ({ ...s, invoiceNo: e.target.value }))}
                    placeholder="เช่น IV2569-0012"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">เลขที่ PO / GRN</label>
                  <input
                    type="text"
                    value={formState.poGrnRef}
                    onChange={(e) => setFormState((s) => ({ ...s, poGrnRef: e.target.value }))}
                    placeholder="เช่น PO690123 / GRN-0045"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1.5">
                  เอกสารที่ยังขาด / ต้องตามเพิ่ม (เลือกได้หลายรายการ)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MISSING_DOC_OPTIONS.map((docName) => (
                    <label
                      key={docName}
                      className="inline-flex items-center gap-2 px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={formState.missingDocs.includes(docName)}
                        onChange={() => toggleMissingDoc(docName, 'form')}
                        className="rounded border-slate-300 text-[#1e3a5f]"
                      />
                      <span className="text-slate-700">{docName}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">มูลค่า (บาท)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={formState.amount}
                    onChange={(e) => setFormState((s) => ({ ...s, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">ความเร่งด่วน</label>
                  <select
                    value={formState.priority}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, priority: e.target.value as DocIssuePriority }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="high">เร่งด่วน</option>
                    <option value="medium">ปกติ</option>
                    <option value="low">ต่ำ</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">กำหนดติดตามผล</label>
                  <input
                    type="text"
                    value={formState.followUpDate}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, followUpDate: e.target.value }))
                    }
                    placeholder="28/12/2569"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">สถานะ</label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, status: e.target.value as DocIssueStatus }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="open">เปิดเรื่อง</option>
                    <option value="following_up">กำลังติดตามผล</option>
                    <option value="waiting_sender">รอผู้ส่งแก้ไข</option>
                    <option value="resolved">แก้ไขเสร็จแล้ว</option>
                    <option value="cancelled">ยกเลิก</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  รายละเอียดปัญหา / บันทึกการติดต่อล่าสุด
                </label>
                <textarea
                  rows={3}
                  value={formState.lastContactNote}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, lastContactNote: e.target.value }))
                  }
                  placeholder="ระบุรายละเอียดที่พบ เช่น โทรตามวันที่ ... แจ้งว่าจะส่งเอกสารตัวจริงภายในวัน..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingForm}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {savingForm ? 'กำลังบันทึก...' : editingIssue ? 'บันทึกการแก้ไข' : 'เพิ่มรายการติดตาม'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Follow-up Progress Modal */}
      {followUpTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveFollowUp}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900">บันทึกผลการติดตาม</h2>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {followUpTarget.vendorName} · {DOC_ISSUE_TYPE_META[followUpTarget.issueType].shortLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFollowUpTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">สถานะล่าสุด</label>
                  <select
                    value={followUpForm.status}
                    onChange={(e) =>
                      setFollowUpForm((s) => ({ ...s, status: e.target.value as DocIssueStatus }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="open">เปิดเรื่อง</option>
                    <option value="following_up">กำลังติดตามผล</option>
                    <option value="waiting_sender">รอผู้ส่งแก้ไข</option>
                    <option value="resolved">แก้ไขเสร็จแล้ว</option>
                    <option value="cancelled">ยกเลิก</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">นัดติดตามครั้งถัดไป</label>
                  <input
                    type="text"
                    value={followUpForm.followUpDate}
                    onChange={(e) =>
                      setFollowUpForm((s) => ({ ...s, followUpDate: e.target.value }))
                    }
                    placeholder="30/12/2569"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  อัปเดตเอกสารที่ยังขาด (ติ๊กออกเมื่อได้รับแล้ว)
                </label>
                <div className="flex flex-wrap gap-2">
                  {MISSING_DOC_OPTIONS.map((docName) => (
                    <label
                      key={docName}
                      className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={followUpForm.missingDocs.includes(docName)}
                        onChange={() => toggleMissingDoc(docName, 'followup')}
                        className="rounded border-slate-300 text-[#1e3a5f]"
                      />
                      <span>{docName}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  บันทึกผลติดตามวันนี้ (ระบบใส่วันที่ให้อัตโนมัติ)
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={followUpForm.newNote}
                  onChange={(e) =>
                    setFollowUpForm((s) => ({ ...s, newNote: e.target.value }))
                  }
                  placeholder="เช่น ทักไลน์ตามคุณบีแล้ว แจ้งว่าจะส่งใบกำกับตัวจริงพร้อม GRN วันศุกร์"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              {followUpTarget.lastContactNote && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 leading-relaxed">
                  <span className="font-medium text-slate-700">ประวัติก่อนหน้า: </span>
                  {followUpTarget.lastContactNote}
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFollowUpTarget(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingFollowUp}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {savingFollowUp ? 'กำลังบันทึก...' : 'บันทึกผลติดตาม'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Auto-detect from Tax Invoices Modal */}
      {showDetectModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  ดึงรายการที่มีปัญหาจากหน้าตรวจสอบภาษีซื้อ
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  พบรายการที่ยังไม่ได้เปิดเรื่องติดตามทั้งหมด {detectedRows.length} รายการ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDetectModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              {detectedRows.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  ไม่พบรายการมีปัญหาใหม่ที่ยังไม่ได้ติดตามในงวดนี้
                </p>
              ) : (
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-2 w-9">
                        <input
                          type="checkbox"
                          checked={selectedDetectIdx.size === detectedRows.length}
                          onChange={(e) =>
                            setSelectedDetectIdx(
                              e.target.checked
                                ? new Set(detectedRows.map((_, i) => i))
                                : new Set()
                            )
                          }
                          className="rounded border-slate-300 text-[#1e3a5f]"
                        />
                      </th>
                      <th className="py-2 px-2">หัวข้อปัญหา</th>
                      <th className="py-2 px-2">ผู้ขาย</th>
                      <th className="py-2 px-2">เลขที่ Inv</th>
                      <th className="py-2 px-2 text-right">มูลค่า</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detectedRows.map((row, idx) => (
                      <tr key={`${row.invoiceNo}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2 px-2">
                          <input
                            type="checkbox"
                            checked={selectedDetectIdx.has(idx)}
                            onChange={() =>
                              setSelectedDetectIdx((prev) => {
                                const next = new Set(prev);
                                if (next.has(idx)) next.delete(idx);
                                else next.add(idx);
                                return next;
                              })
                            }
                            className="rounded border-slate-300 text-[#1e3a5f]"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-slate-900">
                            {DOC_ISSUE_TYPE_META[row.issueType].shortLabel}
                          </div>
                          <div className="text-[11px] text-slate-500">{row.lastContactNote}</div>
                        </td>
                        <td className="py-2 px-2 max-w-[200px] truncate">{row.vendorName}</td>
                        <td className="py-2 px-2 font-mono">{row.invoiceNo}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          {formatMoney(row.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="px-6 py-3 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500 tabular-nums">
                เลือกอยู่ {selectedDetectIdx.size} รายการ
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDetectModal(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  disabled={importingDetected || selectedDetectIdx.size === 0}
                  onClick={handleConfirmDetect}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
                >
                  {importingDetected
                    ? 'กำลังนำเข้า...'
                    : `เพิ่มเข้ารายการติดตาม (${selectedDetectIdx.size})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
