import { useEffect, useState } from 'react';
import { parseJsonSafe } from './http';

type PortalLang = 'id' | 'en';
type CallbackLangPref = 'auto' | PortalLang;

interface PublicFarmerInfo {
  isDemoData: boolean;
  organizationName: string;
  timezone: string;
  voiceNumber: string;
  commodityName: string;
  periodLabel: string;
  remainingKg: number;
  status: string;
  qualityCriteria: string;
  selfDeliveryBonusIdr: number;
  commodities?: Array<{
    code: string;
    name: string;
    remainingKg: number;
    selfDeliveryBonusIdr: number;
    qualityCriteria: string;
    marketPriceIdr: number;
    observedDate: string;
    source: string;
    validationStatus: string;
  }>;
  marketReference: {
    source: string;
    observedDate: string;
    priceIdr: number;
    unit: string;
    validationStatus: string;
  };
}

const formatIdr = (amount: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);

function previewPhoneLanguage(phone: string): PortalLang {
  const cleaned = phone.replace(/[\s()-]/g, '').trim();
  if (!cleaned) return 'id';
  if (cleaned.startsWith('+62') || cleaned.startsWith('08') || /^62\d{7,}$/.test(cleaned)) {
    return 'id';
  }
  return 'en';
}

const COPY = {
  id: {
    portalSubtitle: 'Saluran Penawaran Panen Petani',
    demoTag: 'MODE DEMO: DATA CONTOH',
    buyerDesk: 'Buka meja pengepul',
    loadingTitle: 'Memuat informasi pembelian...',
    loadingDesc: 'Mengambil kebutuhan komoditas dan saluran komunikasi aktif.',
    errorTitle: 'Gagal memuat halaman',
    errorLoad: 'Gagal memuat informasi kebutuhan pembelian. Silakan muat ulang halaman ini.',
    reload: 'Muat ulang',
    pageTitle: 'Tawarkan Hasil Panen ke Pengepul',
    pageSubtitle: (num: string) =>
      `Pilih cara yang paling nyaman: telepon langsung, minta ditelepon balik, kirim SMS ke ${num}, atau tulis pesan di bawah.`,
    ledgerTitle: 'Daftar Sayuran yang Sedang Dibeli',
    periodPrefix: 'Periode penerimaan:',
    statusPrefix: 'Status:',
    activeCommodities: (n: number) => `${n} komoditas aktif`,
    colCommodity: 'Sayuran',
    colRemaining: 'Sisa Kuota',
    colBonus: 'Bonus Antar Sendiri',
    colReference: 'Referensi Pasar / kg',
    chatTitle: 'Kirim Pesan Penawaran',
    chatDesc: 'Tulis nama, jumlah panen, tanggal siap, dan cara antar atau jemput.',
    newChat: 'Percakapan baru',
    emptyChatTitle: 'Belum ada pesan.',
    emptyChatExample:
      'Contoh: "Halo, saya Pak Ahmad dari Desa Sukamaju, mau jual cabai merah keriting 80 kilo, antar sendiri besok."',
    roleFarmer: 'Anda (Petani)',
    roleAgent: 'Asisten Halo Panen',
    chatPlaceholder: 'Tulis penawaran panen Anda di sini...',
    chatSend: 'Kirim pesan',
    chatSending: 'Mengirim...',
    callTitle: 'Telepon atau SMS Langsung',
    callDesc:
      'Panggilan masuk dan SMS otomatis menyesuaikan bahasa dari kode negara nomor Anda (+62 Bahasa Indonesia, nomor negara lain Bahasa Inggris).',
    callNow: (num: string) => `Telepon ${num}`,
    smsNow: (num: string) => `Kirim SMS ke ${num}`,
    callbackTitle: 'Minta Ditelepon Balik (Hemat Pulsa)',
    callbackDesc:
      'Masukkan nomor HP Anda agar asisten suara Halo Panen yang menelepon Anda.',
    phoneLabel: 'Nomor HP Anda (format +62 / +1 / +81)',
    langLabel: 'Bahasa panggilan suara',
    langAuto: 'Otomatis dari kode negara (+62 = ID, lainnya = EN)',
    langId: 'Bahasa Indonesia',
    langEn: 'English',
    detectedPrefix: 'Bahasa suara yang akan dipakai:',
    callbackBtn: 'Minta ditelepon sekarang',
    callbackCalling: 'Menghubungi...',
    callbackSuccess: (from: string, lang: PortalLang) =>
      `Permintaan telepon dikirim (${lang === 'en' ? 'English' : 'Bahasa Indonesia'}). Nomor ${from} akan segera menghubungi Anda.`,
    callbackError: 'Gagal mengirim permintaan panggilan.',
    chatError: 'Gagal mengirim pesan. Silakan coba lagi.',
  },
  en: {
    portalSubtitle: 'Farmer Harvest Offer Portal',
    demoTag: 'DEMO MODE: SAMPLE DATA',
    buyerDesk: 'Open buyer desk',
    loadingTitle: 'Loading procurement details...',
    loadingDesc: 'Fetching active commodity quotas and voice channels.',
    errorTitle: 'Failed to load page',
    errorLoad: 'Unable to load procurement information. Please reload this page.',
    reload: 'Reload',
    pageTitle: 'Sell Your Harvest with a Phone Call',
    pageSubtitle: (num: string) =>
      `Choose your preferred channel: call directly, request a callback, text ${num}, or chat below.`,
    ledgerTitle: 'Active Vegetable Procurement List',
    periodPrefix: 'Receiving window:',
    statusPrefix: 'Status:',
    activeCommodities: (n: number) => `${n} active commodities`,
    colCommodity: 'Commodity',
    colRemaining: 'Remaining Quota',
    colBonus: 'Self-Delivery Bonus',
    colReference: 'Market Reference / kg',
    chatTitle: 'Send a Harvest Offer',
    chatDesc: 'Share your name, commodity, quantity, ready date, and delivery method.',
    newChat: 'New conversation',
    emptyChatTitle: 'No messages yet.',
    emptyChatExample:
      'Example: "Hello, I am Budi from Malang. I have 100 kg of red curly chili for self-delivery tomorrow."',
    roleFarmer: 'You (Farmer)',
    roleAgent: 'Halo Panen Assistant',
    chatPlaceholder: 'Type your harvest offer here...',
    chatSend: 'Send message',
    chatSending: 'Sending...',
    callTitle: 'Call or Text Directly',
    callDesc:
      'Inbound calls and SMS automatically detect language by country code (+62 Indonesian, other countries English).',
    callNow: (num: string) => `Call ${num}`,
    smsNow: (num: string) => `Send SMS to ${num}`,
    callbackTitle: 'Request an AI Voice Callback',
    callbackDesc:
      'Enter your phone number and the Halo Panen voice assistant will call you right away.',
    phoneLabel: 'Your phone number (E.164, e.g. +1... or +62...)',
    langLabel: 'Voice call language',
    langAuto: 'Auto by country code (+62 = Indonesian, others = English)',
    langId: 'Bahasa Indonesia',
    langEn: 'English',
    detectedPrefix: 'Selected voice language:',
    callbackBtn: 'Request callback now',
    callbackCalling: 'Calling...',
    callbackSuccess: (from: string, lang: PortalLang) =>
      `Callback queued (${lang === 'en' ? 'English' : 'Bahasa Indonesia'}). Our number ${from} will call you shortly.`,
    callbackError: 'Failed to request a callback.',
    chatError: 'Failed to send message. Please try again.',
  },
};

export function FarmerPortal() {
  const [lang, setLang] = useState<PortalLang>('id');
  const [info, setInfo] = useState<PublicFarmerInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [phoneInput, setPhoneInput] = useState('');
  const [callbackLang, setCallbackLang] = useState<CallbackLangPref>('auto');
  const [calling, setCalling] = useState(false);
  const [callFeedback, setCallFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );

  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'farmer' | 'agent'; text: string }>>([]);
  const [chatError, setChatError] = useState<string | null>(null);

  const t = COPY[lang];

  const loadInfo = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/public/info');
      const json = await parseJsonSafe<PublicFarmerInfo & { error?: string }>(response);
      if (!response.ok || !json) {
        throw new Error(json?.error || `HTTP ${response.status}`);
      }
      setInfo(json);
    } catch {
      setError(COPY[lang].errorLoad);
    } finally {
      setLoading(false);
    }
  };

  const refreshInfo = async () => {
    try {
      const response = await fetch('/api/public/info');
      const json = await parseJsonSafe<PublicFarmerInfo>(response);
      if (response.ok && json) {
        setInfo(json);
      }
    } catch {
      // Silent background refresh
    }
  };

  useEffect(() => {
    void loadInfo();
  }, []);

  const switchPortalLang = (nextLang: PortalLang) => {
    if (nextLang === lang) return;
    setLang(nextLang);
    setChatSessionId(null);
    setMessages([]);
    setChatError(null);
  };

  const effectiveCallbackLang: PortalLang =
    callbackLang === 'auto' ? previewPhoneLanguage(phoneInput) : callbackLang;

  const handleRequestCall = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!phoneInput.trim() || calling) return;

    setCalling(true);
    setCallFeedback(null);
    try {
      const response = await fetch('/api/calls/outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toNumber: phoneInput.trim(),
          language: callbackLang,
        }),
      });
      const json = await parseJsonSafe<{
        callSid?: string;
        from?: string;
        language?: PortalLang;
        error?: string;
      }>(response);
      if (!response.ok || !json) {
        throw new Error(json?.error || `${t.callbackError} (HTTP ${response.status})`);
      }
      setCallFeedback({
        kind: 'success',
        text: t.callbackSuccess(json.from ?? info?.voiceNumber ?? '', json.language ?? effectiveCallbackLang),
      });
    } catch (err) {
      setCallFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : t.callbackError,
      });
    } finally {
      setCalling(false);
    }
  };

  const handleSendChat = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = chatInput.trim();
    if (!message || sendingChat) return;

    setSendingChat(true);
    setChatError(null);
    setMessages((prev) => [...prev, { role: 'farmer', text: message }]);
    setChatInput('');

    try {
      const response = await fetch('/api/public/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: chatSessionId ?? undefined,
          message,
          language: lang,
        }),
      });
      const json = await parseJsonSafe<{
        sessionId?: string;
        replyText?: string;
        remainingKg?: number;
        commodities?: PublicFarmerInfo['commodities'];
        confirmed?: boolean;
        offerId?: string;
        error?: string;
      }>(response);
      if (!response.ok || !json?.replyText) {
        throw new Error(json?.error || `${t.chatError} (HTTP ${response.status})`);
      }
      if (json.sessionId) setChatSessionId(json.sessionId);

      const prevRemainingKg = info?.remainingKg;
      const hasCommodities = Array.isArray(json.commodities);
      const remainingChanged =
        typeof json.remainingKg === 'number' &&
        prevRemainingKg !== undefined &&
        json.remainingKg !== prevRemainingKg;

      if (hasCommodities || typeof json.remainingKg === 'number') {
        setInfo((prev) =>
          prev
            ? {
                ...prev,
                ...(typeof json.remainingKg === 'number' ? { remainingKg: json.remainingKg } : {}),
                ...(hasCommodities ? { commodities: json.commodities } : {}),
              }
            : prev
        );
      }

      if (!hasCommodities) {
        const looksLikeConfirmation =
          Boolean(json.confirmed || json.offerId) ||
          remainingChanged ||
          /\b(tercatat|dikonfirmasi|konfirmasi|berhasil|confirmed|recorded|submitted|offer\s*id|OFF-[A-Z0-9-]+)\b/i.test(
            json.replyText
          );
        if (looksLikeConfirmation) {
          void refreshInfo();
        }
      }

      setMessages((prev) => [...prev, { role: 'agent', text: json.replyText! }]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.chatError);
    } finally {
      setSendingChat(false);
    }
  };

  return (
    <div className="farmer-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div>
            <strong className="brand-wordmark" style={{ fontSize: '1.25rem' }}>
              Halo Panen
            </strong>
            <div className="topbar-meta">
              {info ? info.organizationName : t.portalSubtitle}
            </div>
          </div>
        </div>
        <div className="topbar-actions">
          <div role="group" aria-label="Language" style={{ display: 'inline-flex', gap: 6 }}>
            <button
              type="button"
              className={lang === 'id' ? 'btn-primary' : 'btn-secondary'}
              aria-pressed={lang === 'id'}
              onClick={() => switchPortalLang('id')}
            >
              ID
            </button>
            <button
              type="button"
              className={lang === 'en' ? 'btn-primary' : 'btn-secondary'}
              aria-pressed={lang === 'en'}
              onClick={() => switchPortalLang('en')}
            >
              EN
            </button>
          </div>
          {info?.isDemoData && <span className="demo-tag">{t.demoTag}</span>}
          <a
            href="/"
            className="btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
          >
            {t.buyerDesk}
          </a>
        </div>
      </header>

      <main id="main-content" className="content" style={{ margin: '0 auto' }}>
        {loading && (
          <section className="state-box" aria-live="polite">
            <h1 className="page-title">{t.loadingTitle}</h1>
            <p className="page-subtitle">{t.loadingDesc}</p>
          </section>
        )}

        {!loading && error && (
          <section className="state-box notice-error" role="alert">
            <h1 className="page-title">{t.errorTitle}</h1>
            <p style={{ margin: 0 }}>{error}</p>
            <button type="button" className="btn-primary" onClick={() => void loadInfo()}>
              {t.reload}
            </button>
          </section>
        )}

        {!loading && !error && info && (
          <>
            <div>
              <h1 className="page-title">{t.pageTitle}</h1>
              <p className="page-subtitle">{t.pageSubtitle(info.voiceNumber)}</p>
            </div>

            <section className="ledger-band" aria-label={t.ledgerTitle}>
              <div className="ledger-head">
                <div>
                  <h2 className="ledger-commodity">{t.ledgerTitle}</h2>
                  <p className="ledger-period">
                    {t.periodPrefix} {info.periodLabel} | {t.statusPrefix}{' '}
                    <strong>{info.status}</strong>
                  </p>
                </div>
                <span className="status-tag status-accepted num">
                  {t.activeCommodities(info.commodities?.length ?? 1)}
                </span>
              </div>

              {info.commodities && info.commodities.length > 0 ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t.colCommodity}</th>
                        <th>{t.colRemaining}</th>
                        <th>{t.colBonus}</th>
                        <th>{t.colReference}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {info.commodities.map((c) => (
                        <tr key={c.code}>
                          <td>
                            <strong>{c.name}</strong>
                            <div className="offer-meta">{c.qualityCriteria}</div>
                          </td>
                          <td className="num">
                            <strong>{c.remainingKg} kg</strong>
                          </td>
                          <td className="num">{formatIdr(c.selfDeliveryBonusIdr)}/kg</td>
                          <td className="num">
                            {formatIdr(c.marketPriceIdr)} ({c.observedDate})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <dl className="kv-list">
                  <div className="kv-row">
                    <dt>{t.colCommodity}</dt>
                    <dd>{info.commodityName}</dd>
                  </div>
                  <div className="kv-row">
                    <dt>Quality</dt>
                    <dd>{info.qualityCriteria}</dd>
                  </div>
                </dl>
              )}
            </section>

            <div className="workspace-split">
              <section className="panel" aria-label={t.chatTitle}>
                <div className="ledger-head" style={{ marginBottom: 12 }}>
                  <div>
                    <h2 className="panel-title">{t.chatTitle}</h2>
                    <p className="panel-desc" style={{ marginBottom: 0 }}>
                      {t.chatDesc}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={sendingChat || messages.length === 0}
                    onClick={() => {
                      setChatSessionId(null);
                      setMessages([]);
                      setChatError(null);
                    }}
                  >
                    {t.newChat}
                  </button>
                </div>

                {chatError && (
                  <div className="notice-banner notice-error" role="alert" style={{ marginBottom: 12 }}>
                    <span>{chatError}</span>
                  </div>
                )}

                <div className="chat-transcript" aria-live="polite">
                  {messages.length === 0 ? (
                    <div className="state-box" style={{ border: 'none', padding: 8 }}>
                      <strong>{t.emptyChatTitle}</strong>
                      <p className="page-subtitle" style={{ margin: 0 }}>
                        {t.emptyChatExample}
                      </p>
                    </div>
                  ) : (
                    messages.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`chat-msg ${msg.role === 'farmer' ? 'is-farmer' : 'is-agent'}`}
                      >
                        <p className="chat-role">
                          {msg.role === 'farmer' ? t.roleFarmer : t.roleAgent}
                        </p>
                        <div>{msg.text}</div>
                      </div>
                    ))
                  )}
                </div>

                <form className="chat-form" onSubmit={handleSendChat}>
                  <label htmlFor="farmer-chat-input" className="skip-link">
                    {t.chatTitle}
                  </label>
                  <input
                    id="farmer-chat-input"
                    type="text"
                    placeholder={t.chatPlaceholder}
                    value={chatInput}
                    disabled={sendingChat}
                    onChange={(e) => setChatInput(e.target.value)}
                  />
                  <button type="submit" className="btn-primary" disabled={sendingChat || !chatInput.trim()}>
                    {sendingChat ? t.chatSending : t.chatSend}
                  </button>
                </form>
              </section>

              <aside className="panel" aria-label={t.callTitle}>
                <h2 className="panel-title">{t.callTitle}</h2>
                <p className="panel-desc">{t.callDesc}</p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
                  <a
                    href={`tel:${info.voiceNumber}`}
                    className="btn-primary"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}
                  >
                    {t.callNow(info.voiceNumber)}
                  </a>
                  <a
                    href={`sms:${info.voiceNumber}`}
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}
                  >
                    {t.smsNow(info.voiceNumber)}
                  </a>
                </div>

                <div style={{ paddingTop: 16, borderTop: '1px solid var(--border-subtle)' }}>
                  <h3 className="panel-title" style={{ fontSize: '0.95rem' }}>
                    {t.callbackTitle}
                  </h3>
                  <p className="panel-desc">{t.callbackDesc}</p>

                  {callFeedback && (
                    <div
                      role="status"
                      className={`notice-banner ${
                        callFeedback.kind === 'error' ? 'notice-error' : 'notice-success'
                      }`}
                      style={{ marginBottom: 12 }}
                    >
                      <span>{callFeedback.text}</span>
                    </div>
                  )}

                  <form
                    onSubmit={handleRequestCall}
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div className="field">
                      <label htmlFor="farmer-callback-phone">{t.phoneLabel}</label>
                      <input
                        id="farmer-callback-phone"
                        type="tel"
                        placeholder={lang === 'en' ? '+1415xxxxxxxx' : '+62812xxxxxxxx'}
                        required
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="farmer-callback-lang">{t.langLabel}</label>
                      <select
                        id="farmer-callback-lang"
                        value={callbackLang}
                        onChange={(e) => setCallbackLang(e.target.value as CallbackLangPref)}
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
                        <option value="auto">{t.langAuto}</option>
                        <option value="id">{t.langId}</option>
                        <option value="en">{t.langEn}</option>
                      </select>
                      {phoneInput.trim() && (
                        <span className="figure-note">
                          {t.detectedPrefix}{' '}
                          <strong>
                            {effectiveCallbackLang === 'en' ? 'English (en-US)' : 'Bahasa Indonesia (id-ID)'}
                          </strong>
                        </span>
                      )}
                    </div>
                    <button type="submit" className="btn-primary" disabled={calling}>
                      {calling ? t.callbackCalling : t.callbackBtn}
                    </button>
                  </form>
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
