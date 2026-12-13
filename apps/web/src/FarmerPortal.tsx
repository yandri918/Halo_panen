import { useEffect, useState } from 'react';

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

export function FarmerPortal() {
  const [info, setInfo] = useState<PublicFarmerInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [phoneInput, setPhoneInput] = useState('');
  const [calling, setCalling] = useState(false);
  const [callFeedback, setCallFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );

  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'farmer' | 'agent'; text: string }>>([]);
  const [chatError, setChatError] = useState<string | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/public/info');
      if (!response.ok) {
        throw new Error(`Server mengembalikan status ${response.status}.`);
      }
      const json = (await response.json()) as PublicFarmerInfo;
      setInfo(json);
    } catch {
      setError('Gagal memuat informasi kebutuhan pembelian. Silakan muat ulang halaman ini.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInfo();
  }, []);

  const handleRequestCall = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!phoneInput.trim() || calling) return;

    setCalling(true);
    setCallFeedback(null);
    try {
      const response = await fetch('/api/calls/outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toNumber: phoneInput.trim() }),
      });
      const json = (await response.json()) as {
        callSid?: string;
        from?: string;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(json.error || 'Gagal meminta panggilan dari agen.');
      }
      setCallFeedback({
        kind: 'success',
        text: `Permintaan telepon dikirim. Nomor ${json.from} akan segera menghubungi Anda.`,
      });
    } catch (err) {
      setCallFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim permintaan panggilan.',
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
        }),
      });
      const json = (await response.json()) as {
        sessionId?: string;
        replyText?: string;
        remainingKg?: number;
        error?: string;
      };
      if (!response.ok || !json.replyText) {
        throw new Error(json.error || 'Gagal memproses pesan penawaran.');
      }
      if (json.sessionId) setChatSessionId(json.sessionId);
      if (typeof json.remainingKg === 'number') {
        setInfo((prev) => (prev ? { ...prev, remainingKg: json.remainingKg! } : prev));
      }
      setMessages((prev) => [...prev, { role: 'agent', text: json.replyText! }]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Gagal mengirim pesan. Silakan coba lagi.'
      );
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
              {info ? info.organizationName : 'Saluran Penawaran Panen Petani'}
            </div>
          </div>
        </div>
        <div className="topbar-actions">
          {info?.isDemoData && <span className="demo-tag">MODE DEMO: DATA CONTOH</span>}
          <a href="/" className="btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
            Buka meja pengepul
          </a>
        </div>
      </header>

      <main id="main-content" className="content" style={{ margin: '0 auto' }}>
        {loading && (
          <section className="state-box" aria-live="polite">
            <h1 className="page-title">Memuat informasi pembelian...</h1>
            <p className="page-subtitle">
              Mengambil kebutuhan komoditas dan saluran komunikasi aktif.
            </p>
          </section>
        )}

        {!loading && error && (
          <section className="state-box notice-error" role="alert">
            <h1 className="page-title">Gagal memuat halaman</h1>
            <p style={{ margin: 0 }}>{error}</p>
            <button type="button" className="btn-primary" onClick={() => void loadInfo()}>
              Muat ulang
            </button>
          </section>
        )}

        {!loading && !error && info && (
          <>
            <div>
              <h1 className="page-title">Tawarkan Hasil Panen ke Pengepul</h1>
              <p className="page-subtitle">
                Pilih cara yang paling nyaman: telepon langsung, minta ditelepon balik, kirim SMS ke {info.voiceNumber}, atau tulis pesan di bawah.
              </p>
            </div>

            <section className="ledger-band" aria-label="Kebutuhan pembelian aktif">
              <div className="ledger-head">
                <div>
                  <h2 className="ledger-commodity">Daftar Sayuran yang Sedang Dibeli</h2>
                  <p className="ledger-period">
                    Periode penerimaan: {info.periodLabel} | Status: <strong>{info.status}</strong>
                  </p>
                </div>
                <span className="status-tag status-accepted num">
                  {info.commodities?.length ?? 1} komoditas aktif
                </span>
              </div>

              {info.commodities && info.commodities.length > 0 ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Sayuran</th>
                        <th>Sisa Kuota</th>
                        <th>Bonus Antar Sendiri</th>
                        <th>Referensi Pasar / kg</th>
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
                    <dt>Komoditas</dt>
                    <dd>{info.commodityName}</dd>
                  </div>
                  <div className="kv-row">
                    <dt>Kriteria mutu</dt>
                    <dd>{info.qualityCriteria}</dd>
                  </div>
                </dl>
              )}
            </section>

            <div className="workspace-split">
              <section className="panel" aria-label="Kirim pesan penawaran">
                <div className="ledger-head" style={{ marginBottom: 12 }}>
                  <div>
                    <h2 className="panel-title">Kirim Pesan Penawaran</h2>
                    <p className="panel-desc" style={{ marginBottom: 0 }}>
                      Tulis nama, jumlah panen, tanggal siap, dan cara antar atau jemput.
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
                    Percakapan baru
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
                      <strong>Belum ada pesan.</strong>
                      <p className="page-subtitle" style={{ margin: 0 }}>
                        Contoh: &quot;Halo, saya Pak Ahmad dari Desa Sukamaju, mau jual cabai merah keriting 80 kilo, antar sendiri besok.&quot;
                      </p>
                    </div>
                  ) : (
                    messages.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`chat-msg ${msg.role === 'farmer' ? 'is-farmer' : 'is-agent'}`}
                      >
                        <p className="chat-role">
                          {msg.role === 'farmer' ? 'Anda (Petani)' : 'Asisten Halo Panen'}
                        </p>
                        <div>{msg.text}</div>
                      </div>
                    ))
                  )}
                </div>

                <form className="chat-form" onSubmit={handleSendChat}>
                  <label htmlFor="farmer-chat-input" className="skip-link">
                    Tulis pesan penawaran
                  </label>
                  <input
                    id="farmer-chat-input"
                    type="text"
                    placeholder="Tulis penawaran panen Anda di sini..."
                    value={chatInput}
                    disabled={sendingChat}
                    onChange={(e) => setChatInput(e.target.value)}
                  />
                  <button type="submit" className="btn-primary" disabled={sendingChat || !chatInput.trim()}>
                    {sendingChat ? 'Mengirim...' : 'Kirim pesan'}
                  </button>
                </form>
              </section>

              <aside className="panel" aria-label="Telepon dan SMS">
                <h2 className="panel-title">Telepon atau SMS Langsung</h2>
                <p className="panel-desc">
                  Anda dapat menelpon atau mengirim SMS langsung ke nomor pengepul tanpa membuka halaman web.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
                  <a
                    href={`tel:${info.voiceNumber}`}
                    className="btn-primary"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}
                  >
                    Telepon {info.voiceNumber}
                  </a>
                  <a
                    href={`sms:${info.voiceNumber}`}
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}
                  >
                    Kirim SMS ke {info.voiceNumber}
                  </a>
                </div>

                <div style={{ paddingTop: 16, borderTop: '1px solid var(--border-subtle)' }}>
                  <h3 className="panel-title" style={{ fontSize: '0.95rem' }}>
                    Minta Ditelepon Balik (Hemat Pulsa)
                  </h3>
                  <p className="panel-desc">
                    Masukkan nomor HP Anda agar asisten suara Halo Panen yang menelepon Anda.
                  </p>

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
                      <label htmlFor="farmer-callback-phone">Nomor HP Anda (format +62 / +81)</label>
                      <input
                        id="farmer-callback-phone"
                        type="tel"
                        placeholder="+62812xxxxxxxx"
                        required
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                      />
                    </div>
                    <button type="submit" className="btn-primary" disabled={calling}>
                      {calling ? 'Menghubungi...' : 'Minta ditelepon sekarang'}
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
