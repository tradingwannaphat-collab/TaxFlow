import React, { useEffect, useState } from 'react';
import { Building2, Check, FileText, Pencil, Plus, Save, Trash2, Users, X } from 'lucide-react';
import type { Company, CompanySettings } from '../types/tax';
import { DEFAULT_COMPANY_ID } from '../types/tax';
import { MONTH_OPTIONS, splitPeriod } from '../lib/audit';

interface SharingControlProps {
  mode: 'owner' | 'member';
  targetEmail: string;
  active: boolean;
  onToggle?: (nextActive: boolean) => Promise<void>;
}

interface SettingsViewProps {
  settings: CompanySettings;
  companies: Company[];
  activeCompanyId: string;
  availableYears: number[];
  sharing?: SharingControlProps | null;
  onAddYear: (year: number) => void;
  onSelectCompany: (companyId: string) => void;
  onCreateCompany: (
    data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateCompany: (
    companyId: string,
    data: Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDeleteCompany: (companyId: string) => Promise<void>;
  onSave: (data: Omit<CompanySettings, 'ownerId' | 'updatedAt'>) => Promise<void>;
}

const REFERENCE_PDF_URL = '/assets/aistudio/________________.12_6e949c5d.pdf';

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  companies,
  activeCompanyId,
  availableYears,
  sharing,
  onAddYear,
  onSelectCompany,
  onCreateCompany,
  onUpdateCompany,
  onDeleteCompany,
  onSave,
}) => {
  const [togglingShare, setTogglingShare] = useState(false);
  const [form, setForm] = useState({
    companyName: settings.companyName,
    taxId: settings.taxId,
    branchCode: settings.branchCode,
    activePeriod: settings.activePeriod,
    vatRate: String(settings.vatRate),
    purchasingLead: settings.purchasingLead,
    accountingLead: settings.accountingLead,
  });
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Add / Edit extra company modal state
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [savingCompany, setSavingCompany] = useState(false);
  const [companyForm, setCompanyForm] = useState({
    name: '',
    taxId: '',
    branchCode: '00000 (สำนักงานใหญ่)',
    vatRate: '7',
    purchasingLead: 'ฝ่ายจัดซื้อ',
    accountingLead: 'ฝ่ายบัญชี',
  });

  useEffect(() => {
    setForm({
      companyName: settings.companyName,
      taxId: settings.taxId,
      branchCode: settings.branchCode,
      activePeriod: settings.activePeriod,
      vatRate: String(settings.vatRate),
      purchasingLead: settings.purchasingLead,
      accountingLead: settings.accountingLead,
    });
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSave({
        companyName: form.companyName,
        taxId: form.taxId,
        branchCode: form.branchCode,
        activePeriod: form.activePeriod,
        vatRate: Number(form.vatRate) || 7,
        purchasingLead: form.purchasingLead,
        accountingLead: form.accountingLead,
      });
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  const openAddCompanyModal = () => {
    setEditingCompany(null);
    setCompanyForm({
      name: '',
      taxId: '',
      branchCode: '00000 (สำนักงานใหญ่)',
      vatRate: '7',
      purchasingLead: 'ฝ่ายจัดซื้อ',
      accountingLead: 'ฝ่ายบัญชี',
    });
    setShowCompanyModal(true);
  };

  const openEditCompanyModal = (c: Company) => {
    setEditingCompany(c);
    setCompanyForm({
      name: c.name,
      taxId: c.taxId,
      branchCode: c.branchCode,
      vatRate: String(c.vatRate),
      purchasingLead: c.purchasingLead,
      accountingLead: c.accountingLead,
    });
    setShowCompanyModal(true);
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyForm.name.trim()) return;
    setSavingCompany(true);
    try {
      const payload = {
        name: companyForm.name.trim(),
        taxId: companyForm.taxId.replace(/\D/g, ''),
        branchCode: companyForm.branchCode.trim() || '00000 (สำนักงานใหญ่)',
        vatRate: Number(companyForm.vatRate) || 7,
        purchasingLead: companyForm.purchasingLead.trim() || 'ฝ่ายจัดซื้อ',
        accountingLead: companyForm.accountingLead.trim() || 'ฝ่ายบัญชี',
      };
      if (editingCompany) {
        await onUpdateCompany(editingCompany.id, payload);
      } else {
        await onCreateCompany(payload);
      }
      setShowCompanyModal(false);
    } finally {
      setSavingCompany(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="border-b border-slate-200 pb-5">
        <p className="text-xs text-slate-500 mb-1">
          จัดการรายชื่อบริษัทแบบแยกข้อมูลอิสระ และกำหนดค่าเริ่มต้นสำหรับใบนำส่งและรายงานภาษีซื้อ
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          ตั้งค่าข้อมูลบริษัทและงวดภาษี
        </h1>
      </div>

      {/* Multi-Company Management */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                รายชื่อบริษัทในระบบ ({companies.length + 1} บริษัท)
              </h2>
              <p className="text-xs text-slate-500">
                ข้อมูลภาษีซื้อ ใบนำส่ง การวางบิล การจ่ายเงิน และรูปแบบคอลัมน์ Excel จะถูกแยกตามบริษัท
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAddCompanyModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่มบริษัทใหม่
          </button>
        </div>

        <div className="divide-y divide-slate-100 text-sm">
          {/* Default Company Row */}
          <div
            className={`px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              activeCompanyId === DEFAULT_COMPANY_ID ? 'bg-slate-50/80' : ''
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-slate-900 truncate">
                  {settings.companyName}
                </span>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">
                  (บริษัทหลัก)
                </span>
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {settings.taxId || 'ไม่ระบุเลขผู้เสียภาษี'} · {settings.branchCode} · VAT{' '}
                {settings.vatRate}%
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {activeCompanyId === DEFAULT_COMPANY_ID ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
                  <Check className="w-3.5 h-3.5" />
                  ใช้งานอยู่
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectCompany(DEFAULT_COMPANY_ID)}
                  className="px-3 py-1.5 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  สลับใช้งาน
                </button>
              )}
            </div>
          </div>

          {/* Added Companies */}
          {companies.map((c) => {
            const isActive = activeCompanyId === c.id;
            return (
              <div
                key={c.id}
                className={`px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isActive ? 'bg-slate-50/80' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{c.name}</div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                    {c.taxId || 'ไม่ระบุเลขผู้เสียภาษี'} · {c.branchCode} · VAT {c.vatRate}%
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap mr-1">
                      <Check className="w-3.5 h-3.5" />
                      ใช้งานอยู่
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectCompany(c.id)}
                      className="px-3 py-1.5 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      สลับใช้งาน
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditCompanyModal(c)}
                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                    title="แก้ไขข้อมูลบริษัท"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCompany(c.id)}
                    className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50"
                    title="ลบบริษัท"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Default Company Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-5 text-sm"
      >
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold text-slate-900">
            ข้อมูลบริษัทหลักและงวดภาษีเริ่มต้น
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            ใช้เป็นข้อมูลเริ่มต้นสำหรับงวดภาษีและใบนำส่งของบริษัทหลัก
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ชื่อผู้ประกอบการ / บริษัทหลัก
            </label>
            <input
              type="text"
              required
              value={form.companyName}
              onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)
            </label>
            <input
              type="text"
              maxLength={13}
              value={form.taxId}
              onChange={(e) =>
                setForm((f) => ({ ...f, taxId: e.target.value.replace(/\D/g, '') }))
              }
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              สาขา / สถานประกอบการ
            </label>
            <input
              type="text"
              value={form.branchCode}
              onChange={(e) => setForm((f) => ({ ...f, branchCode: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              งวดภาษีเริ่มต้น (เดือน / ปี พ.ศ.)
            </label>
            <div className="flex items-center gap-2">
              <select
                value={splitPeriod(form.activePeriod).month}
                onChange={(e) => {
                  const { year } = splitPeriod(form.activePeriod);
                  setForm((f) => ({ ...f, activePeriod: `${year}-${e.target.value}` }));
                }}
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <select
                value={splitPeriod(form.activePeriod).year}
                onChange={(e) => {
                  const { month } = splitPeriod(form.activePeriod);
                  setForm((f) => ({ ...f, activePeriod: `${e.target.value}-${month}` }));
                }}
                className="w-28 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              >
                {(availableYears.includes(Number(splitPeriod(form.activePeriod).year))
                  ? availableYears
                  : [Number(splitPeriod(form.activePeriod).year), ...availableYears].sort(
                      (a, b) => b - a
                    )
                ).map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const nextY = Math.max(...availableYears) + 1;
                  onAddYear(nextY);
                  const { month } = splitPeriod(form.activePeriod);
                  setForm((f) => ({ ...f, activePeriod: `${nextY}-${month}` }));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-[#1e3a5f] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                title="เพิ่มปีถัดไป"
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มปี
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              อัตราภาษีมูลค่าเพิ่ม (%)
            </label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="20"
              value={form.vatRate}
              onChange={(e) => setForm((f) => ({ ...f, vatRate: e.target.value }))}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ชื่อผู้ส่งมอบเริ่มต้น (ฝ่ายจัดซื้อ)
            </label>
            <input
              type="text"
              value={form.purchasingLead}
              onChange={(e) =>
                setForm((f) => ({ ...f, purchasingLead: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ชื่อผู้รับมอบเริ่มต้น (ฝ่ายบัญชี)
            </label>
            <input
              type="text"
              value={form.accountingLead}
              onChange={(e) =>
                setForm((f) => ({ ...f, accountingLead: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <div className="text-xs text-emerald-700">
            {savedNotice ? 'บันทึกการตั้งค่าเรียบร้อยแล้ว' : ''}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
          </button>
        </div>
      </form>

      {sharing && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <Users className="w-4 h-4 text-[#1e3a5f] shrink-0 mt-1" />
            <div className="text-xs leading-relaxed">
              <h2 className="text-sm font-semibold text-slate-900">การแชร์ข้อมูลข้ามบัญชี</h2>
              {sharing.mode === 'owner' ? (
                <p className="text-slate-600 mt-0.5">
                  {sharing.active
                    ? `กำลังแชร์ข้อมูลทั้งหมด (ดูและแก้ไขร่วมกันได้) ให้กับ ${sharing.targetEmail}`
                    : `หยุดแชร์ข้อมูลให้กับ ${sharing.targetEmail} ชั่วคราว`}
                </p>
              ) : (
                <p className="text-slate-600 mt-0.5">
                  {sharing.active
                    ? `กำลังดูและจัดการข้อมูลที่แชร์มาจาก ${sharing.targetEmail}`
                    : `รอ ${sharing.targetEmail} เข้าสู่ระบบ 1 ครั้งเพื่อเชื่อมข้อมูลที่แชร์`}
                </p>
              )}
            </div>
          </div>
          {sharing.mode === 'owner' && sharing.onToggle && (
            <button
              type="button"
              disabled={togglingShare}
              onClick={async () => {
                setTogglingShare(true);
                try {
                  await sharing.onToggle?.(!sharing.active);
                } finally {
                  setTogglingShare(false);
                }
              }}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                sharing.active
                  ? 'bg-white text-red-700 border-red-200 hover:bg-red-50'
                  : 'bg-[#1e3a5f] text-white border-[#1e3a5f] hover:bg-[#162d4a]'
              }`}
            >
              {togglingShare
                ? 'กำลังอัปเดต...'
                : sharing.active
                ? 'หยุดแชร์ชั่วคราว'
                : 'เปิดแชร์ข้อมูลอีกครั้ง'}
            </button>
          )}
        </div>
      )}

      {/* Embedded reference PDF uploaded by the user */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-500" />
            <h2 className="text-base font-semibold text-slate-900">
              เอกสารอ้างอิง: รายงานภาษีซื้อ เดือนธันวาคม 2568
            </h2>
          </div>
          <a
            href={REFERENCE_PDF_URL}
            download="รายงานภาษีซื้อ_ธค_2568.pdf"
            className="text-xs font-medium text-[#1e3a5f] hover:underline whitespace-nowrap"
          >
            ดาวน์โหลด PDF
          </a>
        </div>
        <div className="border border-slate-200 rounded-lg overflow-hidden h-[420px] bg-slate-100">
          <iframe
            src={REFERENCE_PDF_URL}
            title="รายงานภาษีซื้อ เดือนธันวาคม 2568"
            className="w-full h-full"
          />
        </div>
      </div>

      {/* Add / Edit Company Modal */}
      {showCompanyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCompany}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingCompany ? 'แก้ไขข้อมูลบริษัท' : 'เพิ่มบริษัทใหม่'}
              </h2>
              <button
                type="button"
                onClick={() => setShowCompanyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">
                  ชื่อผู้ประกอบการ / บริษัท *
                </label>
                <input
                  type="text"
                  required
                  value={companyForm.name}
                  onChange={(e) => setCompanyForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="เช่น บริษัท เอบีซี จำกัด"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  เลขผู้เสียภาษี (13 หลัก)
                </label>
                <input
                  type="text"
                  maxLength={13}
                  value={companyForm.taxId}
                  onChange={(e) =>
                    setCompanyForm((f) => ({
                      ...f,
                      taxId: e.target.value.replace(/\D/g, ''),
                    }))
                  }
                  placeholder="01055XXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  สาขา / สถานประกอบการ
                </label>
                <input
                  type="text"
                  value={companyForm.branchCode}
                  onChange={(e) =>
                    setCompanyForm((f) => ({ ...f, branchCode: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  อัตราภาษีมูลค่าเพิ่ม (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="20"
                  value={companyForm.vatRate}
                  onChange={(e) =>
                    setCompanyForm((f) => ({ ...f, vatRate: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  ผู้ส่งมอบ (ฝ่ายจัดซื้อ)
                </label>
                <input
                  type="text"
                  value={companyForm.purchasingLead}
                  onChange={(e) =>
                    setCompanyForm((f) => ({ ...f, purchasingLead: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">
                  ผู้รับมอบ (ฝ่ายบัญชี)
                </label>
                <input
                  type="text"
                  value={companyForm.accountingLead}
                  onChange={(e) =>
                    setCompanyForm((f) => ({ ...f, accountingLead: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCompanyModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingCompany}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {savingCompany ? 'กำลังบันทึก...' : 'บันทึกข้อมูลบริษัท'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
