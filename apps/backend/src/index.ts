import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { z } from 'zod';
import { evaluateOffer } from './domain/pricing-engine.js';
import { normalizeWeightUnit } from './domain/unit-normalization.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import {
  activateNewPolicy,
  decideOffer,
  DomainConflictError,
  endCallSession,
  getDashboardSummary,
  importManualMarketObservation,
  NotFoundError,
  resetDemoData,
  runMarketScrapeSync,
  updatePurchaseRequirement,
  upsertCallSession,
} from './db/repository.js';
import {
  type AgentSession,
  createAgentSession,
  markReadbackInterrupted,
  preloadSessionContext,
  runAgentTurn,
  runAgentTurnStream,
} from './voice/agent.js';
import { getTwilioVoiceConfig, resolveLanguage } from './voice/language.js';
import {
  OutboundCallRateLimiter,
  shouldVerifyTwilioSignature,
  SsrfBlockedError,
  TtlSessionMap,
  validatePublicHttpsUrl,
  verifyDemoPin,
  verifyTwilioSignature,
} from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const PORT = Number(process.env.PORT ?? 4010);
const HOST =
  process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '::1');
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL ?? `http://localhost:${PORT}`;
const DEMO_MODE = (process.env.DEMO_MODE ?? 'true') === 'true';

const SESSION_TTL_MS = 30 * 60 * 1000;
const SESSION_MAX_ENTRIES = 500;

const simulatorSessions = new TtlSessionMap<AgentSession>(SESSION_TTL_MS, SESSION_MAX_ENTRIES);
const smsSessions = new TtlSessionMap<AgentSession>(SESSION_TTL_MS, SESSION_MAX_ENTRIES);
const publicChatSessions = new TtlSessionMap<AgentSession>(SESSION_TTL_MS, SESSION_MAX_ENTRIES);

const outboundRateLimiter = new OutboundCallRateLimiter({
  perIpLimit: Number(process.env.OUTBOUND_RATE_LIMIT_PER_IP ?? 3) || 3,
  dailyCap: Number(process.env.OUTBOUND_DAILY_CAP ?? 25) || 25,
});

const app = Fastify({
  trustProxy: true,
  logger: {
    level: 'info',
    redact: [
      'req.headers.authorization',
      'req.headers["x-demo-pin"]',
      'req.body.From',
      'req.body.Caller',
      'req.body.toNumber',
      'req.body.pin',
    ],
  },
});

let productionAllowedOrigin: string | null = null;
if (process.env.NODE_ENV === 'production' && process.env.PUBLIC_BASE_URL) {
  try {
    productionAllowedOrigin = new URL(process.env.PUBLIC_BASE_URL).origin;
  } catch {
    productionAllowedOrigin = null;
  }
}

await app.register(cors, {
  origin: productionAllowedOrigin
    ? (origin, cb) => {
        if (!origin || origin === productionAllowedOrigin) {
          cb(null, true);
          return;
        }
        cb(null, false);
      }
    : true,
});
await app.register(websocket);

// Parse Twilio webhook payloads (application/x-www-form-urlencoded)
app.addContentTypeParser(
  'application/x-www-form-urlencoded',
  { parseAs: 'string' },
  (_req, body, done) => {
    try {
      const parsed = Object.fromEntries(new URLSearchParams(body as string));
      done(null, parsed);
    } catch (err) {
      done(err as Error, undefined);
    }
  }
);

app.get('/health', async () => {
  await pool.query('SELECT 1');
  return {
    status: 'ok',
    service: 'halo-panen-backend',
    database: 'postgresql',
    demoMode: DEMO_MODE,
    publicBaseUrlConfigured:
      Boolean(process.env.PUBLIC_BASE_URL) &&
      !PUBLIC_BASE_URL.includes('example.com') &&
      PUBLIC_BASE_URL.startsWith('https://'),
    twilioVoiceNumber: process.env.TWILIO_VOICE_NUMBER ?? null,
    timestampUtc: new Date().toISOString(),
  };
});

app.get('/api/dashboard/summary', async (request) => {
  const query = request.query as { commodity?: string };
  return getDashboardSummary(query.commodity);
});

function mapPublicCommodities(summary: Awaited<ReturnType<typeof getDashboardSummary>>) {
  return summary.commodities.map((c) => ({
    code: c.code,
    name: c.name,
    remainingKg: c.remainingKg,
    selfDeliveryBonusIdr: c.selfDeliveryBonusIdr,
    qualityCriteria: c.qualityCriteria,
    marketPriceIdr: c.marketPriceIdr,
    observedDate: c.observedDate,
    source: c.source,
    validationStatus: c.validationStatus,
  }));
}

// Public farmer-safe endpoint: never exposes internal maxPriceIdr, margin, or other farmers' offers
app.get('/api/public/info', async () => {
  const summary = await getDashboardSummary();
  return {
    isDemoData: summary.isDemoData,
    organizationName: summary.organization.name,
    timezone: summary.organization.timezone,
    voiceNumber: summary.twilioPhoneNumber,
    commodityName: summary.requirement.commodityName,
    periodLabel: summary.requirement.periodLabel,
    remainingKg: summary.requirement.remainingKg,
    status: summary.requirement.status,
    qualityCriteria: summary.activePolicy.qualityCriteria,
    selfDeliveryBonusIdr: summary.activePolicy.selfDeliveryBonusIdr,
    commodities: mapPublicCommodities(summary),
    marketReference: {
      source: summary.marketReference.source,
      observedDate: summary.marketReference.observedDate,
      priceIdr: summary.marketReference.priceIdr,
      unit: summary.marketReference.unit,
      validationStatus: summary.marketReference.validationStatus,
    },
  };
});

app.post('/api/public/chat', async (request, reply) => {
  const parsed = chatSimSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({ error: 'Pesan tidak boleh kosong.' });
  }

  const lang = parsed.data.language ?? 'id';
  const sessionId = parsed.data.sessionId ?? `pub-${crypto.randomUUID().slice(0, 8)}`;
  let session = publicChatSessions.get(sessionId);
  if (!session) {
    session = createAgentSession(sessionId, undefined, lang);
    publicChatSessions.set(sessionId, session);
  } else if (parsed.data.language && session.language !== parsed.data.language) {
    session.language = parsed.data.language;
    session.contextSummary = undefined;
    session.contextLoadedAt = undefined;
  }

  const result = await runAgentTurn(session, parsed.data.message);
  const summary = await getDashboardSummary();

  return {
    sessionId,
    language: session.language,
    replyText: result.replyText,
    remainingKg: summary.requirement.remainingKg,
    commodities: mapPublicCommodities(summary),
  };
});

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isValidTwilioRequest(
  requestUrl: string,
  body: unknown,
  signatureHeader: string | string[] | undefined
): boolean {
  if (!shouldVerifyTwilioSignature()) {
    return true;
  }
  const authToken = process.env.TWILIO_AUTH_TOKEN ?? '';
  const fullUrl = `${PUBLIC_BASE_URL.replace(/\/$/, '')}${requestUrl}`;
  const provided = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  const params =
    body && typeof body === 'object' ? (body as Record<string, string | undefined>) : {};
  return verifyTwilioSignature(fullUrl, params, authToken, provided);
}

app.post('/twilio/sms', async (request, reply) => {
  if (!isValidTwilioRequest(request.url, request.body, request.headers['x-twilio-signature'])) {
    app.log.warn({ url: request.url }, 'Rejected Twilio SMS webhook with invalid signature');
    return reply.status(403).send({ error: 'Invalid Twilio signature.' });
  }

  const body = (request.body ?? {}) as { From?: string; Body?: string; MessageSid?: string };
  const from = (body.From ?? '').trim();
  const incomingText = (body.Body ?? '').trim();
  const lang = resolveLanguage(undefined, from);
  const voiceCfg = getTwilioVoiceConfig(lang);

  if (!from || !incomingText) {
    const emptyTwiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(voiceCfg.smsEmptyReply)}</Message></Response>`;
    return reply.type('text/xml').send(emptyTwiml);
  }

  const callerKey = `sms-${crypto.createHash('sha256').update(from).digest('hex').slice(0, 12)}`;
  let session = smsSessions.get(callerKey);
  if (!session) {
    session = createAgentSession(callerKey, undefined, lang);
    smsSessions.set(callerKey, session);
  }

  try {
    const { replyText } = await runAgentTurn(session, incomingText);
    const twiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(replyText)}</Message></Response>`;
    return reply.type('text/xml').send(twiml);
  } catch (err) {
    app.log.error({ err, callerKey, lang }, 'Failed to process Twilio SMS turn');
    const errTwiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(voiceCfg.smsErrorReply)}</Message></Response>`;
    return reply.type('text/xml').send(errTwiml);
  }
});

const offerDecisionSchema = z.object({
  decision: z.enum(['ACCEPT_CONDITIONAL', 'REJECT']),
  note: z.string().trim().max(240).optional(),
});

const uuidSchema = z.string().uuid();

app.post('/api/offers/:id/decision', async (request, reply) => {
  const { id } = request.params as { id: string };
  if (!uuidSchema.safeParse(id).success) {
    return reply.status(404).send({ error: 'Penawaran tidak ditemukan.' });
  }

  const parsed = offerDecisionSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply
      .status(400)
      .send({ error: 'Input keputusan tidak valid.', details: parsed.error.flatten() });
  }

  try {
    return await decideOffer(id, parsed.data.decision, parsed.data.note);
  } catch (err) {
    if (err instanceof NotFoundError) {
      return reply.status(404).send({ error: err.message });
    }
    if (err instanceof DomainConflictError) {
      return reply.status(409).send({ error: err.message });
    }
    throw err;
  }
});

const updatePolicySchema = z
  .object({
    commodityCode: z.string().optional(),
    estimatedSellingPriceIdr: z.number().int().positive(),
    handlingCostIdr: z.number().int().min(0),
    transportCostIdr: z.number().int().min(0),
    shrinkagePercent: z.number().min(0).max(50),
    targetMarginIdr: z.number().int().min(0),
    initialPriceIdr: z.number().int().positive(),
    maxPriceIdr: z.number().int().positive(),
    concessionStepIdr: z.number().int().min(0),
    selfDeliveryBonusIdr: z.number().int().min(0),
    qualityCriteria: z.string().trim().min(5).max(300),
    reservationTtlMinutes: z.number().int().min(5).max(120),
  })
  .refine((data) => data.maxPriceIdr >= data.initialPriceIdr, {
    message: 'Batas harga maksimum harus lebih besar atau sama dengan harga awal.',
    path: ['maxPriceIdr'],
  });

app.post('/api/policy', async (request, reply) => {
  const parsed = updatePolicySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({
      error: 'Kebijakan tidak valid. Pastikan harga awal tidak melebihi batas maksimum.',
      details: parsed.error.flatten(),
    });
  }

  return activateNewPolicy(parsed.data);
});

const updateRequirementSchema = z.object({
  commodityCode: z.string().optional(),
  targetKg: z.number().positive('Target kuota harus lebih dari 0 kg.'),
  budgetIdr: z.number().int().positive('Pagu anggaran harus lebih dari Rp 0.'),
  status: z.enum(['ACTIVE', 'PAUSED', 'CLOSED']),
});

app.post('/api/requirements/update', async (request, reply) => {
  const parsed = updateRequirementSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({
      error: parsed.error.issues[0]?.message ?? 'Input kuota/anggaran tidak valid.',
    });
  }

  try {
    return await updatePurchaseRequirement(parsed.data);
  } catch (err) {
    if (err instanceof DomainConflictError) {
      return reply.status(409).send({ error: err.message });
    }
    throw err;
  }
});

app.post('/api/demo/reset', async () => {
  simulatorSessions.clear();
  smsSessions.clear();
  publicChatSessions.clear();
  return resetDemoData();
});

const marketSyncSchema = z.object({
  url: z.string().url('URL sumber scraping harus valid (https://...)'),
  sourceName: z.string().trim().min(2).max(120),
  marketLevel: z.enum(['PRODUCER', 'WHOLESALE', 'RETAIL']).default('WHOLESALE'),
});

app.post('/api/market/sync', async (request, reply) => {
  const parsed = marketSyncSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({
      error: parsed.error.issues[0]?.message ?? 'Input scraping tidak valid.',
    });
  }

  try {
    await validatePublicHttpsUrl(parsed.data.url);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      return reply.status(400).send({ error: err.message });
    }
    return reply.status(400).send({ error: 'URL sumber scraping tidak valid atau diblokir.' });
  }

  return runMarketScrapeSync(parsed.data);
});

const manualImportSchema = z.object({
  commodityCode: z.string().optional(),
  sourceName: z.string().trim().min(2).max(120),
  sourceUrl: z.string().url('URL sumber harus valid'),
  observedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD'),
  marketLevel: z.enum(['PRODUCER', 'WHOLESALE', 'RETAIL']).default('WHOLESALE'),
  priceIdr: z.number().int().positive(),
});

app.post('/api/market/import', async (request, reply) => {
  const parsed = manualImportSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({
      error: parsed.error.issues[0]?.message ?? 'Input impor manual tidak valid.',
    });
  }
  return importManualMarketObservation(parsed.data);
});

const chatSimSchema = z.object({
  sessionId: z.string().min(1).max(80).optional(),
  message: z.string().trim().min(1).max(500),
  language: z.enum(['id', 'en']).optional(),
});

app.post('/api/simulator/chat', async (request, reply) => {
  const parsed = chatSimSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({ error: 'Pesan simulasi tidak boleh kosong.' });
  }

  const lang = parsed.data.language ?? 'id';
  const sessionId = parsed.data.sessionId ?? `sim-${crypto.randomUUID().slice(0, 8)}`;
  let session = simulatorSessions.get(sessionId);
  if (!session) {
    session = createAgentSession(sessionId, undefined, lang);
    simulatorSessions.set(sessionId, session);
  } else if (parsed.data.language && session.language !== parsed.data.language) {
    session.language = parsed.data.language;
    session.contextSummary = undefined;
    session.contextLoadedAt = undefined;
  }

  const result = await runAgentTurn(session, parsed.data.message);
  const summary = await getDashboardSummary();

  return {
    sessionId,
    language: session.language,
    replyText: result.replyText,
    toolTrace: result.toolTrace,
    metrics: result.metrics,
    summary,
  };
});

const outboundCallSchema = z.object({
  toNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, 'Gunakan format E.164, misalnya +628123456789 atau +819012345678'),
  language: z.enum(['auto', 'id', 'en']).default('auto'),
  pin: z.string().trim().max(64).optional(),
});

app.post('/api/calls/outbound', async (request, reply) => {
  const parsed = outboundCallSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({
      error: parsed.error.issues[0]?.message ?? 'Format nomor telepon tidak valid.',
    });
  }

  const headerPinRaw = request.headers['x-demo-pin'];
  const providedPin =
    (Array.isArray(headerPinRaw) ? headerPinRaw[0] : headerPinRaw) ?? parsed.data.pin;
  if (!verifyDemoPin(process.env.OUTBOUND_DEMO_PIN, providedPin)) {
    return reply.status(403).send({
      error: 'PIN demo tidak valid atau belum diisi. / Invalid or missing outbound demo PIN.',
    });
  }

  const rateLimit = outboundRateLimiter.checkAndConsume(request.ip);
  if (!rateLimit.allowed) {
    if (rateLimit.retryAfterSeconds) {
      reply.header('Retry-After', String(rateLimit.retryAfterSeconds));
    }
    return reply.status(429).send({
      error: rateLimit.message,
    });
  }

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_VOICE_NUMBER;
  const baseUrl = process.env.PUBLIC_BASE_URL ?? '';

  if (!sid || !token || !from) {
    return reply.status(500).send({ error: 'Kredensial Twilio belum lengkap di .env.' });
  }
  if (!baseUrl.startsWith('https://') || baseUrl.includes('example.com')) {
    return reply.status(400).send({
      error:
        'PUBLIC_BASE_URL di .env belum mengarah ke domain HTTPS publik (mis. URL ngrok atau cloudflared). Jalankan tunnel terlebih dahulu agar Twilio dapat menghubungi backend.',
    });
  }

  const resolvedLang = resolveLanguage(parsed.data.language, parsed.data.toNumber);

  const body = new URLSearchParams({
    To: parsed.data.toNumber,
    From: from,
    Url: `${baseUrl.replace(/\/$/, '')}/twilio/voice?lang=${resolvedLang}`,
    Method: 'POST',
  });

  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  let twilioRes: Response;
  try {
    twilioRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10000),
      }
    );
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    app.log.error({ err }, 'Twilio outbound call request failed');
    return reply.status(isTimeout ? 504 : 502).send({
      error: isTimeout
        ? 'Permintaan ke Twilio melebihi batas waktu (10 detik). Silakan coba lagi.'
        : 'Gagal menghubungi server Twilio. Silakan coba lagi.',
    });
  }

  const rawText = await twilioRes.text();
  let twilioJson: { sid?: string; status?: string; message?: string } = {};
  try {
    twilioJson = JSON.parse(rawText) as { sid?: string; status?: string; message?: string };
  } catch {
    twilioJson = {};
  }

  if (!twilioRes.ok) {
    return reply.status(502).send({
      error: `Twilio menolak panggilan keluar: ${twilioJson.message ?? (rawText.slice(0, 160) || twilioRes.status)}`,
    });
  }

  return {
    callSid: twilioJson.sid,
    status: twilioJson.status ?? 'queued',
    from,
    language: resolvedLang,
  };
});

const simulateOfferSchema = z.object({
  value: z.number().positive(),
  unit: z.string().min(1),
  transportMode: z.enum(['SELF_DELIVERY', 'PICKUP']).default('PICKUP'),
  farmerRequestedPriceIdr: z.number().positive().optional(),
  negotiationRound: z.number().int().min(0).default(0),
});

app.post('/api/simulator/evaluate-offer', async (request, reply) => {
  const parsed = simulateOfferSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const normalized = normalizeWeightUnit(parsed.data.value, parsed.data.unit);
  if (normalized.status === 'NEEDS_CLARIFICATION') {
    return { normalized, decision: null };
  }

  const summary = await getDashboardSummary();
  const decision = evaluateOffer({
    policy: {
      policyVersion: summary.activePolicy.version,
      initialPriceIdr: summary.activePolicy.initialPriceIdr,
      maxPriceIdr: summary.activePolicy.maxPriceIdr,
      concessionStepIdr: summary.activePolicy.concessionStepIdr,
      selfDeliveryBonusIdr: summary.activePolicy.selfDeliveryBonusIdr,
    },
    quantityKg: normalized.quantityKg,
    remainingCapacityKg: summary.requirement.remainingKg,
    remainingBudgetIdr: summary.requirement.remainingBudgetIdr,
    transportMode: parsed.data.transportMode,
    farmerRequestedPriceIdr: parsed.data.farmerRequestedPriceIdr,
    negotiationRound: parsed.data.negotiationRound,
  });

  return { normalized, decision };
});

app.post('/twilio/voice', async (request, reply) => {
  if (!isValidTwilioRequest(request.url, request.body, request.headers['x-twilio-signature'])) {
    app.log.warn({ url: request.url }, 'Rejected Twilio Voice webhook with invalid signature');
    return reply.status(403).send({ error: 'Invalid Twilio signature.' });
  }

  const query = (request.query ?? {}) as { lang?: string };
  const body = (request.body ?? {}) as { From?: string; To?: string; Direction?: string };
  const direction = (body.Direction ?? '').toLowerCase();
  const counterpartyPhone = direction.startsWith('outbound') ? body.To : body.From;
  const lang = resolveLanguage(query.lang, counterpartyPhone);
  const voiceCfg = getTwilioVoiceConfig(lang);

  const wsUrl =
    PUBLIC_BASE_URL.replace(/^http/i, 'ws').replace(/\/$/, '') +
    `/ws/conversation-relay?lang=${lang}`;

  app.log.info(
    { lang, twilioLanguage: voiceCfg.twilioLanguage, direction: body.Direction ?? 'inbound' },
    'Serving Twilio ConversationRelay TwiML'
  );

  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${escapeXml(wsUrl)}"
      language="${voiceCfg.twilioLanguage}"
      ttsProvider="${voiceCfg.ttsProvider}"
      transcriptionProvider="${voiceCfg.transcriptionProvider}"
      speechModel="${voiceCfg.speechModel}"
      welcomeGreeting="${escapeXml(voiceCfg.welcomeGreeting)}"
      interruptible="true"
    />
  </Connect>
</Response>`;

  return reply.type('text/xml').send(twiml);
});

app.get('/ws/conversation-relay', { websocket: true }, (socket, request) => {
  const query = (request.query ?? {}) as { lang?: string };
  const sessionLang = resolveLanguage(query.lang);
  const voiceCfg = getTwilioVoiceConfig(sessionLang);

  let session: AgentSession | null = null;
  let activeCallSid: string | null = null;
  let activeAbort: AbortController | null = null;

  const safeSend = (payload: string) => {
    if (socket.readyState === 1) {
      socket.send(payload);
    }
  };

  app.log.info({ lang: sessionLang }, 'Conversation Relay WebSocket connected');

  socket.on('message', async (raw: { toString(): string }) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        callSid?: string;
        voicePrompt?: string;
        utteranceUntilInterrupt?: string;
      };

      if (msg.type === 'setup' && msg.callSid) {
        activeCallSid = msg.callSid;
        const callSessionId = await upsertCallSession(msg.callSid, 'ACTIVE');
        session = createAgentSession(msg.callSid, callSessionId, sessionLang);
        await preloadSessionContext(session);
        app.log.info(
          { callSid: msg.callSid, lang: sessionLang },
          'Twilio Conversation Relay session setup'
        );
        return;
      }

      if (msg.type === 'interrupt') {
        activeAbort?.abort();
        activeAbort = null;
        if (session) {
          markReadbackInterrupted(session);
        }
        app.log.info({ callSid: activeCallSid }, 'Caller interrupted agent response');
        return;
      }

      if (msg.type === 'prompt' && msg.voicePrompt) {
        if (!session) {
          const fallbackId = activeCallSid ?? `ws-${crypto.randomUUID().slice(0, 8)}`;
          session = createAgentSession(fallbackId, undefined, sessionLang);
        }

        activeAbort?.abort();
        const controller = new AbortController();
        activeAbort = controller;

        const { metrics } = await runAgentTurnStream(
          session,
          msg.voicePrompt,
          (token) => {
            if (!controller.signal.aborted && token) {
              safeSend(
                JSON.stringify({
                  type: 'text',
                  token,
                  last: false,
                })
              );
            }
          },
          controller.signal
        );

        if (!controller.signal.aborted) {
          safeSend(
            JSON.stringify({
              type: 'text',
              token: '',
              last: true,
            })
          );
          app.log.info(
            {
              callSid: activeCallSid,
              lang: sessionLang,
              firstTokenMs: metrics.firstTokenMs,
              llmMs: metrics.llmMs,
              toolMs: metrics.toolMs,
              totalMs: metrics.totalMs,
            },
            'Conversation Relay turn completed'
          );
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      app.log.error({ err, lang: sessionLang }, 'Failed to handle Conversation Relay message');
      safeSend(
        JSON.stringify({
          type: 'text',
          token: voiceCfg.errorReply,
          last: true,
        })
      );
    }
  });

  socket.on('close', () => {
    activeAbort?.abort();
    if (activeCallSid) {
      void endCallSession(activeCallSid, 'COMPLETED');
    }
    app.log.info({ callSid: activeCallSid }, 'Conversation Relay WebSocket closed');
  });
});

async function start() {
  // Serve built React dashboard in production when apps/web/dist exists
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith('/api/') ||
        request.url.startsWith('/twilio/') ||
        request.url.startsWith('/ws/') ||
        request.url === '/health'
      ) {
        return reply.status(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  await runMigrations();
  await app.listen({ port: PORT, host: HOST });

  // Automatically scrape public SISKAPERBAPO price table on boot (no API key required)
  void runMarketScrapeSync({
    url: process.env.MARKET_SCRAPE_URL ?? 'https://siskaperbapo.jatimprov.go.id/',
    sourceName:
      process.env.MARKET_SCRAPE_SOURCE ?? 'SISKAPERBAPO Pemprov Jawa Timur (Web Scraping)',
    marketLevel: 'RETAIL',
  })
    .then((res) => {
      if (res.ok) {
        app.log.info(
          { priceIdr: res.validated?.priceIdr, status: res.validated?.validationStatus },
          'Initial public web scrape succeeded'
        );
      } else {
        app.log.warn({ error: res.error }, 'Initial public web scrape failed, keeping last valid');
      }
    })
    .catch((err) => {
      app.log.warn({ err }, 'Initial public web scrape threw error');
    });
}

start().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
