export type NormalizedUnitResult =
  | {
      status: 'RESOLVED';
      quantityKg: number;
      originalValue: number;
      originalUnit: string;
    }
  | {
      status: 'NEEDS_CLARIFICATION';
      originalValue: number;
      originalUnit: string;
      clarificationPromptId: string;
    };

const EXACT_KG_MULTIPLIERS: Record<string, number> = {
  kg: 1,
  kilo: 1,
  kilogram: 1,
  kuintal: 100,
  kwintal: 100,
  kw: 100,
  ton: 1000,
  ons: 0.1,
  gram: 0.001,
  gr: 0.001,
  g: 0.001,
};

const AMBIGUOUS_CONTAINER_UNITS = new Set([
  'karung',
  'sak',
  'peti',
  'keranjang',
  'krat',
  'ikat',
  'bakul',
]);

/**
 * Normalizes Indonesian agricultural weight expressions into kilograms (FR-05).
 * Ambiguous container units (karung, peti, etc.) always require explicit weight clarification.
 */
export function normalizeWeightUnit(value: number, rawUnit: string): NormalizedUnitResult {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Quantity must be a positive number.');
  }

  const unit = rawUnit.trim().toLowerCase();

  const multiplier = EXACT_KG_MULTIPLIERS[unit];
  if (multiplier !== undefined) {
    // Round to 3 decimal places (gram precision) to avoid floating-point artifacts
    const quantityKg = Math.round(value * multiplier * 1000) / 1000;
    return {
      status: 'RESOLVED',
      quantityKg,
      originalValue: value,
      originalUnit: unit,
    };
  }

  if (AMBIGUOUS_CONTAINER_UNITS.has(unit)) {
    return {
      status: 'NEEDS_CLARIFICATION',
      originalValue: value,
      originalUnit: unit,
      clarificationPromptId: `Kira-kira satu ${unit} beratnya berapa kilogram?`,
    };
  }

  return {
    status: 'NEEDS_CLARIFICATION',
    originalValue: value,
    originalUnit: unit,
    clarificationPromptId: `Untuk satuan "${rawUnit.trim()}", kira-kira total beratnya berapa kilogram?`,
  };
}
