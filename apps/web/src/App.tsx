import { useEffect, useRef, useState } from 'react';
import { FarmerPortal } from './FarmerPortal';
import { parseJsonSafe } from './http';

type ViewId = 'summary' | 'offers' | 'market' | 'policy' | 'voice';
type ThemeMode = 'light' | 'dark';
type OfferFilter =
  | 'ALL'
  | 'PENDING_APPROVAL'
  | 'EXCEPTION_REQUESTED'
  | 'ACCEPTED_CONDITIONAL'
  | 'REJECTED';

interface OfferItem {
  id: string;
  commodityCode?: string;
  commodityName?: string;
  farmerName: string;
  location: string;
  quantityKg: number;
  pricePerKgIdr: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  status: 'PENDING_APPROVAL' | 'EXCEPTION_REQUESTED' | 'ACCEPTED_CONDITIONAL' | 'REJECTED';
  readyDate: string;
  policyVersion: number;
  summary: string;
  exceptionReason?: string;
  decisionNote?: string;
}

interface AuditEvent {
  id: string;
  timestampUtc: string;
  actor: string;
  eventType: string;
  entityId: string;
  policyVersion: number;
  detail: string;
}

interface CommoditySummaryItem {
  code: string;
  name: string;
  requirementId: string;
  targetKg: number;
  approvedKg: number;
  heldKg: number;
  remainingKg: number;
  initialPriceIdr: number;
  selfDeliveryBonusIdr: number;
  qualityCriteria: string;
  marketPriceIdr: number;
  observedDate: string;
  marketLevel: string;
  source: string;
  validationStatus: string;
}

interface DashboardSummary {
  isDemoData: boolean;
  twilioPhoneNumber?: string;
  selectedCommodityCode?: string;
  organization: {
    name: string;
    regionCode: string;
    timezone: string;
  };
  commodities?: CommoditySummaryItem[];
  requirement: {
    id: string;
    commodityCode?: string;
    commodityName: string;
    periodLabel: string;
    targetKg: number;
    approvedKg: number;
    heldKg: number;
    remainingKg: number;
    budgetIdr: number;
    spentIdr: number;
    heldBudgetIdr: number;
    remainingBudgetIdr: number;
    status: string;
  };
  marketReference: {
    source: string;
    sourceUrl: string;
    observedDate: string;
    fetchedAtUtc: string;
    freshnessStatus?: 'FRESH' | 'STALE' | 'UNKNOWN_DATE';
    region: string;
    marketLevel: 'PRODUCER' | 'WHOLESALE' | 'RETAIL';
    priceIdr: number;
    unit: string;
    validationStatus: string;
    isStale: boolean;
    note: string;
  };
  activePolicy: {
    version: number;
    estimatedSellingPriceIdr: number;
    handlingCostIdr: number;
    transportCostIdr: number;
    shrinkagePercent: number;
    targetMarginIdr: number;
    initialPriceIdr: number;
    maxPriceIdr: number;
    concessionStepIdr: number;
    selfDeliveryBonusIdr: number;
    qualityCriteria: string;
    reservationTtlMinutes: number;
    activatedAtUtc: string;
  };
  offers: OfferItem[];
  auditEvents: AuditEvent[];
  importRuns?: Array<{
    id: string;
    source: string;
    startedAtUtc: string;
    finishedAtUtc: string | null;
    status: string;
    rowCount: number;
    errorSummary: string | null;
  }>;
}

const NAV_ITEMS: Array<{ id: ViewId; code: string; label: string; group: string }> = [
  { id: 'summary', code: '01', label: 'Meja Keputusan', group: 'Operasional Harian' },
  { id: 'offers', code: '02', label: 'Penawaran & Audit', group: 'Operasional Harian' },
  { id: 'voice', code: '03', label: 'Simulasi & Telepon', group: 'Operasional Harian' },
  { id: 'market', code: '04', label: 'Harga Acuan Pasar', group: 'Aturan & Referensi' },
  { id: 'policy', code: '05', label: 'Kebijakan Pembelian', group: 'Aturan & Referensi' },
];

const formatIdr = (amount: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);

const formatTransport = (mode: 'SELF_DELIVERY' | 'PICKUP') =>
  mode === 'SELF_DELIVERY' ? 'Antar sendiri' : 'Dijemput pengepul';

const statusMeta = (status: string) => {
  switch (status) {
    case 'PENDING_APPROVAL':
      return { label: 'Menunggu keputusan', className: 'status-tag status-pending' };
    case 'EXCEPTION_REQUESTED':
      return { label: 'Pengecualian harga', className: 'status-tag status-exception' };
    case 'ACCEPTED_CONDITIONAL':
      return { label: 'Disetujui bersyarat', className: 'status-tag status-accepted' };
    case 'REJECTED':
      return { label: 'Ditolak', className: 'status-tag status-rejected' };
    case 'DRAFT':
      return { label: 'Draft (belum konfirmasi)', className: 'status-tag status-rejected' };
    default:
      return { label: status, className: 'status-tag status-rejected' };
  }
};

export function App() {
  const isFarmerRoute = window.location.pathname.startsWith('/petani');
  return isFarmerRoute ? <FarmerPortal /> : <BuyerDashboard />;
}

function BuyerDashboard() {
  const [activeView, setActiveView] = useState<ViewId>('summary');
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = window.localStorage.getItem('halo-panen-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [data, setData] = useState<DashboardSummary | null>(null);
  const [selectedCommodity, setSelectedCommodity] = useState('CABAI_MERAH_KERITING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [offerFilter, setOfferFilter] = useState<OfferFilter>('ALL');

  const [pendingDecision, setPendingDecision] = useState<{
    offer: OfferItem;
    decision: 'ACCEPT_CONDITIONAL' | 'REJECT';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [policyForm, setPolicyForm] = useState({
    estimatedSellingPriceIdr: 48000,
    handlingCostIdr: 1500,
    transportCostIdr: 2000,
    shrinkagePercent: 5,
    targetMarginIdr: 2000,
    initialPriceIdr: 36000,
    maxPriceIdr: 40000,
    concessionStepIdr: 1000,
    selfDeliveryBonusIdr: 1500,
    qualityCriteria: '',
    reservationTtlMinutes: 30,
  });

  const [simSessionId, setSimSessionId] = useState<string | null>(null);
  const [simLang, setSimLang] = useState<'id' | 'en'>('id');
  const [simInput, setSimInput] = useState('');
  const [simSending, setSimSending] = useState(false);
  const [simMessages, setSimMessages] = useState<
    Array<{
      role: 'farmer' | 'agent';
      text: string;
      toolTrace?: Array<{ tool: string; summary: string }>;
    }>
  >([]);
  const [outboundPhone, setOutboundPhone] = useState('');
  const [outboundLang, setOutboundLang] = useState<'auto' | 'id' | 'en'>('auto');
  const [callingOutbound, setCallingOutbound] = useState(false);

  const [scrapeUrl, setScrapeUrl] = useState('https://siskaperbapo.jatimprov.go.id/');
  const [scrapeSource, setScrapeSource] = useState('SISKAPERBAPO Pemprov Jawa Timur (Web Scraping)');
  const [scrapeLevel, setScrapeLevel] = useState<'PRODUCER' | 'WHOLESALE' | 'RETAIL'>('RETAIL');
  const [scraping, setScraping] = useState(false);

  const [manualSource, setManualSource] = useState('PIHPS Bank Indonesia');
  const [manualUrl, setManualUrl] = useState('https://www.bi.go.id/hargapangan');
  const [manualDate, setManualDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [manualLevel, setManualLevel] = useState<'PRODUCER' | 'WHOLESALE' | 'RETAIL'>('WHOLESALE');
  const [manualPrice, setManualPrice] = useState(47000);
  const [importingManual, setImportingManual] = useState(false);

  const [reqForm, setReqForm] = useState<{
    targetKg: number;
    budgetIdr: number;
    status: 'ACTIVE' | 'PAUSED' | 'CLOSED';
  }>({
    targetKg: 500,
    budgetIdr: 20_000_000,
    status: 'ACTIVE',
  });
  const [savingReq, setSavingReq] = useState(false);

  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('halo-panen-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pendingDecision) {
          setPendingDecision(null);
          setDecisionNote('');
        } else if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          mobileTriggerRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDecision, mobileMenuOpen]);

  const syncPolicyForm = (summary: DashboardSummary) => {
    setPolicyForm({
      estimatedSellingPriceIdr: summary.activePolicy.estimatedSellingPriceIdr,
      handlingCostIdr: summary.activePolicy.handlingCostIdr,
      transportCostIdr: summary.activePolicy.transportCostIdr,
      shrinkagePercent: summary.activePolicy.shrinkagePercent,
      targetMarginIdr: summary.activePolicy.targetMarginIdr,
      initialPriceIdr: summary.activePolicy.initialPriceIdr,
      maxPriceIdr: summary.activePolicy.maxPriceIdr,
      concessionStepIdr: summary.activePolicy.concessionStepIdr,
      selfDeliveryBonusIdr: summary.activePolicy.selfDeliveryBonusIdr,
      qualityCriteria: summary.activePolicy.qualityCriteria,
      reservationTtlMinutes: summary.activePolicy.reservationTtlMinutes,
    });
    setReqForm({
      targetKg: summary.requirement.targetKg,
      budgetIdr: summary.requirement.budgetIdr,
      status:
        summary.requirement.status === 'PAUSED' || summary.requirement.status === 'CLOSED'
          ? summary.requirement.status
          : 'ACTIVE',
    });
  };

  const loadSummary = async (commodityCode = selectedCommodity) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/dashboard/summary?commodity=${encodeURIComponent(commodityCode)}`
      );
      const json = await parseJsonSafe<DashboardSummary & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(json?.error || `Server mengembalikan status ${response.status}.`);
      }
      setData(json);
      if (json.selectedCommodityCode) {
        setSelectedCommodity(json.selectedCommodityCode);
      }
      syncPolicyForm(json);
    } catch (err) {
      setError(
        err instanceof Error && err.message && !err.message.includes('Failed to fetch')
          ? err.message
          : 'Tidak dapat terhubung ke backend Halo Panen pada port 4010. Jalankan "npm run dev:backend" lalu muat ulang halaman ini.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSummary();
  }, []);

  const handleConfirmDecision = async () => {
    if (!pendingDecision) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/offers/${pendingDecision.offer.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: pendingDecision.decision,
          note: decisionNote.trim() || undefined,
        }),
      });
      const json = await parseJsonSafe<DashboardSummary & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(
          json?.error || `Gagal menyimpan keputusan penawaran (HTTP ${response.status}).`
        );
      }
      setData(json);
      setFeedback({
        kind: 'success',
        text:
          pendingDecision.decision === 'ACCEPT_CONDITIONAL'
            ? `Penawaran ${pendingDecision.offer.id} disetujui bersyarat. Kapasitas kebutuhan diperbarui.`
            : `Penawaran ${pendingDecision.offer.id} ditolak dan kapasitas yang ditahan telah dilepaskan.`,
      });
      setPendingDecision(null);
      setDecisionNote('');
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses keputusan.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePolicySubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...policyForm, commodityCode: selectedCommodity }),
      });
      const json = await parseJsonSafe<DashboardSummary & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(
          json?.error || `Gagal mengaktifkan versi kebijakan baru (HTTP ${response.status}).`
        );
      }
      setData(json);
      syncPolicyForm(json);
      setFeedback({
        kind: 'success',
        text: `Kebijakan pembelian versi ${json.activePolicy.version} telah diaktifkan dan tercatat di riwayat audit.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan kebijakan.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetDemo = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/demo/reset', { method: 'POST' });
      const json = await parseJsonSafe<DashboardSummary & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(json?.error || `Gagal mereset data demo (HTTP ${response.status}).`);
      }
      setData(json);
      syncPolicyForm(json);
      setOfferFilter('ALL');
      setSimSessionId(null);
      setSimMessages([]);
      setFeedback({ kind: 'success', text: 'Dataset demo dikembalikan ke kondisi awal.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mereset data demo.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequirementSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingReq) return;
    setSavingReq(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/requirements/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commodityCode: selectedCommodity,
          targetKg: Number(reqForm.targetKg),
          budgetIdr: Number(reqForm.budgetIdr),
          status: reqForm.status,
        }),
      });
      const json = await parseJsonSafe<DashboardSummary & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(
          json?.error || `Gagal memperbarui kuota dan anggaran pembelian (HTTP ${response.status}).`
        );
      }
      setData(json);
      syncPolicyForm(json);
      setFeedback({
        kind: 'success',
        text: `Kuota ${json.requirement.commodityName} diperbarui menjadi ${json.requirement.targetKg} kg dengan pagu ${formatIdr(json.requirement.budgetIdr)} (status: ${json.requirement.status}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan perubahan kuota.',
      });
    } finally {
      setSavingReq(false);
    }
  };

  const handleSimSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = simInput.trim();
    if (!message || simSending) return;

    setSimSending(true);
    setFeedback(null);
    setSimMessages((prev) => [...prev, { role: 'farmer', text: message }]);
    setSimInput('');

    try {
      const response = await fetch('/api/simulator/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: simSessionId ?? undefined,
          message,
          language: simLang,
        }),
      });
      const json = await parseJsonSafe<{
        sessionId?: string;
        replyText?: string;
        toolTrace?: Array<{ tool: string; summary: string }>;
        summary?: DashboardSummary;
        error?: string;
      }>(response);
      if (!response.ok || !json?.replyText) {
        throw new Error(
          json?.error || `Gagal mendapatkan respons agen suara (HTTP ${response.status}).`
        );
      }
      if (json.sessionId) setSimSessionId(json.sessionId);
      if (json.summary) setData(json.summary);
      setSimMessages((prev) => [
        ...prev,
        { role: 'agent', text: json.replyText!, toolTrace: json.toolTrace },
      ]);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan simulasi percakapan.',
      });
    } finally {
      setSimSending(false);
    }
  };

  const handleOutboundCall = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!outboundPhone.trim() || callingOutbound) return;

    setCallingOutbound(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/calls/outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toNumber: outboundPhone.trim(),
          language: outboundLang,
        }),
      });
      const json = await parseJsonSafe<{
        callSid?: string;
        status?: string;
        from?: string;
        language?: 'id' | 'en';
        error?: string;
      }>(response);
      if (!response.ok || !json) {
        throw new Error(
          json?.error || `Gagal memulai panggilan keluar Twilio (HTTP ${response.status}).`
        );
      }
      setFeedback({
        kind: 'success',
        text: `Panggilan keluar dikirim dari ${json.from} (${json.language === 'en' ? 'English' : 'Bahasa Indonesia'}, SID: ${json.callSid}, status: ${json.status}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memulai panggilan keluar.',
      });
    } finally {
      setCallingOutbound(false);
    }
  };

  const handleMarketScrape = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!scrapeUrl.trim() || scraping) return;
    setScraping(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/market/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: scrapeUrl.trim(),
          sourceName: scrapeSource.trim(),
          marketLevel: scrapeLevel,
        }),
      });
      const json = await parseJsonSafe<{
        ok?: boolean;
        error?: string;
        validated?: { priceIdr: number; validationStatus: string; validationReason?: string };
        summary?: DashboardSummary;
      }>(response);
      if (json?.summary) setData(json.summary);
      if (!response.ok || !json || json.ok === false) {
        throw new Error(
          json?.error ||
            `Scraping gagal; data valid terakhir tetap dipertahankan (HTTP ${response.status}).`
        );
      }
      setFeedback({
        kind: 'success',
        text: `Scraping berhasil: Rp ${json.validated?.priceIdr.toLocaleString('id-ID')}/kg (status validasi: ${json.validated?.validationStatus}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan web scraping.',
      });
    } finally {
      setScraping(false);
    }
  };

  const handleManualImport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (importingManual) return;
    setImportingManual(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/market/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commodityCode: selectedCommodity,
          sourceName: manualSource.trim(),
          sourceUrl: manualUrl.trim(),
          observedDate: manualDate,
          marketLevel: manualLevel,
          priceIdr: Number(manualPrice),
        }),
      });
      const json = await parseJsonSafe<{
        error?: string;
        validated?: { priceIdr: number; validationStatus: string; validationReason?: string };
        summary?: DashboardSummary;
      }>(response);
      if (!response.ok || !json) {
        throw new Error(
          json?.error || `Gagal menyimpan impor harga manual (HTTP ${response.status}).`
        );
      }
      if (json.summary) setData(json.summary);
      setFeedback({
        kind: 'success',
        text: `Observasi manual tersimpan: Rp ${json.validated?.priceIdr.toLocaleString('id-ID')}/kg (status: ${json.validated?.validationStatus}).${json.validated?.validationReason ? ' ' + json.validated.validationReason : ''}`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan impor manual.',
      });
    } finally {
      setImportingManual(false);
    }
  };

  const suggestedShrinkageIdr = Math.ceil(
    (policyForm.estimatedSellingPriceIdr * policyForm.shrinkagePercent) / 100
  );
  const rawSuggestedMaxIdr =
    policyForm.estimatedSellingPriceIdr -
    policyForm.handlingCostIdr -
    policyForm.transportCostIdr -
    suggestedShrinkageIdr -
    policyForm.targetMarginIdr;
  const suggestedMaxIdr = Math.floor(Math.max(0, rawSuggestedMaxIdr) / 500) * 500;

  const actionQueue = data
    ? data.offers.filter(
        (offer) => offer.status === 'PENDING_APPROVAL' || offer.status === 'EXCEPTION_REQUESTED'
      )
    : [];

  const filteredOffers = data
    ? offerFilter === 'ALL'
      ? data.offers
      : data.offers.filter((offer) => offer.status === offerFilter)
    : [];

  const renderNavGroups = (compact: boolean, onSelect?: () => void) => {
    const groups = ['Operasional Harian', 'Aturan & Referensi'];
    return groups.map((group) => (
      <div key={group}>
        {!compact && <p className="rail-group-label">{group}</p>}
        <div className="rail-nav">
          {NAV_ITEMS.filter((item) => item.group === group).map((item) => (
            <button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={activeView === item.id ? 'page' : undefined}
              aria-label={item.label}
              title={compact ? item.label : undefined}
              onClick={() => {
                setActiveView(item.id);
                onSelect?.();
              }}
            >
              <span className="nav-code" aria-hidden="true">
                {item.code}
              </span>
              {!compact && <span>{item.label}</span>}
            </button>
          ))}
        </div>
      </div>
    ));
  };

  const approvedPct = data
    ? Math.min(100, (data.requirement.approvedKg / data.requirement.targetKg) * 100)
    : 0;
  const heldPct = data
    ? Math.min(100 - approvedPct, (data.requirement.heldKg / data.requirement.targetKg) * 100)
    : 0;

  return (
    <>
      <a className="skip-link" href="#main-content">
        Langsung ke konten utama
      </a>

      <div className={`app-shell ${railCollapsed ? 'rail-collapsed' : ''}`}>
        <aside className="rail" aria-label="Navigasi utama">
          <div className="brand-row">
            {!railCollapsed && (
              <div>
                <p className="brand-wordmark">Halo Panen</p>
                <p className="brand-sub">Meja Pembelian</p>
              </div>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-expanded={!railCollapsed}
              aria-label={railCollapsed ? 'Perluas menu samping' : 'Perkecil menu samping'}
              onClick={() => setRailCollapsed((prev) => !prev)}
            >
              {railCollapsed ? '>>' : '<<'}
            </button>
          </div>

          <nav aria-label="Daftar halaman">{renderNavGroups(railCollapsed)}</nav>

          <div className="rail-footer">
            <button
              type="button"
              className="icon-btn"
              aria-label={theme === 'light' ? 'Aktifkan tema gelap' : 'Aktifkan tema terang'}
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            >
              {railCollapsed
                ? theme === 'light'
                  ? 'Gelap'
                  : 'Terang'
                : theme === 'light'
                  ? 'Tema: Terang (Ganti Gelap)'
                  : 'Tema: Gelap (Ganti Terang)'}
            </button>
          </div>
        </aside>

        <div className="main-area">
          <header className="topbar">
            <div className="topbar-left">
              <button
                ref={mobileTriggerRef}
                type="button"
                className="icon-btn mobile-menu-btn"
                aria-expanded={mobileMenuOpen}
                aria-label="Buka menu navigasi"
                onClick={() => setMobileMenuOpen(true)}
              >
                Menu
              </button>
              <div>
                <strong>{data ? data.organization.name : 'Halo Panen'}</strong>
                <div className="topbar-meta">
                  {data
                    ? `Zona waktu: ${data.organization.timezone} | Wilayah: ${data.organization.regionCode}`
                    : 'Menghubungkan ke server pembelian'}
                </div>
              </div>
            </div>

            <div className="topbar-actions">
              {data?.isDemoData && <span className="demo-tag">MODE DEMO: DATA CONTOH</span>}
              <a
                href="/petani"
                className="btn-secondary"
                style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
              >
                Halaman petani
              </a>
              <button
                type="button"
                className="btn-secondary"
                disabled={submitting || loading}
                onClick={handleResetDemo}
              >
                Reset data demo
              </button>
            </div>
          </header>

          <main id="main-content" className="content">
            {feedback && (
              <div
                role="status"
                className={`notice-banner ${
                  feedback.kind === 'error' ? 'notice-error' : 'notice-success'
                }`}
              >
                <span>{feedback.text}</span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setFeedback(null)}
                >
                  Tutup
                </button>
              </div>
            )}

            {loading && (
              <section className="state-box" aria-live="polite">
                <h1 className="page-title">Memuat buku catatan pembelian...</h1>
                <p className="page-subtitle">
                  Mengambil target kapasitas, harga acuan pasar, dan antrean penawaran dari backend.
                </p>
              </section>
            )}

            {!loading && error && (
              <section className="state-box notice-error" role="alert">
                <h1 className="page-title">Koneksi backend gagal</h1>
                <p style={{ margin: 0 }}>{error}</p>
                <button type="button" className="btn-primary" onClick={() => void loadSummary()}>
                  Coba muat ulang
                </button>
              </section>
            )}

            {!loading && !error && data && activeView === 'summary' && (
              <>
                <div>
                  <h1 className="page-title">Meja Keputusan Pembelian</h1>
                  <p className="page-subtitle">
                    Pantau sisa kuota harian, putuskan penawaran masuk dari panggilan petani, dan jaga batas anggaran.
                  </p>
                </div>

                <section className="ledger-band" aria-label="Ringkasan kapasitas dan anggaran">
                  <div className="ledger-head">
                    <div>
                      <h2 className="ledger-commodity">{data.requirement.commodityName}</h2>
                      <p className="ledger-period">
                        Periode penerimaan: {data.requirement.periodLabel} | Status kebutuhan:{' '}
                        <strong>{data.requirement.status}</strong>
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      {data.commodities && data.commodities.length > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <label htmlFor="commodity-switcher" className="figure-label" style={{ margin: 0 }}>
                            Pilih sayuran:
                          </label>
                          <select
                            id="commodity-switcher"
                            value={selectedCommodity}
                            onChange={(e) => {
                              const next = e.target.value;
                              setSelectedCommodity(next);
                              void loadSummary(next);
                            }}
                            style={{
                              minHeight: 44,
                              padding: '8px 12px',
                              borderRadius: 6,
                              border: '1px solid var(--border-strong)',
                              background: 'var(--bg-surface)',
                              color: 'var(--ink-primary)',
                              fontFamily: 'inherit',
                              fontSize: '0.9rem',
                              fontWeight: 600,
                            }}
                          >
                            {data.commodities.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.name} (Sisa {c.remainingKg} kg)
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <span className="status-tag status-accepted">
                        Kebijakan aktif v{data.activePolicy.version}
                      </span>
                    </div>
                  </div>

                  <div
                    className="capacity-bar-track"
                    role="img"
                    aria-label={`Disetujui ${data.requirement.approvedKg} kg, ditahan ${data.requirement.heldKg} kg, sisa ${data.requirement.remainingKg} kg dari target ${data.requirement.targetKg} kg`}
                  >
                    <div className="capacity-seg-approved" style={{ width: `${approvedPct}%` }} />
                    <div className="capacity-seg-held" style={{ width: `${heldPct}%` }} />
                  </div>

                  <div className="ledger-figures">
                    <div>
                      <p className="figure-label">Sisa kapasitas tersedia</p>
                      <p className="figure-value num">{data.requirement.remainingKg} kg</p>
                      <p className="figure-note num">
                        Target {data.requirement.targetKg} kg | Disetujui {data.requirement.approvedKg} kg | Ditahan{' '}
                        {data.requirement.heldKg} kg
                      </p>
                    </div>
                    <div>
                      <p className="figure-label">Sisa anggaran pembelian</p>
                      <p className="figure-value num">{formatIdr(data.requirement.remainingBudgetIdr)}</p>
                      <p className="figure-note num">
                        Total pagu {formatIdr(data.requirement.budgetIdr)}
                      </p>
                    </div>
                    <div>
                      <p className="figure-label">Antrean perlu keputusan</p>
                      <p className="figure-value num">{actionQueue.length} penawaran</p>
                      <p className="figure-note">Termasuk permintaan pengecualian harga</p>
                    </div>
                  </div>
                </section>

                <div className="workspace-split">
                  <section className="panel" aria-label="Antrean penawaran perlu keputusan">
                    <h2 className="panel-title">Antrean Penawaran Masuk</h2>
                    <p className="panel-desc">
                      Penerimaan bersifat bersyarat sampai pemeriksaan mutu dan timbang aktual saat barang tiba.
                    </p>

                    {actionQueue.length === 0 ? (
                      <div className="state-box">
                        <strong>Tidak ada penawaran menunggu keputusan.</strong>
                        <p className="page-subtitle" style={{ margin: 0 }}>
                          Semua penawaran saat ini sudah diputuskan. Buka menu Penawaran & Audit untuk melihat riwayat lengkap atau reset data demo.
                        </p>
                      </div>
                    ) : (
                      <div className="offer-list">
                        {actionQueue.map((offer) => {
                          const meta = statusMeta(offer.status);
                          const totalEstimate = Math.round(offer.quantityKg * offer.pricePerKgIdr);
                          return (
                            <article
                              key={offer.id}
                              className={`offer-item ${
                                offer.status === 'EXCEPTION_REQUESTED' ? 'is-exception' : ''
                              }`}
                            >
                              <div className="offer-top">
                                <div>
                                  <p className="offer-farmer">
                                    {offer.farmerName} ({offer.commodityName ?? 'Sayuran'})
                                  </p>
                                  <p className="offer-meta">
                                    {offer.location} | Siap: {offer.readyDate} |{' '}
                                    {formatTransport(offer.transportMode)}
                                  </p>
                                </div>
                                <span className={meta.className}>{meta.label}</span>
                              </div>

                              <div className="offer-metrics num">
                                <span>
                                  Jumlah: <strong>{offer.quantityKg} kg</strong>
                                </span>
                                <span>
                                  Harga: <strong>{formatIdr(offer.pricePerKgIdr)}/kg</strong>
                                </span>
                                <span>
                                  Perkiraan nilai: <strong>{formatIdr(totalEstimate)}</strong>
                                </span>
                              </div>

                              <p className="offer-summary">{offer.summary}</p>
                              {offer.exceptionReason && (
                                <p className="offer-meta" style={{ color: 'var(--accent-chili-tint-ink)' }}>
                                  Catatan pengecualian: {offer.exceptionReason}
                                </p>
                              )}

                              <div className="offer-actions">
                                <button
                                  type="button"
                                  className="btn-primary"
                                  onClick={() =>
                                    setPendingDecision({ offer, decision: 'ACCEPT_CONDITIONAL' })
                                  }
                                >
                                  Terima bersyarat
                                </button>
                                <button
                                  type="button"
                                  className="btn-danger"
                                  onClick={() => setPendingDecision({ offer, decision: 'REJECT' })}
                                >
                                  Tolak penawaran
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <aside className="panel" aria-label="Konteks kebijakan dan harga acuan">
                    <h2 className="panel-title">Acuan Aktif Saat Ini</h2>
                    <p className="panel-desc">
                      Digunakan mesin aturan backend saat agen suara bernegosiasi di telepon.
                    </p>
                    <dl className="kv-list num">
                      <div className="kv-row">
                        <dt>Harga acuan pasar</dt>
                        <dd>{formatIdr(data.marketReference.priceIdr)}/kg</dd>
                      </div>
                      <div className="kv-row">
                        <dt>Tanggal observasi</dt>
                        <dd>{data.marketReference.observedDate}</dd>
                      </div>
                      <div className="kv-row">
                        <dt>Harga awal agen</dt>
                        <dd>{formatIdr(data.activePolicy.initialPriceIdr)}/kg</dd>
                      </div>
                      <div className="kv-row">
                        <dt>Batas maksimum internal</dt>
                        <dd>{formatIdr(data.activePolicy.maxPriceIdr)}/kg</dd>
                      </div>
                      <div className="kv-row">
                        <dt>Tambahan antar sendiri</dt>
                        <dd>{formatIdr(data.activePolicy.selfDeliveryBonusIdr)}/kg</dd>
                      </div>
                      <div className="kv-row">
                        <dt>Masa tahan reservasi</dt>
                        <dd>{data.activePolicy.reservationTtlMinutes} menit</dd>
                      </div>
                    </dl>
                    <div style={{ marginTop: 16 }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ width: '100%' }}
                        onClick={() => setActiveView('policy')}
                      >
                        Ubah kebijakan pembelian
                      </button>
                    </div>
                  </aside>
                </div>
              </>
            )}

            {!loading && !error && data && activeView === 'voice' && (
              <>
                <div>
                  <h1 className="page-title">Simulasi & Uji Telepon</h1>
                  <p className="page-subtitle">
                    Uji alur negosiasi agen Gemini dan mesin aturan secara lokal atau picu panggilan keluar Twilio ke nomor HP penguji.
                  </p>
                </div>

                <div className="workspace-split">
                  <section className="panel" aria-label="Simulator percakapan teks">
                    <div className="ledger-head" style={{ marginBottom: 12 }}>
                      <div>
                        <h2 className="panel-title">Simulator Percakapan Petani</h2>
                        <p className="panel-desc" style={{ marginBottom: 0 }}>
                          Memakai model Gemini dan mesin aturan yang sama dengan saluran suara Twilio.
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <div role="group" aria-label="Bahasa simulator" style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            className={simLang === 'id' ? 'btn-primary' : 'btn-secondary'}
                            aria-pressed={simLang === 'id'}
                            onClick={() => {
                              if (simLang !== 'id') {
                                setSimLang('id');
                                setSimSessionId(null);
                                setSimMessages([]);
                              }
                            }}
                          >
                            ID
                          </button>
                          <button
                            type="button"
                            className={simLang === 'en' ? 'btn-primary' : 'btn-secondary'}
                            aria-pressed={simLang === 'en'}
                            onClick={() => {
                              if (simLang !== 'en') {
                                setSimLang('en');
                                setSimSessionId(null);
                                setSimMessages([]);
                              }
                            }}
                          >
                            EN
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={simSending || simMessages.length === 0}
                          onClick={() => {
                            setSimSessionId(null);
                            setSimMessages([]);
                          }}
                        >
                          Mulai sesi baru
                        </button>
                      </div>
                    </div>

                    <div className="chat-transcript" aria-live="polite">
                      {simMessages.length === 0 ? (
                        <div className="state-box" style={{ border: 'none', padding: 8 }}>
                          <strong>Belum ada percakapan simulasi.</strong>
                          <p className="page-subtitle" style={{ margin: 0 }}>
                            {simLang === 'en'
                              ? 'Example: "Hello, I am Budi from Malang. I have 120 kg of red curly chili for self-delivery tomorrow."'
                              : 'Contoh uji: "Halo, saya Pak Budi dari Desa Makmur, mau jual cabai merah keriting 2 kuintal, eh 150 kilo, antar sendiri besok."'}
                          </p>
                        </div>
                      ) : (
                        simMessages.map((msg, idx) => (
                          <div
                            key={idx}
                            className={`chat-msg ${msg.role === 'farmer' ? 'is-farmer' : 'is-agent'}`}
                          >
                            <p className="chat-role">
                              {msg.role === 'farmer' ? 'Petani (Simulasi)' : 'Agen Halo Panen'}
                            </p>
                            <div>{msg.text}</div>
                            {msg.toolTrace && msg.toolTrace.length > 0 && (
                              <div className="tool-trace-list num">
                                Tool aktif: {msg.toolTrace.map((t) => t.tool).join(', ')}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    <form className="chat-form" onSubmit={handleSimSubmit}>
                      <label htmlFor="sim-message" className="skip-link">
                        Ketik ucapan petani
                      </label>
                      <input
                        id="sim-message"
                        type="text"
                        placeholder={
                          simLang === 'en'
                            ? 'Type farmer utterance in English...'
                            : 'Ketik ucapan petani dalam bahasa Indonesia...'
                        }
                        value={simInput}
                        disabled={simSending}
                        onChange={(e) => setSimInput(e.target.value)}
                      />
                      <button type="submit" className="btn-primary" disabled={simSending || !simInput.trim()}>
                        {simSending ? 'Memproses...' : 'Kirim ucapan'}
                      </button>
                    </form>
                  </section>

                  <aside className="panel" aria-label="Panggilan keluar Twilio">
                    <h2 className="panel-title">Uji Telepon Nyata (Twilio)</h2>
                    <p className="panel-desc">
                      Panggilan keluar menggunakan nomor Twilio {data.twilioPhoneNumber || '+16067157217'} dan Conversation Relay bilingual (otomatis +62 Bahasa Indonesia, negara lain English).
                    </p>
                    <form onSubmit={handleOutboundCall} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="field">
                        <label htmlFor="outbound-phone">Nomor HP tujuan (format E.164)</label>
                        <input
                          id="outbound-phone"
                          type="tel"
                          placeholder="+62812xxxxxxxx atau +1415xxxxxxxx"
                          required
                          value={outboundPhone}
                          onChange={(e) => setOutboundPhone(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="outbound-lang">Bahasa suara panggilan</label>
                        <select
                          id="outbound-lang"
                          value={outboundLang}
                          onChange={(e) => setOutboundLang(e.target.value as 'auto' | 'id' | 'en')}
                          style={{
                            minHeight: 44,
                            padding: '10px 12px',
                            borderRadius: 6,
                            border: '1px solid var(--border-strong)',
                            background: 'var(--bg-surface)',
                            color: 'var(--ink-primary)',
                            fontFamily: 'inherit',
                            fontSize: '0.9375rem',
                          }}
                        >
                          <option value="auto">Otomatis dari kode negara (+62 = ID, lainnya = EN)</option>
                          <option value="id">Bahasa Indonesia (id-ID)</option>
                          <option value="en">English (en-US)</option>
                        </select>
                      </div>
                      <button type="submit" className="btn-primary" disabled={callingOutbound}>
                        {callingOutbound ? 'Menghubungi...' : 'Panggil nomor ini'}
                      </button>
                    </form>
                    <p className="figure-note" style={{ marginTop: 12 }}>
                      Syarat panggilan nyata: isi PUBLIC_BASE_URL di .env dengan URL HTTPS publik (misalnya dari cloudflared atau ngrok) agar server Twilio dapat menjangkau endpoint /twilio/voice.
                    </p>
                  </aside>
                </div>
              </>
            )}

            {!loading && !error && data && activeView === 'market' && (
              <>
                <div>
                  <h1 className="page-title">Harga Acuan Pasar</h1>
                  <p className="page-subtitle">
                    Data referensi resmi ditampilkan terpisah dari keputusan pembelian. Perubahan data pasar tidak otomatis mengubah kebijakan aktif.
                  </p>
                </div>

                <section className="ledger-band">
                  <div className="ledger-head">
                    <div>
                      <p className="figure-label">Harga observasi terakhir ({data.requirement.commodityName})</p>
                      <p className="figure-value num" style={{ fontSize: '2rem' }}>
                        {formatIdr(data.marketReference.priceIdr)} / {data.marketReference.unit}
                      </p>
                    </div>
                    <span className="status-tag status-pending">
                      Status data: {data.marketReference.validationStatus}
                    </span>
                  </div>

                  <dl className="kv-list">
                    <div className="kv-row">
                      <dt>Sumber data</dt>
                      <dd>{data.marketReference.source}</dd>
                    </div>
                    <div className="kv-row">
                      <dt>Tanggal publikasi sumber (observed_date)</dt>
                      <dd className="num">{data.marketReference.observedDate}</dd>
                    </div>
                    <div className="kv-row">
                      <dt>Waktu pengambilan sistem (fetched_at)</dt>
                      <dd className="num">
                        {new Date(data.marketReference.fetchedAtUtc).toLocaleString('id-ID')}
                      </dd>
                    </div>
                    <div className="kv-row">
                      <dt>Status kebaruan (freshness_status)</dt>
                      <dd>
                        {data.marketReference.freshnessStatus === 'UNKNOWN_DATE'
                          ? 'UNKNOWN_DATE (Tanggal sumber belum terverifikasi)'
                          : data.marketReference.freshnessStatus === 'STALE'
                            ? 'STALE (Melebihi 48 jam)'
                            : 'FRESH (Aktif dalam batas waktu)'}
                      </dd>
                    </div>
                    <div className="kv-row">
                      <dt>Catatan keterbatasan</dt>
                      <dd>{data.marketReference.note}</dd>
                    </div>
                  </dl>
                </section>

                {data.commodities && data.commodities.length > 0 && (
                  <section className="panel" aria-label="Daftar harga acuan semua sayuran">
                    <h2 className="panel-title">Daftar Harga Acuan Seluruh Sayuran</h2>
                    <p className="panel-desc">
                      Diperbarui otomatis dalam satu kali web scraping dari SISKAPERBAPO (tanpa API key).
                    </p>
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Komoditas</th>
                            <th>Harga Acuan / kg</th>
                            <th>Sisa Kuota</th>
                            <th>Tanggal</th>
                            <th>Status Data</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.commodities.map((c) => (
                            <tr key={c.code}>
                              <td>
                                <strong>{c.name}</strong>
                              </td>
                              <td className="num">
                                <strong>{formatIdr(c.marketPriceIdr)}</strong>
                              </td>
                              <td className="num">
                                {c.remainingKg} / {c.targetKg} kg
                              </td>
                              <td className="num">{c.observedDate}</td>
                              <td>
                                <span
                                  className={
                                    c.validationStatus === 'VALID'
                                      ? 'status-tag status-accepted'
                                      : 'status-tag status-pending'
                                  }
                                >
                                  {c.validationStatus}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                <div className="workspace-split">
                  <section className="panel" aria-label="Ambil harga lewat web scraping">
                    <h2 className="panel-title">Web Scraping Harga Komoditas (URL Publik)</h2>
                    <p className="panel-desc">
                      Mengambil JSON atau tabel HTML publik untuk Cabai Merah Keriting, memvalidasi anomali, lalu menyimpan ke PostgreSQL. Kegagalan tidak menimpa data valid terakhir.
                    </p>
                    <form onSubmit={handleMarketScrape} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="field">
                        <label htmlFor="scrape-source">Nama sumber resmi</label>
                        <input
                          id="scrape-source"
                          type="text"
                          required
                          value={scrapeSource}
                          onChange={(e) => setScrapeSource(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="scrape-url">URL publik (JSON atau HTML)</label>
                        <input
                          id="scrape-url"
                          type="url"
                          required
                          value={scrapeUrl}
                          onChange={(e) => setScrapeUrl(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="scrape-level">Tingkat pasar</label>
                        <select
                          id="scrape-level"
                          value={scrapeLevel}
                          onChange={(e) =>
                            setScrapeLevel(e.target.value as 'PRODUCER' | 'WHOLESALE' | 'RETAIL')
                          }
                          style={{
                            minHeight: 44,
                            padding: '10px 12px',
                            borderRadius: 6,
                            border: '1px solid var(--border-strong)',
                            background: 'var(--bg-surface)',
                            color: 'var(--ink-primary)',
                            fontFamily: 'inherit',
                            fontSize: '0.9375rem',
                          }}
                        >
                          <option value="PRODUCER">PRODUCER (Produsen)</option>
                          <option value="WHOLESALE">WHOLESALE (Grosir)</option>
                          <option value="RETAIL">RETAIL (Eceran)</option>
                        </select>
                      </div>
                      <button type="submit" className="btn-primary" disabled={scraping}>
                        {scraping ? 'Mengambil data...' : 'Jalankan web scraping sekarang'}
                      </button>
                    </form>
                  </section>

                  <aside className="panel" aria-label="Impor manual bersumber">
                    <h2 className="panel-title">Impor Manual Bersumber (Fallback)</h2>
                    <p className="panel-desc">
                      Gunakan jika portal pemerintah dibatasi dari luar Indonesia atau sedang gangguan.
                    </p>
                    <form onSubmit={handleManualImport} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="field">
                        <label htmlFor="manual-source">Nama sumber</label>
                        <input
                          id="manual-source"
                          type="text"
                          required
                          value={manualSource}
                          onChange={(e) => setManualSource(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="manual-url">URL rujukan</label>
                        <input
                          id="manual-url"
                          type="url"
                          required
                          value={manualUrl}
                          onChange={(e) => setManualUrl(e.target.value)}
                        />
                      </div>
                      <div className="form-grid">
                        <div className="field">
                          <label htmlFor="manual-date">Tanggal observasi</label>
                          <input
                            id="manual-date"
                            type="date"
                            required
                            value={manualDate}
                            onChange={(e) => setManualDate(e.target.value)}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="manual-price">Harga (Rp/kg)</label>
                          <input
                            id="manual-price"
                            type="number"
                            min={1000}
                            step={500}
                            required
                            value={manualPrice}
                            onChange={(e) => setManualPrice(Number(e.target.value))}
                          />
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="manual-level">Tingkat pasar</label>
                        <select
                          id="manual-level"
                          value={manualLevel}
                          onChange={(e) =>
                            setManualLevel(e.target.value as 'PRODUCER' | 'WHOLESALE' | 'RETAIL')
                          }
                          style={{
                            minHeight: 44,
                            padding: '10px 12px',
                            borderRadius: 6,
                            border: '1px solid var(--border-strong)',
                            background: 'var(--bg-surface)',
                            color: 'var(--ink-primary)',
                            fontFamily: 'inherit',
                            fontSize: '0.9375rem',
                          }}
                        >
                          <option value="PRODUCER">PRODUCER (Produsen)</option>
                          <option value="WHOLESALE">WHOLESALE (Grosir)</option>
                          <option value="RETAIL">RETAIL (Eceran)</option>
                        </select>
                      </div>
                      <button type="submit" className="btn-secondary" disabled={importingManual}>
                        {importingManual ? 'Menyimpan...' : 'Simpan observasi bersumber'}
                      </button>
                    </form>
                  </aside>
                </div>

                <section className="panel" aria-label="Riwayat pekerjaan impor harga">
                  <h2 className="panel-title">Riwayat Pekerjaan Impor</h2>
                  <p className="panel-desc">
                    Mencatat setiap eksekusi web scraping maupun impor manual beserta status validasinya.
                  </p>
                  {!data.importRuns || data.importRuns.length === 0 ? (
                    <div className="state-box">
                      <strong>Belum ada riwayat impor harga.</strong>
                      <p className="page-subtitle" style={{ margin: 0 }}>
                        Jalankan web scraping atau simpan observasi manual di atas untuk mulai mencatat riwayat impor.
                      </p>
                    </div>
                  ) : (
                    <ul className="audit-list">
                      {data.importRuns.map((run) => (
                        <li key={run.id} className="audit-item">
                          <div className="offer-top">
                            <strong>{run.source}</strong>
                            <span
                              className={
                                run.status === 'SUCCESS'
                                  ? 'status-tag status-accepted'
                                  : run.status === 'FAILED'
                                    ? 'status-tag status-exception'
                                    : 'status-tag status-pending'
                              }
                            >
                              {run.status} ({run.rowCount} baris)
                            </span>
                          </div>
                          <div className="offer-meta num">
                            Mulai: {new Date(run.startedAtUtc).toLocaleString('id-ID')}
                          </div>
                          {run.errorSummary && (
                            <p className="offer-meta" style={{ marginTop: 4 }}>
                              Catatan: {run.errorSummary}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}

            {!loading && !error && data && activeView === 'policy' && (
              <>
                <div className="ledger-head">
                  <div>
                    <h1 className="page-title">
                      Kebijakan & Kuota: {data.requirement.commodityName} (v{data.activePolicy.version})
                    </h1>
                    <p className="page-subtitle">
                      Atur target kuota, pagu anggaran, status pembelian, dan batas harga negosiasi agen per komoditas.
                    </p>
                  </div>
                  {data.commodities && data.commodities.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <label htmlFor="policy-commodity-switcher" className="figure-label" style={{ margin: 0 }}>
                        Pilih sayuran:
                      </label>
                      <select
                        id="policy-commodity-switcher"
                        value={selectedCommodity}
                        onChange={(e) => {
                          const next = e.target.value;
                          setSelectedCommodity(next);
                          void loadSummary(next);
                        }}
                        style={{
                          minHeight: 44,
                          padding: '8px 12px',
                          borderRadius: 6,
                          border: '1px solid var(--border-strong)',
                          background: 'var(--bg-surface)',
                          color: 'var(--ink-primary)',
                          fontFamily: 'inherit',
                          fontSize: '0.9rem',
                          fontWeight: 600,
                        }}
                      >
                        {data.commodities.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.name} (Sisa {c.remainingKg} kg)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <form className="panel" onSubmit={handleRequirementSubmit} aria-label="Atur kuota dan anggaran pembelian">
                  <h2 className="panel-title">Kuota & Anggaran Pembelian</h2>
                  <p className="panel-desc num">
                    Saat ini sudah disetujui {data.requirement.approvedKg} kg dan ditahan {data.requirement.heldKg} kg (sisa {data.requirement.remainingKg} kg).
                  </p>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="req-target-kg">Target kuota (kg)</label>
                      <input
                        id="req-target-kg"
                        type="number"
                        min={Math.max(1, data.requirement.approvedKg + data.requirement.heldKg)}
                        step={10}
                        required
                        value={reqForm.targetKg}
                        onChange={(e) =>
                          setReqForm((prev) => ({ ...prev, targetKg: Number(e.target.value) }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="req-budget-idr">Pagu anggaran (Rp)</label>
                      <input
                        id="req-budget-idr"
                        type="number"
                        min={Math.max(100000, data.requirement.spentIdr + data.requirement.heldBudgetIdr)}
                        step={100000}
                        required
                        value={reqForm.budgetIdr}
                        onChange={(e) =>
                          setReqForm((prev) => ({ ...prev, budgetIdr: Number(e.target.value) }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="req-status">Status kebutuhan</label>
                      <select
                        id="req-status"
                        value={reqForm.status}
                        onChange={(e) =>
                          setReqForm((prev) => ({
                            ...prev,
                            status: e.target.value as 'ACTIVE' | 'PAUSED' | 'CLOSED',
                          }))
                        }
                        style={{
                          minHeight: 44,
                          padding: '10px 12px',
                          borderRadius: 6,
                          border: '1px solid var(--border-strong)',
                          background: 'var(--bg-surface)',
                          color: 'var(--ink-primary)',
                          fontFamily: 'inherit',
                          fontSize: '0.9375rem',
                        }}
                      >
                        <option value="ACTIVE">ACTIVE (Menerima penawaran)</option>
                        <option value="PAUSED">PAUSED (Dijeda sementara)</option>
                        <option value="CLOSED">CLOSED (Ditutup)</option>
                      </select>
                    </div>
                  </div>
                  <div className="offer-actions" style={{ marginTop: 16 }}>
                    <button type="submit" className="btn-primary" disabled={savingReq}>
                      {savingReq ? 'Menyimpan kuota...' : 'Simpan kuota & anggaran'}
                    </button>
                  </div>
                </form>

                <form className="ledger-band" onSubmit={handlePolicySubmit}>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="est-sell">Estimasi harga jual (Rp/kg)</label>
                      <input
                        id="est-sell"
                        type="number"
                        min={1000}
                        step={500}
                        required
                        value={policyForm.estimatedSellingPriceIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            estimatedSellingPriceIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="handling-cost">Biaya penanganan (Rp/kg)</label>
                      <input
                        id="handling-cost"
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={policyForm.handlingCostIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            handlingCostIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="transport-cost">Biaya transportasi (Rp/kg)</label>
                      <input
                        id="transport-cost"
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={policyForm.transportCostIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            transportCostIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="shrinkage-pct">Cadangan susut (%)</label>
                      <input
                        id="shrinkage-pct"
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        required
                        value={policyForm.shrinkagePercent}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            shrinkagePercent: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="target-margin">Target margin (Rp/kg)</label>
                      <input
                        id="target-margin"
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={policyForm.targetMarginIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            targetMarginIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="initial-price">Harga awal agen (Rp/kg)</label>
                      <input
                        id="initial-price"
                        type="number"
                        min={1000}
                        step={500}
                        required
                        value={policyForm.initialPriceIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            initialPriceIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="max-price">Batas maksimum internal (Rp/kg)</label>
                      <input
                        id="max-price"
                        type="number"
                        min={1000}
                        step={500}
                        required
                        value={policyForm.maxPriceIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            maxPriceIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="concession-step">Langkah konsesi negosiasi (Rp/kg)</label>
                      <input
                        id="concession-step"
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={policyForm.concessionStepIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            concessionStepIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="self-delivery-bonus">Tambahan antar sendiri (Rp/kg)</label>
                      <input
                        id="self-delivery-bonus"
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={policyForm.selfDeliveryBonusIdr}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            selfDeliveryBonusIdr: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="res-ttl">Masa tahan reservasi (menit)</label>
                      <input
                        id="res-ttl"
                        type="number"
                        min={5}
                        max={120}
                        required
                        value={policyForm.reservationTtlMinutes}
                        onChange={(e) =>
                          setPolicyForm((prev) => ({
                            ...prev,
                            reservationTtlMinutes: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                  </div>

                  <div className="field" style={{ marginTop: 16 }}>
                    <label htmlFor="quality-criteria">Kriteria mutu penerimaan</label>
                    <textarea
                      id="quality-criteria"
                      required
                      value={policyForm.qualityCriteria}
                      onChange={(e) =>
                        setPolicyForm((prev) => ({ ...prev, qualityCriteria: e.target.value }))
                      }
                    />
                  </div>

                  <div className="formula-box num">
                    <strong>Usulan batas harga dari rumus biaya: {formatIdr(suggestedMaxIdr)}/kg</strong>
                    <p className="figure-note" style={{ marginTop: 4 }}>
                      Cadangan susut {policyForm.shrinkagePercent}% = {formatIdr(suggestedShrinkageIdr)}/kg. Pembulatan ke bawah kelipatan Rp 500 untuk menjaga margin pengepul. Batas internal tidak pernah disebutkan agen kepada petani.
                    </p>
                  </div>

                  <div className="offer-actions" style={{ marginTop: 18 }}>
                    <button type="submit" className="btn-primary" disabled={submitting}>
                      {submitting
                        ? 'Menyimpan versi kebijakan...'
                        : `Aktifkan kebijakan versi ${data.activePolicy.version + 1}`}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        setPolicyForm((prev) => ({ ...prev, maxPriceIdr: suggestedMaxIdr }))
                      }
                    >
                      Gunakan usulan rumus sebagai batas maksimum
                    </button>
                  </div>
                </form>
              </>
            )}

            {!loading && !error && data && activeView === 'offers' && (
              <>
                <div>
                  <h1 className="page-title">Penawaran & Riwayat Audit</h1>
                  <p className="page-subtitle">
                    Daftar seluruh penawaran petani beserta catatan perubahan kebijakan dan keputusan operator.
                  </p>
                </div>

                <section className="panel">
                  <div className="filter-row" role="group" aria-label="Filter status penawaran">
                    {(
                      [
                        ['ALL', 'Semua'],
                        ['PENDING_APPROVAL', 'Menunggu'],
                        ['EXCEPTION_REQUESTED', 'Pengecualian'],
                        ['ACCEPTED_CONDITIONAL', 'Disetujui'],
                        ['REJECTED', 'Ditolak'],
                      ] as Array<[OfferFilter, string]>
                    ).map(([code, label]) => (
                      <button
                        key={code}
                        type="button"
                        className="filter-btn"
                        aria-pressed={offerFilter === code}
                        onClick={() => setOfferFilter(code)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {filteredOffers.length === 0 ? (
                    <div className="state-box">
                      <strong>Tidak ada penawaran pada filter ini.</strong>
                      <p className="page-subtitle" style={{ margin: 0 }}>
                        Belum ada penawaran dengan status yang dipilih. Tampilkan semua penawaran untuk melihat daftar lengkap.
                      </p>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setOfferFilter('ALL')}
                      >
                        Tampilkan semua penawaran
                      </button>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Penawaran</th>
                            <th>Jumlah & Harga</th>
                            <th>Pengiriman</th>
                            <th>Status</th>
                            <th>Tindakan</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredOffers.map((offer) => {
                            const meta = statusMeta(offer.status);
                            const actionable =
                              offer.status === 'PENDING_APPROVAL' ||
                              offer.status === 'EXCEPTION_REQUESTED';
                            return (
                              <tr key={offer.id}>
                                <td>
                                  <strong>{offer.farmerName}</strong>
                                  <div className="offer-meta">
                                    {offer.id} | {offer.location} | Siap {offer.readyDate}
                                  </div>
                                  <div className="offer-meta">{offer.summary}</div>
                                </td>
                                <td className="num">
                                  <strong>{offer.quantityKg} kg</strong>
                                  <div>{formatIdr(offer.pricePerKgIdr)}/kg</div>
                                </td>
                                <td>{formatTransport(offer.transportMode)}</td>
                                <td>
                                  <span className={meta.className}>{meta.label}</span>
                                  {offer.decisionNote && (
                                    <div className="offer-meta" style={{ marginTop: 6 }}>
                                      {offer.decisionNote}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  {actionable ? (
                                    <div className="offer-actions" style={{ paddingTop: 0 }}>
                                      <button
                                        type="button"
                                        className="btn-primary"
                                        onClick={() =>
                                          setPendingDecision({
                                            offer,
                                            decision: 'ACCEPT_CONDITIONAL',
                                          })
                                        }
                                      >
                                        Terima
                                      </button>
                                      <button
                                        type="button"
                                        className="btn-danger"
                                        onClick={() =>
                                          setPendingDecision({ offer, decision: 'REJECT' })
                                        }
                                      >
                                        Tolak
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="offer-meta">Sudah diputuskan</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="panel" aria-label="Riwayat audit">
                  <h2 className="panel-title">Riwayat Audit Keputusan</h2>
                  <p className="panel-desc">
                    Setiap aktivasi kebijakan dan keputusan operator mencatat aktor, waktu UTC, dan versi kebijakan.
                  </p>
                  <ul className="audit-list">
                    {data.auditEvents.map((ev) => (
                      <li key={ev.id} className="audit-item">
                        <div className="offer-top">
                          <strong>{ev.eventType}</strong>
                          <span className="offer-meta num">
                            {new Date(ev.timestampUtc).toLocaleString('id-ID')} | v{ev.policyVersion}
                          </span>
                        </div>
                        <p className="offer-summary" style={{ marginTop: 4 }}>
                          {ev.detail}
                        </p>
                        <div className="offer-meta">
                          Aktor: {ev.actor} | Entitas: {ev.entityId}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            )}
          </main>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          className="drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Menu navigasi mobile"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMobileMenuOpen(false);
              mobileTriggerRef.current?.focus();
            }
          }}
        >
          <div className="drawer-panel">
            <div className="brand-row">
              <p className="brand-wordmark">Halo Panen</p>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  mobileTriggerRef.current?.focus();
                }}
              >
                Tutup
              </button>
            </div>
            <nav aria-label="Navigasi mobile">
              {renderNavGroups(false, () => setMobileMenuOpen(false))}
            </nav>
            <div className="rail-footer">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              >
                {theme === 'light' ? 'Ganti ke tema gelap' : 'Ganti ke tema terang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDecision && (
        <div
          className="backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPendingDecision(null);
              setDecisionNote('');
            }
          }}
        >
          <div className="dialog">
            <h2 id="decision-dialog-title" className="panel-title" style={{ margin: 0 }}>
              {pendingDecision.decision === 'ACCEPT_CONDITIONAL'
                ? `Konfirmasi terima bersyarat (${pendingDecision.offer.id})`
                : `Konfirmasi tolak penawaran (${pendingDecision.offer.id})`}
            </h2>
            <p className="panel-desc" style={{ margin: 0 }}>
              {pendingDecision.offer.farmerName}: {pendingDecision.offer.quantityKg} kg pada{' '}
              {formatIdr(pendingDecision.offer.pricePerKgIdr)}/kg.
            </p>
            <div className="field">
              <label htmlFor="decision-note">Catatan operator (opsional)</label>
              <textarea
                id="decision-note"
                placeholder="Contoh: Jadwalkan timbang pukul 07.00 WIT atau alasan penolakan"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
              />
            </div>
            <div className="offer-actions">
              <button
                type="button"
                className={
                  pendingDecision.decision === 'ACCEPT_CONDITIONAL' ? 'btn-primary' : 'btn-danger'
                }
                disabled={submitting}
                onClick={() => void handleConfirmDecision()}
              >
                {submitting ? 'Memproses...' : 'Simpan keputusan'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={submitting}
                onClick={() => {
                  setPendingDecision(null);
                  setDecisionNote('');
                }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
