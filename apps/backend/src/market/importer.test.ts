import { describe, expect, it } from 'vitest';
import {
  computeFreshnessStatus,
  extractAllCommoditiesFromPayload,
  extractCommodityFromPayload,
  extractPublishedDateFromHtml,
  parseIdrPrice,
  validateObservation,
} from './importer.js';

describe('Market Price Scraper & Validator (FR-01 / PRD Section 11)', () => {
  it('parses Indonesian Rupiah formats into integer IDR', () => {
    expect(parseIdrPrice('Rp 47.500')).toBe(47500);
    expect(parseIdrPrice('46,000')).toBe(46000);
    expect(parseIdrPrice(48200)).toBe(48200);
  });

  it('extracts published date from SISKAPERBAPO HTML and returns null when absent', () => {
    expect(
      extractPublishedDateFromHtml(`<script>var tanggal = $('#tanggal').val() || '2026-12-13';</script>`)
    ).toBe('2026-12-13');
    expect(extractPublishedDateFromHtml(`<p>Update harga 13 Desember 2026</p>`)).toBe('2026-12-13');
    expect(extractPublishedDateFromHtml(`<table><tr><td>Tomat</td><td>11.683</td></tr></table>`)).toBeNull();
  });

  it('computes freshness_status distinctly for FRESH, STALE, and UNKNOWN_DATE', () => {
    const refNow = Date.parse('2026-12-13T12:00:00Z');
    expect(computeFreshnessStatus('2026-12-13', 48, refNow)).toBe('FRESH');
    expect(computeFreshnessStatus('2026-12-09', 48, refNow)).toBe('STALE');
    expect(computeFreshnessStatus(null, 48, refNow)).toBe('UNKNOWN_DATE');
  });

  it('extracts Cabai Merah Keriting from Bapanas-style JSON payload with observed date', () => {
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
    });

    expect(obs).not.toBeNull();
    expect(obs?.commodityCode).toBe('CABAI_MERAH_KERITING');
    expect(obs?.priceIdr).toBe(47500);
    expect(obs?.observedDate).toBe('2026-12-13');
    expect(obs?.observedDateKnown).toBe(true);
  });

  it('extracts multiple vegetables from SISKAPERBAPO HTML table skipping dropdown options', () => {
    const html = `
      <script>var tanggal = $('#tanggal').val() || '2026-12-13';</script>
      <select>
        <option value="37">Cabe Merah Keriting / kg</option>
        <option value="44">Tomat / kg</option>
      </select>
      <table>
        <tr><td>24</td><td>Cabe Merah Keriting / kg</td><td>kg</td><td>53.037</td></tr>
        <tr><td>26</td><td>Cabe Rawit Merah / kg</td><td>kg</td><td>70.457</td></tr>
        <tr><td>27</td><td>Bawang Merah / kg</td><td>kg</td><td>30.387</td></tr>
        <tr><td>32</td><td>Kol/kubis (/kg)</td><td>kg</td><td>12.786</td></tr>
        <tr><td>33</td><td>Kentang / kg</td><td>kg</td><td>15.951</td></tr>
        <tr><td>34</td><td>Tomat / kg</td><td>kg</td><td>11.683</td></tr>
        <tr><td>35</td><td>Wortel / kg</td><td>kg</td><td>15.598</td></tr>
        <tr><td>36</td><td>Buncis / kg</td><td>kg</td><td>17.632</td></tr>
      </table>
    `;
    const all = extractAllCommoditiesFromPayload({
      payload: html,
      contentType: 'text/html',
      source: 'SISKAPERBAPO Pemprov Jawa Timur (Web Scraping)',
      sourceUrl: 'https://siskaperbapo.jatimprov.go.id/',
      regionCode: 'ID-DEMO-01',
      marketLevel: 'RETAIL',
    });

    expect(all.length).toBe(8);
    expect(all.every((x) => x.observedDate === '2026-12-13' && x.observedDateKnown)).toBe(true);
    expect(all.find((x) => x.commodityCode === 'CABAI_MERAH_KERITING')?.priceIdr).toBe(53037);
    expect(all.find((x) => x.commodityCode === 'TOMAT')?.priceIdr).toBe(11683);
  });

  it('flags observations with unknown source date as NEEDS_REVIEW instead of faking today', () => {
    const validated = validateObservation(
      {
        source: 'Situs Tanpa Tanggal',
        sourceUrl: 'https://example.go.id',
        observedDate: null,
        observedDateKnown: false,
        commodityCode: 'TOMAT',
        sourceCommodityName: 'Tomat',
        regionCode: 'ID-DEMO-01',
        marketLevel: 'RETAIL',
        unit: 'kg',
        priceIdr: 12000,
      },
      11683
    );

    expect(validated.validationStatus).toBe('NEEDS_REVIEW');
    expect(validated.validationReason).toContain('UNKNOWN');
  });

  it('quarantines zero/implausible prices and flags >40% jumps for review', () => {
    const base = {
      source: 'PIHPS',
      sourceUrl: 'https://www.bi.go.id/hargapangan',
      observedDate: '2026-12-13',
      observedDateKnown: true,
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
