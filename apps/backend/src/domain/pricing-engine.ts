export type TransportMode = 'SELF_DELIVERY' | 'PICKUP';

export interface SuggestedMaxPriceInput {
  estimatedSellingPriceIdr: number;
  handlingCostIdr: number;
  transportCostIdr: number;
  shrinkagePercent: number; // e.g., 5 for 5%
  targetMarginIdr: number;
  roundingStepIdr?: number; // default 500 IDR
}

export interface SuggestedMaxPriceOutput {
  suggestedMaxPriceIdr: number;
  shrinkageReserveIdr: number;
  rawMaxPriceIdr: number;
}

export interface PurchasePolicyRule {
  policyVersion: number;
  initialPriceIdr: number;
  maxPriceIdr: number;
  concessionStepIdr: number;
  selfDeliveryBonusIdr: number;
}

export interface OfferCalculationInput {
  policy: PurchasePolicyRule;
  quantityKg: number;
  remainingCapacityKg: number;
  remainingBudgetIdr: number;
  transportMode: TransportMode;
  farmerRequestedPriceIdr?: number;
  negotiationRound?: number;
}

export type OfferDecision =
  | {
      outcome: 'OFFER_ALLOWED';
      offeredPricePerKgIdr: number;
      estimatedTotalIdr: number;
      policyVersion: number;
      quantityKg: number;
      requiresOperatorException: false;
    }
  | {
      outcome: 'VOLUME_EXCEEDS_REMAINING';
      maxAvailableKg: number;
      offeredPricePerKgIdr: number;
      policyVersion: number;
      requiresOperatorException: false;
    }
  | {
      outcome: 'EXCEPTION_REQUESTED';
      offeredPricePerKgIdr: number;
      requestedPricePerKgIdr: number;
      policyVersion: number;
      requiresOperatorException: true;
      reason: string;
    };

/**
 * Computes suggested maximum purchase price per kg (PRD Section 9.2).
 * All IDR outputs are integers; rounding always floors down to protect buyer margin.
 */
export function calculateSuggestedMaxPrice(input: SuggestedMaxPriceInput): SuggestedMaxPriceOutput {
  const roundingStep = input.roundingStepIdr ?? 500;
  if (roundingStep <= 0) {
    throw new Error('roundingStepIdr must be positive.');
  }

  const shrinkageReserveIdr = Math.ceil(
    (input.estimatedSellingPriceIdr * input.shrinkagePercent) / 100
  );

  const rawMaxPriceIdr =
    input.estimatedSellingPriceIdr -
    input.handlingCostIdr -
    input.transportCostIdr -
    shrinkageReserveIdr -
    input.targetMarginIdr;

  const floored = Math.floor(Math.max(0, rawMaxPriceIdr) / roundingStep) * roundingStep;

  return {
    suggestedMaxPriceIdr: floored,
    shrinkageReserveIdr,
    rawMaxPriceIdr,
  };
}

/**
 * Deterministic negotiation & pricing rule engine (PRD Section 9.3 & 9.4).
 * Never exposes internal maxPriceIdr or margin in the public decision object.
 */
export function evaluateOffer(input: OfferCalculationInput): OfferDecision {
  const { policy, quantityKg, remainingCapacityKg, remainingBudgetIdr, transportMode } = input;
  const round = Math.max(0, input.negotiationRound ?? 0);

  if (quantityKg <= 0) {
    throw new Error('quantityKg must be greater than zero.');
  }

  // Base offer starts from initialPriceIdr + self-delivery bonus (if applicable) + allowed concession steps
  const transportAdjustment = transportMode === 'SELF_DELIVERY' ? policy.selfDeliveryBonusIdr : 0;
  const stepAdjustment = round * policy.concessionStepIdr;
  const computedAllowedPrice = Math.min(
    policy.maxPriceIdr,
    policy.initialPriceIdr + transportAdjustment + stepAdjustment
  );

  // Check if farmer asked above policy ceiling -> route to EXCEPTION_REQUESTED without revealing ceiling
  if (
    input.farmerRequestedPriceIdr !== undefined &&
    input.farmerRequestedPriceIdr > policy.maxPriceIdr
  ) {
    return {
      outcome: 'EXCEPTION_REQUESTED',
      offeredPricePerKgIdr: computedAllowedPrice,
      requestedPricePerKgIdr: Math.round(input.farmerRequestedPriceIdr),
      policyVersion: policy.policyVersion,
      requiresOperatorException: true,
      reason: 'Permintaan harga melebihi batas kebijakan aktif dan memerlukan persetujuan operator.',
    };
  }

  // If farmer requested a price within policy bounds, counter up to the allowed price or accept farmer's lower price
  const finalPricePerKgIdr =
    input.farmerRequestedPriceIdr !== undefined
      ? Math.min(Math.round(input.farmerRequestedPriceIdr), computedAllowedPrice)
      : computedAllowedPrice;

  // Check remaining volume & budget constraints
  const maxByBudgetKg =
    finalPricePerKgIdr > 0 ? Math.floor((remainingBudgetIdr / finalPricePerKgIdr) * 1000) / 1000 : 0;
  const maxAvailableKg = Math.max(0, Math.min(remainingCapacityKg, maxByBudgetKg));

  if (quantityKg > maxAvailableKg) {
    return {
      outcome: 'VOLUME_EXCEEDS_REMAINING',
      maxAvailableKg,
      offeredPricePerKgIdr: finalPricePerKgIdr,
      policyVersion: policy.policyVersion,
      requiresOperatorException: false,
    };
  }

  const estimatedTotalIdr = Math.round(quantityKg * finalPricePerKgIdr);

  return {
    outcome: 'OFFER_ALLOWED',
    offeredPricePerKgIdr: finalPricePerKgIdr,
    estimatedTotalIdr,
    policyVersion: policy.policyVersion,
    quantityKg,
    requiresOperatorException: false,
  };
}
