export type MarketLevel = 'PRODUCER' | 'WHOLESALE' | 'RETAIL';
export type ValidationStatus = 'VALID' | 'NEEDS_REVIEW' | 'QUARANTINED' | 'DEMO';

export interface CommodityDefinition {
  code: string;
  standardName: string;
  aliases: string[];
  pattern: RegExp;
  minPlausibleIdr: number;
  maxPlausibleIdr: number;
}

export const SUPPORTED_COMMODITIES: CommodityDefinition[] = [
  {
    code: 'CABAI_MERAH_KERITING',
    standardName: 'Cabai Merah Keriting',
    aliases: ['cabai keriting', 'cabe merah keriting'],
    pattern: /cab(?:ai|e)\s+merah\s+keriting/i,
    minPlausibleIdr: 5000,
    maxPlausibleIdr: 250000,
  },
  {
    code: 'CABAI_RAWIT_MERAH',
    standardName: 'Cabai Rawit Merah',
    aliases: ['cabai rawit', 'cabe rawit merah', 'rawit merah'],
    pattern: /cab(?:ai|e)\s+rawit\s+merah/i,
    minPlausibleIdr: 5000,
    maxPlausibleIdr: 300000,
  },
  {
    code: 'BAWANG_MERAH',
    standardName: 'Bawang Merah',
    aliases: ['bawang merah', 'brambang'],
    pattern: /bawang\s+merah/i,
    minPlausibleIdr: 5000,
    maxPlausibleIdr: 150000,
  },
  {
    code: 'TOMAT',
    standardName: 'Tomat',
    aliases: ['tomat', 'tomat sayur', 'tomat merah'],
    pattern: /\btomat\b/i,
    minPlausibleIdr: 2000,
    maxPlausibleIdr: 80000,
  },
  {
    code: 'KENTANG',
    standardName: 'Kentang',
    aliases: ['kentang', 'kentang sayur'],
    pattern: /\bkentang\b/i,
    minPlausibleIdr: 3000,
    maxPlausibleIdr: 80000,
  },
  {
    code: 'WORTEL',
    standardName: 'Wortel',
    aliases: ['wortel'],
    pattern: /\bwortel\b/i,
    minPlausibleIdr: 2000,
    maxPlausibleIdr: 80000,
  },
  {
    code: 'KOL_KUBIS',
    standardName: 'Kol / Kubis',
    aliases: ['kol', 'kubis', 'kol/kubis'],
    pattern: /\bkol\s*\/\s*kubis\b|\bkubis\b/i,
    minPlausibleIdr: 2000,
    maxPlausibleIdr: 60000,
  },
  {
    code: 'BUNCIS',
    standardName: 'Buncis',
    aliases: ['buncis', 'kacang buncis'],
    pattern: /\bbuncis\b/i,
    minPlausibleIdr: 2000,
    maxPlausibleIdr: 80000,
  },
];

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
 * Validates a scraped or manually imported observation per PRD Section 11.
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

  const def = SUPPORTED_COMMODITIES.find((c) => c.code === obs.commodityCode);
  const minPrice = def?.minPlausibleIdr ?? 2000;
  const maxPrice = def?.maxPlausibleIdr ?? 500000;

  if (obs.priceIdr < minPrice || obs.priceIdr > maxPrice) {
    return {
      ...obs,
      validationStatus: 'QUARANTINED',
      validationReason: `Harga berada di luar rentang wajar komoditas (Rp ${minPrice.toLocaleString('id-ID')} sampai Rp ${maxPrice.toLocaleString('id-ID')}/kg).`,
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
 * Extracts all supported vegetable commodities from JSON or public HTML tables.
 */
export function extractAllCommoditiesFromPayload(input: {
  payload: string;
  contentType: string;
  source: string;
  sourceUrl: string;
  regionCode: string;
  marketLevel: MarketLevel;
  fallbackDate: string;
}): ParsedPriceObservation[] {
  const { payload, contentType, source, sourceUrl, regionCode, marketLevel, fallbackDate } = input;
  const foundByCode = new Map<string, ParsedPriceObservation>();

  // 1. Try JSON extraction
  if (
    contentType.includes('json') ||
    payload.trim().startsWith('{') ||
    payload.trim().startsWith('[')
  ) {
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
        const matched = SUPPORTED_COMMODITIES.find((c) => c.pattern.test(name));
        if (!matched || foundByCode.has(matched.code)) continue;

        const price = parseIdrPrice(
          rec.today ?? rec.harga ?? rec.price ?? rec.price_idr ?? rec.rata_rata
        );
        if (price !== null) {
          const observedDate =
            typeof rec.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.date)
              ? rec.date
              : fallbackDate;
          foundByCode.set(matched.code, {
            source,
            sourceUrl,
            observedDate,
            commodityCode: matched.code,
            sourceCommodityName: name.trim(),
            regionCode,
            marketLevel,
            unit: 'kg',
            priceIdr: price,
          });
        }
      }
      if (foundByCode.size > 0) {
        return Array.from(foundByCode.values());
      }
    } catch {
      // Fall through to HTML parsing
    }
  }

  // 2. Public HTML table extraction (strip scripts, styles, and <option> dropdown items)
  const plainText = payload
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<option[\s\S]*?<\/option>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  for (const def of SUPPORTED_COMMODITIES) {
    const globalPattern = new RegExp(def.pattern.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = globalPattern.exec(plainText)) !== null) {
      const windowText = plainText.slice(match.index, match.index + 120);
      const priceMatch = windowText.match(/(?:Rp\.?\s*)?(\d{1,3}[.,]\d{3})/i);
      if (priceMatch) {
        const price = parseIdrPrice(priceMatch[1]);
        if (price !== null && price >= def.minPlausibleIdr && price <= def.maxPlausibleIdr) {
          foundByCode.set(def.code, {
            source,
            sourceUrl,
            observedDate: fallbackDate,
            commodityCode: def.code,
            sourceCommodityName: match[0],
            regionCode,
            marketLevel,
            unit: 'kg',
            priceIdr: price,
          });
          break;
        }
      }
    }
  }

  return Array.from(foundByCode.values());
}

export function extractCommodityFromPayload(input: {
  payload: string;
  contentType: string;
  source: string;
  sourceUrl: string;
  regionCode: string;
  marketLevel: MarketLevel;
  fallbackDate: string;
}): ParsedPriceObservation | null {
  const all = extractAllCommoditiesFromPayload(input);
  return all.find((x) => x.commodityCode === 'CABAI_MERAH_KERITING') ?? all[0] ?? null;
}

export async function scrapeAllPublicPrices(input: {
  url: string;
  sourceName: string;
  regionCode: string;
  marketLevel: MarketLevel;
}): Promise<ParsedPriceObservation[]> {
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

  const extracted = extractAllCommoditiesFromPayload({
    payload,
    contentType,
    source: input.sourceName,
    sourceUrl: input.url,
    regionCode: input.regionCode,
    marketLevel: input.marketLevel,
    fallbackDate: today,
  });

  if (extracted.length === 0) {
    throw new Error(
      'Format halaman/JSON tidak memuat baris komoditas sayuran yang dapat dikenali.'
    );
  }

  return extracted;
}
