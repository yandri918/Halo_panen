import { describe, expect, it } from 'vitest';
import {
  extractCommodityFromPayload,
  parseIdrPrice,
  validateObservation,
} from './importer.js';

describe('Market Price Scraper & Validator (FR-01 / PRD Section 11)', () => {
  it('parses Indonesian Rupiah formats into integer IDR', () => {
    expect(parseIdrPrice('Rp 47.500')).toBe(47500);
    expect(parseIdrPrice('46,000')).toBe(46000);
    expect(parseIdrPrice(48200)).toBe(48200);
  });

  it('extracts Cabai Merah Keriting from Bapanas-style JSON payload', () => {
    const payload = JSON.stringify({
      data: [
        { name: 'Beras Medium', today: 13500 },
        { name: 'Cabai Merah Keriting', today: 47500, date: '2026-12-13' },
      ],
    });
    const obs = extractCommodityFromPayload({
      payload,
      contentType: 'application/json',
      source: 'Panel Harga Pangan Bapanas',
      sourceUrl: 'https://panelharga.badanpangan.go.id/',
      regionCode: 'ID-DEMO-01',
      marketLevel: 'WHOLESALE',
      fallbackDate: '2026-12-13',
    });

    expect(obs).not.toBeNull();
    expect(obs?.commodityCode).toBe('CABAI_MERAH_KERITING');
    expect(obs?.priceIdr).toBe(47500);
  });

  it('extracts Cabai Merah Keriting from public HTML table', () => {
    const html = `<table><tr><td>Cabai Merah Keriting</td><td>Rp 49.000 / kg</td></tr></table>`;
    const obs = extractCommodityFromPayload({
      payload: html,
      contentType: 'text/html',
      source: 'Portal Harga Pasar Daerah',
      sourceUrl: 'https://example.go.id/harga',
      regionCode: 'ID-DEMO-01',
      marketLevel: 'WHOLESALE',
      fallbackDate: '2026-12-13',
    });

    expect(obs?.priceIdr).toBe(49000);
  });

  it('quarantines zero/implausible prices and flags >40% jumps for review', () => {
    const base = {
      source: 'PIHPS',
      sourceUrl: 'https://www.bi.go.id/hargapangan',
      observedDate: '2026-12-13',
      commodityCode: 'CABAI_MERAH_KERITING',
      sourceCommodityName: 'Cabai Merah Keriting',
      regionCode: 'ID-DEMO-01',
      marketLevel: 'WHOLESALE' as const,
      unit: 'kg',
    };

    expect(validateObservation({ ...base, priceIdr: 0 }, 46000).validationStatus).toBe(
      'QUARANTINED'
    );
    expect(validateObservation({ ...base, priceIdr: 80000 }, 46000).validationStatus).toBe(
      'NEEDS_REVIEW'
    );
    expect(validateObservation({ ...base, priceIdr: 48000 }, 46000).validationStatus).toBe('VALID');
  });
});
