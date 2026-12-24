import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  ClipboardCheck,
  CloudUpload,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, testConnection } from './lib/firebase';
import type {
  BillingTracker,
  Company,
  CompanySettings,
  HandoverBatch,
  HandoverStatus,
  SupplierPayment,
  TaxInvoice,
} from './types/tax';
import { DEFAULT_COMPANY_ID } from './types/tax';
import {
  bulkCreateBillingTrackers,
  bulkCreateInvoices,
  bulkCreateSupplierPayments,
  bulkUpdateInvoices,
  bulkUpdateSupplierPayments,
  createBillingTracker,
  createCompany,
  createHandoverBatchWithInvoices,
  createInvoice,
  createSupplierPayment,
  defaultCompanySettings,
  deleteBillingTracker,
  deleteCompanyProfile,
  deleteHandoverBatch,
  deleteInvoice,
  deleteSupplierPayment,
  fetchCompanySettings,
  getLocalMigrationSummary,
  migrateLocalDataToCloud,
  recordSupplierPaymentPaid,
  resequenceCompanyPeriodInvoices,
  saveCompanySettings,
  subscribeBillingTrackers,
  subscribeCompanies,
  subscribeHandoverBatches,
  subscribeInvoices,
  subscribeSupplierPayments,
  updateBillingActual,
  updateBillingFull,
  updateCompanyProfile,
  updateHandoverStatus,
  updateInvoiceFull,
  updateInvoiceVerification,
  updateSupplierPaymentFull,
  type LocalMigrationSummary,
} from './lib/firestoreService';
import {
  buildSampleBillingTrackers,
  buildSampleInvoices,
  buildSamplePayments,
} from './lib/sampleData';
import {
  MONTH_OPTIONS,
  formatPeriodLabel,
  getAvailableThaiYears,
  loadCustomYears,
  saveCustomYear,
  splitPeriod,
} from './lib/audit';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { TaxVerificationView } from './components/TaxVerificationView';
import { HandoverView } from './components/HandoverView';
import { BillingTrackerView } from './components/BillingTrackerView';
import { PaymentsView } from './components/PaymentsView';
import { SettingsView } from './components/SettingsView';

type TabKey = 'overview' | 'verify' | 'handover' | 'billing' | 'payments' | 'settings';

const NAV_ITEMS: {
  key: TabKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'overview', label: 'ภาพรวม', icon: LayoutDashboard },
  { key: 'verify', label: 'ตรวจสอบภาษีซื้อ', icon: FileSpreadsheet },
  { key: 'handover', label: 'ส่งมอบเอกสารบัญชี', icon: ClipboardCheck },
  { key: 'billing', label: 'ติดตามวางบิล', icon: CalendarClock },
  { key: 'payments', label: 'สรุปการจ่ายเงิน', icon: Wallet },
  { key: 'settings', label: 'ตั้งค่าบริษัท', icon: Settings },
];

function WorkspaceApp({ user }: { user: User }) {
  const uid = user.uid;
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<CompanySettings>(() =>
    defaultCompanySettings(uid)
  );
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    try {
      return window.localStorage.getItem('taxflow_active_company') || DEFAULT_COMPANY_ID;
    } catch {
      return DEFAULT_COMPANY_ID;
    }
  });
  const [showAddCompanyModal, setShowAddCompanyModal] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '',
    taxId: '',
    branchCode: '00000 (สำนักงานใหญ่)',
    vatRate: '7',
  });
  const [savingCompany, setSavingCompany] = useState(false);

  const [activePeriod, setActivePeriod] = useState('2569-12');
  const [customYears, setCustomYears] = useState<number[]>(() => loadCustomYears());
  const [showAddYearModal, setShowAddYearModal] = useState(false);
  const [newYearInput, setNewYearInput] = useState('');
  const [newYearError, setNewYearError] = useState('');

  const [invoices, setInvoices] = useState<TaxInvoice[]>([]);
  const [batches, setBatches] = useState<HandoverBatch[]>([]);
  const [billings, setBillings] = useState<BillingTracker[]>([]);
  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [migrationSummary, setMigrationSummary] = useState<LocalMigrationSummary>(() =>
    getLocalMigrationSummary()
  );
  const [dismissedMigration, setDismissedMigration] = useState(false);
  const [migrating, setMigrating] = useState(false);

  const [preselectedHandoverIds, setPreselectedHandoverIds] = useState<string[]>([]);
  const [handoverKey, setHandoverKey] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? '' : t)), 3200);
  }, []);

  // Load initial settings & subscribe to companies list for live cross-device sync
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const s = await fetchCompanySettings(uid);
        if (!active) return;
        const effectivePeriod =
          s.activePeriod && /^\d{4}-\d{2}$/.test(s.activePeriod)
            ? s.activePeriod
            : '2569-12';
        setSettings({ ...s, activePeriod: effectivePeriod });
        setActivePeriod(effectivePeriod);
      } catch (err) {
        console.error('Failed to load settings:', err);
      }
    })();

    const unsubCompanies = subscribeCompanies(uid, (compList) => {
      setCompanies(compList);
      setActiveCompanyId((cur) =>
        cur === DEFAULT_COMPANY_ID || compList.some((c) => c.id === cur)
          ? cur
          : DEFAULT_COMPANY_ID
      );
    });

    return () => {
      active = false;
      unsubCompanies();
    };
  }, [uid]);

  // Real-time cross-device sync for the active period across all 4 collections
  useEffect(() => {
    setLoadingData(true);
    let pending = 4;
    const markReady = () => {
      pending -= 1;
      if (pending <= 0) setLoadingData(false);
    };

    const unsubInv = subscribeInvoices(uid, activePeriod, (rows) => {
      setInvoices(rows);
      markReady();
    });
    const unsubBatch = subscribeHandoverBatches(uid, activePeriod, (rows) => {
      setBatches(rows);
      markReady();
    });
    const unsubBill = subscribeBillingTrackers(uid, activePeriod, (rows) => {
      setBillings(rows);
      markReady();
    });
    const unsubPay = subscribeSupplierPayments(uid, activePeriod, (rows) => {
      setPayments(rows);
      markReady();
    });

    return () => {
      unsubInv();
      unsubBatch();
      unsubBill();
      unsubPay();
    };
  }, [uid, activePeriod]);

  const handleMigrateLocalToCloud = async () => {
    setMigrating(true);
    try {
      const count = await migrateLocalDataToCloud(uid);
      setMigrationSummary({
        companies: 0,
        invoices: 0,
        batches: 0,
        billings: 0,
        payments: 0,
        total: 0,
      });
      showToast(`อัปโหลดข้อมูลจากเครื่องขึ้นคลาวด์แล้ว ${count} รายการ`);
    } catch (err) {
      console.error('Migration failed:', err);
      showToast('อัปโหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setMigrating(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleSelectCompany = useCallback((id: string) => {
    setActiveCompanyId(id);
    setPreselectedHandoverIds([]);
    setHandoverKey((k) => k + 1);
    try {
      window.localStorage.setItem('taxflow_active_company', id);
    } catch {
      // ignore storage errors
    }
  }, []);

  const activeCompany = useMemo(() => {
    if (activeCompanyId !== DEFAULT_COMPANY_ID) {
      const found = companies.find((c) => c.id === activeCompanyId);
      if (found) {
        return {
          id: found.id,
          name: found.name,
          taxId: found.taxId,
          branchCode: found.branchCode,
          vatRate: found.vatRate,
          purchasingLead: found.purchasingLead,
          accountingLead: found.accountingLead,
        };
      }
    }
    return {
      id: DEFAULT_COMPANY_ID,
      name: settings.companyName,
      taxId: settings.taxId,
      branchCode: settings.branchCode,
      vatRate: settings.vatRate,
      purchasingLead: settings.purchasingLead,
      accountingLead: settings.accountingLead,
    };
  }, [activeCompanyId, companies, settings]);

  const companyInvoices = useMemo(
    () => invoices.filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === activeCompany.id),
    [invoices, activeCompany.id]
  );
  const companyBatches = useMemo(
    () => batches.filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === activeCompany.id),
    [batches, activeCompany.id]
  );
  const companyBillings = useMemo(
    () => billings.filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === activeCompany.id),
    [billings, activeCompany.id]
  );
  const companyPayments = useMemo(
    () => payments.filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === activeCompany.id),
    [payments, activeCompany.id]
  );

  const handleQuickCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCompanyForm.name.trim()) return;
    setSavingCompany(true);
    try {
      const created = await createCompany(uid, {
        name: newCompanyForm.name.trim(),
        taxId: newCompanyForm.taxId.replace(/\D/g, ''),
        branchCode: newCompanyForm.branchCode.trim() || '00000 (สำนักงานใหญ่)',
        vatRate: Number(newCompanyForm.vatRate) || 7,
        purchasingLead: settings.purchasingLead || 'ฝ่ายจัดซื้อ',
        accountingLead: settings.accountingLead || 'ฝ่ายบัญชี',
      });
      handleSelectCompany(created.id);
      setShowAddCompanyModal(false);
      setNewCompanyForm({
        name: '',
        taxId: '',
        branchCode: '00000 (สำนักงานใหญ่)',
        vatRate: '7',
      });
      showToast(`เพิ่มและสลับไปยัง "${created.name}" แล้ว`);
    } finally {
      setSavingCompany(false);
    }
  };

  const handlePeriodChange = async (period: string) => {
    setActivePeriod(period);
  };

  const handleAddCustomYear = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = parseInt(newYearInput.trim(), 10);
    if (!Number.isFinite(raw)) {
      setNewYearError('กรุณากรอกปีเป็นตัวเลข 4 หลัก เช่น 2576 หรือ 2033');
      return;
    }
    const thaiYear = raw < 2400 ? raw + 543 : raw;
    if (thaiYear < 2400 || thaiYear > 2700) {
      setNewYearError('กรุณากรอกปี พ.ศ. ระหว่าง 2400 ถึง 2700');
      return;
    }
    const updatedYears = saveCustomYear(thaiYear);
    setCustomYears(updatedYears);
    const { month } = splitPeriod(activePeriod);
    const nextPeriod = `${thaiYear}-${month}`;
    setShowAddYearModal(false);
    setNewYearInput('');
    setNewYearError('');
    await handlePeriodChange(nextPeriod);
    showToast(`เพิ่มและเปลี่ยนเป็นงวดปี พ.ศ. ${thaiYear} เรียบร้อยแล้ว`);
  };

  const availableYears = getAvailableThaiYears(customYears);
  const { year: activeYear, month: activeMonth } = splitPeriod(activePeriod);

  const handleLoadSample = async () => {
    setSeeding(true);
    try {
      const cid = activeCompany.id;
      const sampleInv = buildSampleInvoices(uid, activePeriod).map((r) => ({
        ...r,
        companyId: cid,
      }));
      const sampleBill = buildSampleBillingTrackers(uid, activePeriod).map((r) => ({
        ...r,
        companyId: cid,
      }));
      const samplePay = buildSamplePayments(uid, activePeriod).map((r) => ({
        ...r,
        companyId: cid,
      }));
      await bulkCreateInvoices(sampleInv);
      await bulkCreateBillingTrackers(sampleBill);
      await bulkCreateSupplierPayments(samplePay);
      showToast(`นำเข้าข้อมูลตัวอย่าง ${formatPeriodLabel(activePeriod, true)} เรียบร้อยแล้ว`);
    } finally {
      setSeeding(false);
    }
  };

  const handleLoadSamplePaymentsOnly = async () => {
    setSeeding(true);
    try {
      const cid = activeCompany.id;
      const samplePay = buildSamplePayments(uid, activePeriod).map((r) => ({
        ...r,
        companyId: cid,
      }));
      await bulkCreateSupplierPayments(samplePay);
      showToast(`นำเข้าตัวอย่างการจ่ายเงิน ${formatPeriodLabel(activePeriod, true)} แล้ว`);
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Persistent Desktop Left Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 bg-white border-r border-slate-200">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            TaxFlow
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active ? 'bg-[#1e3a5f] text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-2.5">
          <div>
            <p className="font-medium text-slate-700">ซิงก์ข้อมูลคลาวด์อัตโนมัติ</p>
            <p className="mt-0.5 truncate text-slate-500" title={user.email || ''}>
              {user.email || user.displayName || 'บัญชี Google'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden bg-slate-900/40 flex">
          <div className="w-64 bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
              <span className="text-lg font-bold tracking-tight text-slate-900">TaxFlow</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-[#1e3a5f] text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-2">
              <p className="truncate font-medium text-slate-700">
                {user.email || 'ซิงก์คลาวด์อัตโนมัติ'}
              </p>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>ออกจากระบบ</span>
              </button>
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print h-16 px-4 lg:px-8 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="เปิดเมนู"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5 min-w-0">
              <Building2 className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
              <select
                value={activeCompany.id}
                onChange={(e) => handleSelectCompany(e.target.value)}
                aria-label="เลือกบริษัท"
                className="max-w-[190px] sm:max-w-[280px] truncate px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20"
              >
                <option value={DEFAULT_COMPANY_ID}>{settings.companyName}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowAddCompanyModal(true)}
                title="เพิ่มบริษัทใหม่"
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden md:inline">เพิ่มบริษัท</span>
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label className="text-xs text-slate-500 hidden sm:inline whitespace-nowrap">
              งวดภาษี:
            </label>
            <select
              value={activeMonth}
              onChange={(e) => handlePeriodChange(`${activeYear}-${e.target.value}`)}
              aria-label="เลือกเดือน"
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.shortLabel}
                </option>
              ))}
            </select>
            <select
              value={activeYear}
              onChange={(e) => handlePeriodChange(`${e.target.value}-${activeMonth}`)}
              aria-label="เลือกปี พ.ศ."
              className="px-2.5 py-1.5 text-xs font-medium font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20"
            >
              {(availableYears.includes(Number(activeYear))
                ? availableYears
                : [Number(activeYear), ...availableYears].sort((a, b) => b - a)
              ).map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setNewYearInput(String(Math.max(...availableYears) + 1));
                setNewYearError('');
                setShowAddYearModal(true);
              }}
              title="เพิ่มปี พ.ศ."
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1e3a5f] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">เพิ่มปี</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          {!dismissedMigration && migrationSummary.total > 0 && (
            <div className="no-print mb-5 p-4 bg-white border border-slate-300 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <CloudUpload className="w-5 h-5 text-[#1e3a5f] shrink-0 mt-0.5" />
                <div className="text-xs text-slate-700 leading-relaxed">
                  <p className="font-semibold text-slate-900">
                    พบข้อมูลที่เคยบันทึกไว้ในเครื่องนี้ ({migrationSummary.total} รายการ)
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    บริษัท {migrationSummary.companies} · ภาษีซื้อ {migrationSummary.invoices} · ใบนำส่ง{' '}
                    {migrationSummary.batches} · วางบิล {migrationSummary.billings} · การจ่าย{' '}
                    {migrationSummary.payments} — อัปโหลดขึ้นคลาวด์เพื่อให้ซิงก์กับทุกเครื่อง
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDismissedMigration(true)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  ไว้ก่อน
                </button>
                <button
                  type="button"
                  disabled={migrating}
                  onClick={handleMigrateLocalToCloud}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap"
                >
                  {migrating ? 'กำลังอัปโหลด...' : 'อัปโหลดขึ้นคลาวด์'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              period={activePeriod}
              invoices={companyInvoices}
              batches={companyBatches}
              billings={companyBillings}
              payments={companyPayments}
              loading={loadingData}
              onNavigate={(tab) => setActiveTab(tab)}
              onLoadSample={handleLoadSample}
              seeding={seeding}
            />
          )}

          {activeTab === 'verify' && (
            <TaxVerificationView
              ownerId={uid}
              companyId={activeCompany.id}
              companyMeta={{
                name: activeCompany.name,
                taxId: activeCompany.taxId,
                branchCode: activeCompany.branchCode,
              }}
              period={activePeriod}
              vatRate={activeCompany.vatRate}
              invoices={companyInvoices}
              loading={loadingData}
              onCreateInvoice={async (data) => {
                await createInvoice({ ...data, companyId: activeCompany.id });
                await resequenceCompanyPeriodInvoices(uid, activePeriod, activeCompany.id);
                showToast('เพิ่มรายการและเรียงลำดับตามวันที่แล้ว');
              }}
              onBulkImport={async (creates, updates, skippedCount) => {
                const [added, updated] = await Promise.all([
                  creates.length > 0
                    ? bulkCreateInvoices(
                        creates.map((it) => ({ ...it, companyId: activeCompany.id }))
                      )
                    : Promise.resolve(0),
                  updates.length > 0 ? bulkUpdateInvoices(updates) : Promise.resolve(0),
                ]);
                await resequenceCompanyPeriodInvoices(uid, activePeriod, activeCompany.id);
                const parts: string[] = [];
                if (added > 0) parts.push(`เพิ่มใหม่ ${added}`);
                if (updated > 0) parts.push(`อัปเดต ${updated}`);
                if (skippedCount > 0) parts.push(`ข้ามซ้ำ ${skippedCount}`);
                showToast(`นำเข้าและเรียงลำดับวันที่แล้ว: ${parts.join(' · ')} รายการ`);
              }}
              onQuickUpdate={async (id, patch) => {
                await updateInvoiceVerification(id, patch);
              }}
              onFullUpdate={async (id, patch) => {
                await updateInvoiceFull(id, patch);
                await resequenceCompanyPeriodInvoices(uid, activePeriod, activeCompany.id);
                showToast('บันทึกการแก้ไขและเรียงลำดับตามวันที่แล้ว');
              }}
              onDelete={async (id) => {
                await deleteInvoice(id);
                await resequenceCompanyPeriodInvoices(uid, activePeriod, activeCompany.id);
                showToast('ลบรายการและเรียงลำดับใหม่แล้ว');
              }}
              onResequence={async () => {
                const updated = await resequenceCompanyPeriodInvoices(
                  uid,
                  activePeriod,
                  activeCompany.id
                );
                showToast(
                  updated > 0
                    ? `จัดลำดับตามวันที่เรียบร้อยแล้ว (${updated} รายการ)`
                    : 'ลำดับเรียงตามวันที่ถูกต้องอยู่แล้ว'
                );
              }}
              onStartHandoverWithSelected={(ids) => {
                setPreselectedHandoverIds(ids);
                setHandoverKey((k) => k + 1);
                setActiveTab('handover');
              }}
              onLoadSample={handleLoadSample}
              seeding={seeding}
            />
          )}

          {activeTab === 'handover' && (
            <HandoverView
              key={handoverKey}
              ownerId={uid}
              settings={{
                ...settings,
                companyName: activeCompany.name,
                taxId: activeCompany.taxId,
                branchCode: activeCompany.branchCode,
                vatRate: activeCompany.vatRate,
                purchasingLead: activeCompany.purchasingLead,
                accountingLead: activeCompany.accountingLead,
                activePeriod,
              }}
              invoices={companyInvoices}
              batches={companyBatches}
              preselectedIds={preselectedHandoverIds}
              onClearPreselected={() => setPreselectedHandoverIds([])}
              onCreateBatch={async (batch, invIds) => {
                await createHandoverBatchWithInvoices(
                  { ...batch, companyId: activeCompany.id },
                  invIds
                );
                showToast('สร้างใบนำส่งเอกสารให้บัญชีเรียบร้อยแล้ว');
              }}
              onUpdateStatus={async (batchId, status: HandoverStatus, notes, linkedIds) => {
                await updateHandoverStatus(batchId, status, notes, linkedIds);
                showToast('อัปเดตสถานะใบนำส่งแล้ว');
              }}
              onDeleteBatch={async (batchId, linkedIds) => {
                await deleteHandoverBatch(batchId, linkedIds);
                showToast('ลบชุดใบนำส่งแล้ว');
              }}
            />
          )}

          {activeTab === 'billing' && (
            <BillingTrackerView
              ownerId={uid}
              period={activePeriod}
              invoices={companyInvoices}
              trackers={companyBillings}
              loading={loadingData}
              onCreate={async (data) => {
                await createBillingTracker({ ...data, companyId: activeCompany.id });
                showToast('เพิ่มรายการคาดการณ์วางบิลแล้ว');
              }}
              onBulkCreate={async (items) => {
                const count = await bulkCreateBillingTrackers(
                  items.map((it) => ({ ...it, companyId: activeCompany.id }))
                );
                showToast(`ดึงยอดคาดการณ์ใหม่ ${count} ผู้ขายเรียบร้อยแล้ว`);
              }}
              onRecordActual={async (id, patch) => {
                await updateBillingActual(id, patch);
                showToast('บันทึกยอดวางบิลจริงเรียบร้อยแล้ว');
              }}
              onUpdateFull={async (id, patch) => {
                await updateBillingFull(id, patch);
                showToast('อัปเดตข้อมูลวางบิลแล้ว');
              }}
              onDelete={async (id) => {
                await deleteBillingTracker(id);
                showToast('ลบรายการวางบิลแล้ว');
              }}
            />
          )}

          {activeTab === 'payments' && (
            <PaymentsView
              ownerId={uid}
              period={activePeriod}
              payments={companyPayments}
              billings={companyBillings}
              invoices={companyInvoices}
              loading={loadingData}
              onCreate={async (data) => {
                await createSupplierPayment({ ...data, companyId: activeCompany.id });
                showToast('เพิ่มรายการจ่ายเงินเรียบร้อยแล้ว');
              }}
              onBulkCreate={async (items) => {
                const count = await bulkCreateSupplierPayments(
                  items.map((it) => ({ ...it, companyId: activeCompany.id }))
                );
                showToast(`ดึงยอดรอจ่ายใหม่ ${count} รายการ`);
              }}
              onBulkImportDelta={async (creates, updates, skippedCount) => {
                const [added, updated] = await Promise.all([
                  creates.length > 0
                    ? bulkCreateSupplierPayments(
                        creates.map((it) => ({ ...it, companyId: activeCompany.id }))
                      )
                    : Promise.resolve(0),
                  updates.length > 0
                    ? bulkUpdateSupplierPayments(updates)
                    : Promise.resolve(0),
                ]);
                const parts: string[] = [];
                if (added > 0) parts.push(`เพิ่มใหม่ ${added}`);
                if (updated > 0) parts.push(`อัปเดต ${updated}`);
                if (skippedCount > 0) parts.push(`ข้ามซ้ำ ${skippedCount}`);
                showToast(`นำเข้าข้อมูลการจ่ายสำเร็จ: ${parts.join(' · ')} รายการ`);
              }}
              onRecordPaid={async (id, patch) => {
                await recordSupplierPaymentPaid(id, patch);
                showToast('บันทึกการจ่ายเงินเรียบร้อยแล้ว');
              }}
              onUpdateFull={async (id, patch) => {
                await updateSupplierPaymentFull(id, patch);
                showToast('อัปเดตรายการจ่ายเงินแล้ว');
              }}
              onDelete={async (id) => {
                await deleteSupplierPayment(id);
                showToast('ลบรายการจ่ายเงินแล้ว');
              }}
              onLoadSample={handleLoadSamplePaymentsOnly}
              seeding={seeding}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              companies={companies}
              activeCompanyId={activeCompany.id}
              availableYears={availableYears}
              onAddYear={(year) => {
                const updated = saveCustomYear(year);
                setCustomYears(updated);
                showToast(`เพิ่มปี พ.ศ. ${year < 2400 ? year + 543 : year} แล้ว`);
              }}
              onSelectCompany={(cid) => {
                handleSelectCompany(cid);
                const label =
                  cid === DEFAULT_COMPANY_ID
                    ? settings.companyName
                    : companies.find((c) => c.id === cid)?.name || 'บริษัท';
                showToast(`สลับไปยัง "${label}" แล้ว`);
              }}
              onCreateCompany={async (data) => {
                const created = await createCompany(uid, data);
                handleSelectCompany(created.id);
                showToast(`เพิ่มและสลับไปยัง "${created.name}" แล้ว`);
              }}
              onUpdateCompany={async (cid, data) => {
                await updateCompanyProfile(cid, data);
                showToast('บันทึกข้อมูลบริษัทเรียบร้อยแล้ว');
              }}
              onDeleteCompany={async (cid) => {
                await deleteCompanyProfile(cid);
                if (activeCompanyId === cid) {
                  handleSelectCompany(DEFAULT_COMPANY_ID);
                }
                showToast('ลบบริษัทเรียบร้อยแล้ว');
              }}
              onSave={async (data) => {
                await saveCompanySettings(uid, data);
                setSettings({ ...data, ownerId: uid });
                if (data.activePeriod !== activePeriod) {
                  setActivePeriod(data.activePeriod);
                }
                showToast('บันทึกการตั้งค่าบริษัทหลักเรียบร้อยแล้ว');
              }}
            />
          )}
        </main>
      </div>

      {/* Add Custom Year Modal */}
      {showAddYearModal && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddCustomYear}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">เพิ่มปีงวดภาษี</h2>
              <button
                type="button"
                onClick={() => setShowAddYearModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <label className="block font-medium text-slate-700">
                ระบุปี พ.ศ. (หรือ ค.ศ. ระบบจะแปลงเป็น พ.ศ. ให้อัตโนมัติ)
              </label>
              <input
                type="number"
                autoFocus
                required
                value={newYearInput}
                onChange={(e) => {
                  setNewYearInput(e.target.value);
                  setNewYearError('');
                }}
                placeholder="เช่น 2576 หรือ 2565"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
              />
              {newYearError && <p className="text-red-700">{newYearError}</p>}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddYearModal(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a]"
              >
                เพิ่มปีและสลับไปใช้งาน
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Add Company Modal */}
      {showAddCompanyModal && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickCreateCompany}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">เพิ่มบริษัทใหม่</h2>
              <button
                type="button"
                onClick={() => setShowAddCompanyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  ชื่อผู้ประกอบการ / บริษัท *
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={newCompanyForm.name}
                  onChange={(e) =>
                    setNewCompanyForm((f) => ({ ...f, name: e.target.value }))
                  }
                  placeholder="เช่น บริษัท เอบีซี แพ็คเกจจิ้ง จำกัด"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    เลขผู้เสียภาษี (13 หลัก)
                  </label>
                  <input
                    type="text"
                    maxLength={13}
                    value={newCompanyForm.taxId}
                    onChange={(e) =>
                      setNewCompanyForm((f) => ({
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
                    VAT (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="20"
                    value={newCompanyForm.vatRate}
                    onChange={(e) =>
                      setNewCompanyForm((f) => ({ ...f, vatRate: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  สาขา / สถานประกอบการ
                </label>
                <input
                  type="text"
                  value={newCompanyForm.branchCode}
                  onChange={(e) =>
                    setNewCompanyForm((f) => ({ ...f, branchCode: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddCompanyModal(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingCompany}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] disabled:opacity-50"
              >
                {savingCompany ? 'กำลังบันทึก...' : 'เพิ่มบริษัทและสลับใช้งาน'}
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuthError(`เข้าสู่ระบบไม่สำเร็จ: ${msg}`);
    } finally {
      setSigningIn(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-500">กำลังเชื่อมต่อระบบคลาวด์...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-xl">
          <p className="text-xs font-medium text-slate-600 mb-3">
            ระบบจัดการเอกสารซื้อ ภาษีซื้อ และการจ่ายเงินสำหรับฝ่ายจัดซื้อและฝ่ายบัญชี (ปี 2569)
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
            ตรวจสอบภาษีซื้อ ส่งมอบเอกสารรายสัปดาห์ ติดตามวางบิล และสรุปการจ่ายซัพพลายเออร์ในที่เดียว
          </h1>
          <p className="mt-4 text-sm text-slate-600 leading-relaxed">
            เข้าสู่ระบบด้วยบัญชี Google เดียวกันในแต่ละเครื่อง เพื่อซิงก์ข้อมูลบริษัท รายงานภาษีซื้อ ใบนำส่งเอกสาร และการจ่ายเงินข้ามเครื่องแบบเรียลไทม์อัตโนมัติ
          </p>

          <div className="mt-7 flex flex-col items-start gap-3">
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="px-6 py-3 text-sm font-semibold text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors disabled:opacity-50"
            >
              {signingIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วย Google เพื่อซิงก์ข้อมูล'}
            </button>
            {authError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 leading-relaxed">
                {authError}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <WorkspaceApp user={user} />
    </ErrorBoundary>
  );
}
