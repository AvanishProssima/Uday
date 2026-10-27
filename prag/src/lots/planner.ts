import { z } from "zod";

import { Err, Ok, type Result } from "../shared/result.js";

/**
 * The lot planner (ticket #347): pure functions, no IO, no LLM.
 *
 * Quantities are always in RMPU units. A project's rmpuType fixes how many
 * RMPUs one set contains (Type 1 = 2 RMPUs/set, Type 2 = 1 RMPU/set) — set
 * conversions exist for display and for PO quantities stated in sets.
 *
 * Conservation invariant: a lot plan must sum to the PO quantity AS AMENDED.
 * Violations return a structured error, never a plan.
 *
 * rePlan contract: `currentLots` must contain only LIVE lots — the caller
 * filters out cancelled rows (the T8 executor query carries
 * `status <> 'cancelled'`); a cancelled row occupying a pairing slot would
 * shift every later pairing.
 */

export const RMPU_TYPE = z.union([z.literal(1), z.literal(2)]);
export type RmpuType = z.infer<typeof RMPU_TYPE>;

export const RMPUS_PER_SET: Record<RmpuType, number> = { 1: 2, 2: 1 };

export type LotSpec = {
  seq: number;
  quantityRmpu: number;
  startDate?: string;
  endDate?: string;
};

export type Phase = {
  quantityRmpu: number;
  startDate?: string;
  endDate?: string;
};

export type PlannerError = {
  code: "empty_phases" | "non_positive_quantity" | "conservation_violation";
  message: string;
  detail?: Record<string, unknown>;
};

export type Plan = {
  lots: LotSpec[];
  totalQuantityRmpu: number;
};

/** Type 1 = 2 RMPUs per set, Type 2 = 1. */
export function rmpusPerSet(rmpuType: RmpuType): number {
  return RMPUS_PER_SET[rmpuType];
}

export function setsToRmpu(sets: number, rmpuType: RmpuType): number {
  return sets * rmpusPerSet(rmpuType);
}

export function rmpuToSets(
  quantityRmpu: number,
  rmpuType: RmpuType
): number | null {
  const perSet = rmpusPerSet(rmpuType);
  return quantityRmpu % perSet === 0 ? quantityRmpu / perSet : null;
}

function validatePhaseQuantities(phases: Phase[]): PlannerError | null {
  if (phases.length === 0) {
    return {
      code: "empty_phases",
      message: "a delivery schedule needs at least one phase",
    };
  }
  for (const phase of phases) {
    if (!Number.isInteger(phase.quantityRmpu) || phase.quantityRmpu <= 0) {
      return {
        code: "non_positive_quantity",
        message: `phase quantity must be a positive integer, got ${String(phase.quantityRmpu)}`,
      };
    }
  }
  return null;
}

/** Builds the initial lot plan from a PO's delivery phases: seq 1..n in
 * phase order. The schedule must conserve the PO quantity. */
export function planFromPhases(
  totalQuantityRmpu: number,
  phases: Phase[]
): Result<Plan, PlannerError> {
  const phaseError = validatePhaseQuantities(phases);
  if (phaseError !== null) {
    return new Err(phaseError);
  }
  const phaseTotal = phases.reduce((sum, phase) => sum + phase.quantityRmpu, 0);
  if (phaseTotal !== totalQuantityRmpu) {
    return new Err({
      code: "conservation_violation",
      message: `phases sum to ${String(phaseTotal)} RMPUs but the PO quantity is ${String(totalQuantityRmpu)}`,
      detail: { phaseTotal, totalQuantityRmpu },
    });
  }
  return new Ok({
    totalQuantityRmpu,
    lots: phases.map((phase, index) => ({
      seq: index + 1,
      quantityRmpu: phase.quantityRmpu,
      startDate: phase.startDate,
      endDate: phase.endDate,
    })),
  });
}

export type CurrentLot = LotSpec & { lotId: number };

export type PlanEdit =
  | {
      op: "update";
      lotId: number;
      seq: number;
      changes: {
        quantityRmpu?: number;
        startDate?: string | null;
        endDate?: string | null;
      };
    }
  | { op: "create"; spec: LotSpec }
  | { op: "cancel"; lotId: number; seq: number };

export type ReplanOutcome = {
  editScript: PlanEdit[];
  targetTotalQuantityRmpu: number;
};

/**
 * Diffs current lots against the MA-implied target phases and produces the
 * minimal edit script the Executor proposes (update_lot / create_lot /
 * cancel). Target phase i pairs with seq i+1 BY SEQ VALUE — never by array
 * position, so gappy seqs (a cancelled lot between two live ones) cannot
 * corrupt the pairing. Target phases with no live lot at their seq create a
 * lot; live lots with no target phase cancel.
 */
export function rePlan(
  currentLots: CurrentLot[],
  targetPhases: Phase[],
  amendedTotalQuantityRmpu: number
): Result<ReplanOutcome, PlannerError> {
  const phaseError = validatePhaseQuantities(targetPhases);
  if (phaseError !== null) {
    return new Err(phaseError);
  }
  const targetTotal = targetPhases.reduce(
    (sum, phase) => sum + phase.quantityRmpu,
    0
  );
  if (targetTotal !== amendedTotalQuantityRmpu) {
    return new Err({
      code: "conservation_violation",
      message: `MA phases sum to ${String(targetTotal)} RMPUs but the amended PO quantity is ${String(amendedTotalQuantityRmpu)}`,
      detail: { targetTotal, amendedTotalQuantityRmpu },
    });
  }

  const currentBySeq = new Map(
    [...currentLots].sort((a, b) => a.seq - b.seq).map((lot) => [lot.seq, lot])
  );

  const editScript: PlanEdit[] = [];
  const pairedSeqs = new Set<number>();

  targetPhases.forEach((target, index) => {
    const seq = index + 1;
    const current = currentBySeq.get(seq);
    if (current === undefined) {
      editScript.push({
        op: "create",
        spec: {
          seq,
          quantityRmpu: target.quantityRmpu,
          startDate: target.startDate,
          endDate: target.endDate,
        },
      });
      return;
    }
    pairedSeqs.add(seq);
    const changes: {
      quantityRmpu?: number;
      startDate?: string | null;
      endDate?: string | null;
    } = {};
    if (current.quantityRmpu !== target.quantityRmpu) {
      changes.quantityRmpu = target.quantityRmpu;
    }
    if (current.startDate !== target.startDate) {
      changes.startDate = target.startDate ?? null;
    }
    if (current.endDate !== target.endDate) {
      changes.endDate = target.endDate ?? null;
    }
    if (Object.keys(changes).length > 0) {
      editScript.push({
        op: "update",
        lotId: current.lotId,
        seq,
        changes,
      });
    }
  });

  // Live lots whose seq has no target phase: the MA reduced delivery to
  // fewer phases.
  for (const lot of currentBySeq.values()) {
    if (!pairedSeqs.has(lot.seq)) {
      editScript.push({ op: "cancel", lotId: lot.lotId, seq: lot.seq });
    }
  }

  return new Ok({ editScript, targetTotalQuantityRmpu: targetTotal });
}

/** Consumed by the T8 executor wiring (the MA flow) — staged here because the
 * planner defines the CurrentLot shape it validates. */
export const CurrentLotSchema = z.object({
  lotId: z.number().int().positive(),
  seq: z.number().int().positive(),
  quantityRmpu: z.number().int().positive(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});
