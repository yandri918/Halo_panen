import { describe, expect, it } from 'vitest';
import { normalizeWeightUnit } from './unit-normalization.js';
import { calculateSuggestedMaxPrice, evaluateOffer } from './pricing-engine.js';

describe('Unit Normalization (FR-05)', () => {
  it('converts kuintal to kilograms deterministically', () => {
    const result = normalizeWeightUnit(2, 'kuintal');
    expect(result).toEqual({
      status: 'RESOLVED',
      quantityKg: 200,
      originalValue: 2,
      originalUnit: 'kuintal',
    });
  });

  it('requires clarification for ambiguous container units like karung', () => {
    const result = normalizeWeightUnit(3, 'karung');
    expect(result.status).toBe('NEEDS_CLARIFICATION');
    if (result.status === 'NEEDS_CLARIFICATION') {
      expect(result.clarificationPromptId).toContain('karung');
    }
  });
});

describe('Pricing & Negotiation Rule Engine (PRD Section 9)', () => {
  const samplePolicy = {
    policyVersion: 1,
    initialPriceIdr: 36000,
    maxPriceIdr: 40000,
    concessionStepIdr: 1000,
    selfDeliveryBonusIdr: 1500,
  };

  it('calculates suggested max price as floored integer IDR', () => {
    const res = calculateSuggestedMaxPrice({
      estimatedSellingPriceIdr: 48000,
      handlingCostIdr: 1500,
      transportCostIdr: 2000,
      shrinkagePercent: 5, // 2400
      targetMarginIdr: 2000,
      roundingStepIdr: 500,
    });
    // 48000 - 1500 - 2000 - 2400 - 2000 = 40100 -> floored to 40000
    expect(res.shrinkageReserveIdr).toBe(2400);
    expect(res.suggestedMaxPriceIdr).toBe(40000);
  });

  it('starts at initial price for pickup on round 0', () => {
    const res = evaluateOffer({
      policy: samplePolicy,
      quantityKg: 150,
      remainingCapacityKg: 300,
      remainingBudgetIdr: 15_000_000,
      transportMode: 'PICKUP',
    });

    expect(res).toEqual({
      outcome: 'OFFER_ALLOWED',
      offeredPricePerKgIdr: 36000,
      estimatedTotalIdr: 5_400_000,
      policyVersion: 1,
      quantityKg: 150,
      requiresOperatorException: false,
    });
  });

  it('applies self-delivery bonus without exceeding max price', () => {
    const res = evaluateOffer({
      policy: samplePolicy,
      quantityKg: 100,
      remainingCapacityKg: 300,
      remainingBudgetIdr: 15_000_000,
      transportMode: 'SELF_DELIVERY',
      negotiationRound: 1,
    });

    expect(res.outcome).toBe('OFFER_ALLOWED');
    if (res.outcome === 'OFFER_ALLOWED') {
      // 36000 + 1500 + 1000 = 38500
      expect(res.offeredPricePerKgIdr).toBe(38500);
    }
  });

  it('routes requests above policy ceiling to EXCEPTION_REQUESTED without leaking maxPriceIdr', () => {
    const res = evaluateOffer({
      policy: samplePolicy,
      quantityKg: 100,
      remainingCapacityKg: 300,
      remainingBudgetIdr: 15_000_000,
      transportMode: 'SELF_DELIVERY',
      farmerRequestedPriceIdr: 43000,
    });

    expect(res.outcome).toBe('EXCEPTION_REQUESTED');
    expect(res.requiresOperatorException).toBe(true);
    expect(JSON.stringify(res)).not.toContain('40000');
  });

  it('asks for volume substitution when farmer offers more than remaining capacity', () => {
    const res = evaluateOffer({
      policy: samplePolicy,
      quantityKg: 250,
      remainingCapacityKg: 120,
      remainingBudgetIdr: 15_000_000,
      transportMode: 'PICKUP',
    });

    expect(res.outcome).toBe('VOLUME_EXCEEDS_REMAINING');
    if (res.outcome === 'VOLUME_EXCEEDS_REMAINING') {
      expect(res.maxAvailableKg).toBe(120);
    }
  });
});
