import type { SemanticResolution, StorageAccessObservation } from '@slotscope/domain';

type ResolutionFields = Pick<SemanticResolution, 'status'> &
  Partial<Omit<SemanticResolution, 'accessId' | 'stepIndex' | 'kind' | 'status'>>;

/**
 * Fill in resolution identity and honest-empty defaults so call sites state
 * only the facts they actually decide. The defaults never claim anything.
 */
export function resolution(
  access: StorageAccessObservation,
  fields: ResolutionFields,
): SemanticResolution {
  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    label: null,
    decodedValues: [],
    reasoning: [],
    baseVariable: null,
    accessCostNote: null,
    migration: null,
    previousValueHex: null,
    ...fields,
  };
}
