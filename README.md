# Halo Panen

A voice purchasing assistant that helps agricultural buyers (*pengepul*) negotiate with farmers over the phone using market-price references and buyer-approved purchasing rules.

Built for the **Twilio Voice AI Hackathon (Track 1: The Voice AI Agent)**.

- **Live Buyer Dashboard:** https://halo-panen-app-production.up.railway.app
- **Live Public Farmer Portal:** https://halo-panen-app-production.up.railway.app/petani
- **Twilio Voice & SMS Number:** `+1 (606) 715-7217` (`+16067157217`)

---

## Problem & Solution

In Indonesia's smallholder agricultural supply chain, many farmers prefer calling collectors (*pengepul*) over filling out web forms. Collectors often juggle live calls while manually tracking remaining volume quotas, budgets, unit conversions (*kuintal*, *karung*), and price limits.

**Halo Panen** answers incoming farmer calls (and supports outbound test calls and SMS) through **Twilio Conversation Relay**, powered by **Gemini** (`gemini-3.5-flash-lite`) with strict backend tool calling:

1. **Farmer calls or messages** (`+16067157217` or `/petani`): speaks in Indonesian or English, states name, commodity (across 8 active vegetable commodities including *Cabai Merah Keriting*, *Cabai Rawit Merah*, *Bawang Merah*, *Tomat*, *Kentang*, *Wortel*, *Kol / Kubis*, and *Buncis*), quantity, readiness date, and delivery preference (self-delivery or pickup).
2. **Deterministic unit normalization:** Converts unambiguous Indonesian units (`kuintal` -> `100 kg`) and explicitly asks for per-unit weight on ambiguous containers (`karung`, `peti`).
3. **Rule-based negotiation:** All price quotes come from a deterministic backend rule engine (`apps/backend/src/domain/pricing-engine.ts`) using buyer-approved policies in PostgreSQL. The AI agent never invents prices and never reveals the buyer's internal maximum price ceiling or target margin.
4. **Explicit confirmation & atomic capacity locking:** Before saving an offer, the agent reads back the quantity, price per kg, estimated total, delivery mode, date, and quality criteria. Upon explicit farmer confirmation, PostgreSQL locks the active purchase requirement row (`SELECT ... FOR UPDATE`), validates remaining volume and budget with idempotency keys, and holds capacity (`PENDING_APPROVAL`). Requests above policy limits are logged as `EXCEPTION_REQUESTED` without holding capacity.
5. **Buyer decision desk:** The collector reviews offers, accepts conditionally or rejects with a reason, updates versioned purchasing policies, imports market price references, and tracks every change in an audit log.

---

## Architecture

```text
Farmer (Phone / SMS / /petani)
       |
       v
Twilio Voice (+16067157217)
  |-- POST /twilio/voice ----------> TwiML <Connect><ConversationRelay language="id-ID | en-US" />
  |-- WSS  /ws/conversation-relay -> Fastify WebSocket + Gemini SSE Streaming + 8 PRD Tools
  |-- POST /twilio/sms ------------> TwiML <Message> (same Gemini + Rule Engine)
                                              |
                                              v
                               Deterministic Pricing & Unit Engine
                                              |
                                              v
                                  PostgreSQL (Atomic Locking)
                                      ^                |
                                      |                v
  Public Price Sources -> Scraper/Validator      Buyer Dashboard (React + Vite)
                          & Manual Import        (Decision Desk, Offers & Audit,
                                                  Voice Simulator, Market Ref, Policy)
```

### How Twilio Is Used
- **Twilio Voice & Conversation Relay (`/twilio/voice`, `/ws/conversation-relay`):** Handles real-time two-way bilingual voice calls in Indonesian (`id-ID`) and English (`en-US`) with `Google` TTS, `Deepgram nova-2-general` ASR, and `interruptible="true"` barge-in. Gemini responses stream token-by-token (`last: false` -> `last: true`) to minimize time-to-first-audio.
- **Twilio Outbound Voice API (`POST /api/calls/outbound`):** Lets judges and testers outside the US trigger a rate-limited outbound call (with language selection `auto`/`id`/`en`) from `+16067157217` directly to their phone from the dashboard or `/petani`.
- **Twilio Programmable SMS (`POST /twilio/sms`):** Lets farmers negotiate and submit offers via SMS using the same rule engine and PostgreSQL persistence.

---

## Testing Instructions (For Judges)

> **Note:** The live deployment runs in `DEMO_MODE=true` with synthetic demo records clearly labeled `MODE DEMO: DATA CONTOH` and `(DEMO)`. You can reset the demo dataset at any time using the **Reset data demo** button in the top bar.

### Option 1: Live Phone Call (Inbound or Outbound)
1. **Inbound (US callers):** Dial `+1 (606) 715-7217` directly.
2. **Outbound (International callers):** Open https://halo-panen-app-production.up.railway.app/petani (or open the Buyer Dashboard -> **03. Simulasi & Telepon**), enter your phone number in E.164 format (for example `+1...`, `+62...`, `+81...`), and click **Minta ditelepon sekarang** / **Panggil nomor ini**.
3. Speak in Indonesian or English to offer any of the 8 supported vegetable commodities (for example: *"Halo, saya Pak Budi, mau jual cabai merah keriting 100 kilo, antar sendiri besok"* or *"Hello, I am Budi, I want to sell 100 kg of tomatoes, self-delivery tomorrow"*), negotiate, and confirm when the agent reads back the summary.
4. Open https://halo-panen-app-production.up.railway.app (**01. Meja Keputusan**) to see the confirmed offer appear in real time, then accept or reject it and observe remaining capacity update atomically.

### Option 2: Text Simulator & Public Farmer Chat (No Phone Required)
- Open **03. Simulasi & Telepon** on the Buyer Dashboard to test the exact same Gemini agent + backend tools with visible tool-execution traces (`normalize_weight_unit`, `calculate_offer`, `confirm_offer`).
- Or open https://halo-panen-app-production.up.railway.app/petani to experience the farmer-facing messaging portal.

---

## Project Structure

```text
hackathon_project/
├── apps/
│   ├── backend/
│   │   ├── db/migrations/
│   │   │   ├── 001_initial_schema.sql      # Core PostgreSQL schema (13 tables)
│   │   │   ├── 002_policy_calc_fields.sql  # Policy cost-calculation fields
│   │   │   └── 003_nullable_observed_date.sql # Allow NULL observed_date for unknown source dates
│   │   └── src/
│   │       ├── db/                         # Pool, migration runner, atomic repository
│   │       ├── domain/                     # Unit normalization, pricing rule engine, tests
│   │       ├── market/                     # Web scraper/parser, anomaly validator, tests
│   │       ├── voice/                      # Gemini SSE streaming orchestrator & tools
│   │       ├── security.ts                 # SSRF guard, Twilio signature check, rate limiter
│   │       └── index.ts                    # Fastify HTTP/WS server & static hosting
│   └── web/
│       └── src/
│           ├── App.tsx                     # Buyer Purchasing Desk (5 operational views)
│           ├── FarmerPortal.tsx            # Public farmer portal (/petani)
│           └── styles.css                  # Light/Dark WCAG AAA ledger design system
├── docs/
│   └── Halo-Panen-PRD-v1.md                # Full Product Requirements Document
├── DESIGN.md                               # Visual direction & contrast specification
├── docker-compose.yml                      # Local PostgreSQL 16 setup
├── railway.toml                            # Railway build & healthcheck configuration
├── .env.example                            # Environment variable template (no secrets)
└── LICENSE                                 # MIT License
```

---

## Local Development Setup

### Prerequisites
- Node.js 20+ and npm 10+
- PostgreSQL 16+ (local installation or Docker via `docker compose up -d`)
- Twilio account (upgraded for Conversation Relay) and a Gemini API key

### Steps
1. Clone the repository and install dependencies:
   ```bash
   git clone https://github.com/yandri918/Halo_panen.git
   cd Halo_panen
   npm install
   ```
2. Copy the environment template and fill in your credentials (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Run database migrations:
   ```bash
   npm run db:migrate --workspace=apps/backend
   ```
4. Run typecheck, unit tests, and production build:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
5. Start backend and web dashboard in separate terminals:
   ```bash
   npm run dev:backend
   npm run dev:web
   ```
   - Buyer Dashboard: `http://localhost:5173/`
   - Farmer Portal: `http://localhost:5173/petani`
   - Backend Healthcheck: `http://[::1]:4010/health`

---

## Honest MVP Limitations

- **Bilingual voice (`ID/EN`) & 8 vegetable commodities:** Voice, SMS, and web chat support Indonesian (`id-ID`) and English (`en-US`) across 8 vegetable commodities (*Cabai Merah Keriting*, *Cabai Rawit Merah*, *Bawang Merah*, *Tomat*, *Kentang*, *Wortel*, *Kol / Kubis*, *Buncis*). Regional Indonesian dialects (e.g., Javanese, Sundanese) are not yet supported.
- **Official `.go.id` price portals:** Some Indonesian government price portals (such as Bapanas Panel Harga Pangan and BI PIHPS) restrict or time out on requests from non-Indonesian cloud IPs. Halo Panen's importer (`POST /api/market/sync`) supports scraping any globally accessible public JSON/HTML source, logs failures in `import_runs` without overwriting valid data, and provides a transparent sourced manual import fallback (`POST /api/market/import`).
- **Demo dataset & authentication:** The live hackathon environment runs in `DEMO_MODE=true` with synthetic demo data and without multi-tenant operator login so judges can inspect every flow immediately.
- **No payment settlement:** Accepted offers are `ACCEPTED_CONDITIONAL` pending physical weighing and quality inspection upon delivery.

---

## License

MIT License. See [LICENSE](./LICENSE).
