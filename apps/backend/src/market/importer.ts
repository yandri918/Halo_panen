export type MarketLevel = 'PRODUCER' | 'WHOLESALE' | 'RETAIL';
export type ValidationStatus = 'VALID' | 'NEEDS_REVIEW' | 'QUARANTINED' | 'DEMO';

export interface ParsedPriceObservation {
  source: string;
  sourceUrl: string;
  observedDate: string; // YYYY-MM-DD
  commodityCode: string;
  sourceCommodityName: string;
  regionCode: string;
  marketLevel: MarketLevel;
  unit: string;
  priceIdr: number;
}

export interface ValidatedObservation extends ParsedPriceObservation {
  validationStatus: ValidationStatus;
  validationReason?: string;
}

const COMMODITY_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  { code: 'CABAI_MERAH_KERITING', pattern: /cab(?:ai|e)\s+merah\s+keriting/i },
];

/**
 * Parses Indonesian currency strings like "Rp 45.500", "45,500", or numeric values into integer IDR.
 */
export function parseIdrPrice(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.round(raw);
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/rp/gi, '').replace(/\s+/g, '').replace(/[.,](?=\d{3}(?:\D|$))/g, '');
  const match = cleaned.match(/\d+/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? Math.round(value) : null;
}

/**
 * Validates a scraped or manually imported observation per PRD Section 11:
 * - Zero/negative or implausible prices (< Rp 2.000 or > Rp 500.000/kg for chili) are QUARANTINED
 * - Extreme jumps (> 40% vs previous valid price) are flagged NEEDS_REVIEW instead of silent overwrite
 */
export function validateObservation(
  obs: ParsedPriceObservation,
  previousValidPriceIdr?: number
): ValidatedObservation {
  if (!Number.isInteger(obs.priceIdr) || obs.priceIdr <= 0) {
    return {
      ...obs,
      validationStatus: 'QUARANTINED',
      validationReason: 'Harga nol atau negatif tidak dianggap valid secara otomatis.',
    };
  }

  if (obs.priceIdr < 2000 || obs.priceIdr > 500000) {
    return {
      ...obs,
      validationStatus: 'QUARANTINED',
      validationReason: 'Harga berada di luar rentang wajar komoditas (Rp 2.000 sampai Rp 500.000/kg).',
    };
  }

  if (previousValidPriceIdr && previousValidPriceIdr > 0) {
    const pctChange = Math.abs(obs.priceIdr - previousValidPriceIdr) / previousValidPriceIdr;
    if (pctChange > 0.4) {
      return {
        ...obs,
        validationStatus: 'NEEDS_REVIEW',
        validationReason: `Perubahan ekstrem (${Math.round(pctChange * 100)}%) dibanding observasi valid terakhir (Rp ${previousValidPriceIdr.toLocaleString('id-ID')}/kg).`,
      };
    }
  }

  return {
    ...obs,
    validationStatus: 'VALID',
  };
}

/**
 * Extracts Cabai Merah Keriting price from either JSON (Bapanas Panel Harga shape)
 * or public HTML tables containing commodity name + Rupiah price.
 */
export function extractCommodityFromPayload(input: {
  payload: string;
  contentType: string;
  source: string;
  sourceUrl: string;
  regionCode: string;
  marketLevel: MarketLevel;
  fallbackDate: string;
}): ParsedPriceObservation | null {
  const { payload, contentType, source, sourceUrl, regionCode, marketLevel, fallbackDate } = input;

  // 1. Try JSON extraction (e.g., Bapanas / Open Data JSON feeds)
  if (contentType.includes('json') || payload.trim().startsWith('{') || payload.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(payload) as unknown;
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { data?: unknown[] })?.data)
          ? (parsed as { data: unknown[] }).data
          : [];

      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rec = row as Record<string, unknown>;
        const name = String(
          rec.name ?? rec.komoditas ?? rec.commodity_name ?? rec.nama_komoditas ?? ''
        );
        const matched = COMMODITY_PATTERNS.find((c) => c.pattern.test(name));
        if (!matched) continue;

        const price = parseIdrPrice(
          rec.today ?? rec.harga ?? rec.price ?? rec.price_idr ?? rec.rata_rata
        );
        if (price !== null) {
          const observedDate =
            typeof rec.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.date)
              ? rec.date
              : fallbackDate;
          return {
            source,
            sourceUrl,
            observedDate,
            commodityCode: matched.code,
            sourceCommodityName: name.trim(),
            regionCode,
            marketLevel,
            unit: 'kg',
            priceIdr: price,
          };
        }
      }
    } catch {
      // Fall through to HTML parsing
    }
  }

  // 2. Public HTML extraction: strip scripts/styles/options and scan ALL matches near "Cabai/Cabe Merah Keriting"
  const plainText = payload
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<option[\s\S]*?<\/option>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  for (const { code, pattern } of COMMODITY_PATTERNS) {
    const globalPattern = new RegExp(pattern.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = globalPattern.exec(plainText)) !== null) {
      const windowText = plainText.slice(match.index, match.index + 160);
      const priceMatch = windowText.match(/(?:Rp\.?\s*)?(\d{2,3}[.,]\d{3})/i);
      if (priceMatch) {
        const price = parseIdrPrice(priceMatch[1]);
        if (price !== null && price >= 2000 && price <= 500000) {
          return {
            source,
            sourceUrl,
            observedDate: fallbackDate,
            commodityCode: code,
            sourceCommodityName: match[0],
            regionCode,
            marketLevel,
            unit: 'kg',
            priceIdr: price,
          };
        }
      }
    }
  }

  return null;
}

export async function scrapePublicPriceUrl(input: {
  url: string;
  sourceName: string;
  regionCode: string;
  marketLevel: MarketLevel;
}): Promise<ParsedPriceObservation> {
  const response = await fetch(input.url, {
    headers: {
      'User-Agent': 'HaloPanen-PriceImporter/1.0 (+https://halo-panen-app-production.up.railway.app)',
      Accept: 'application/json, text/html;q=0.9',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!response.ok) {
    throw new Error(`Sumber mengembalikan HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') ?? 'text/plain';
  const payload = await response.text();
  const today = new Date().toISOString().slice(0, 10);

  const extracted = extractCommodityFromPayload({
    payload,
    contentType,
    source: input.sourceName,
    sourceUrl: input.url,
    regionCode: input.regionCode,
    marketLevel: input.marketLevel,
    fallbackDate: today,
  });

  if (!extracted) {
    throw new Error(
      'Format halaman/JSON tidak memuat baris komoditas Cabai Merah Keriting yang dapat dikenali.'
    );
  }

  return extracted;
}
