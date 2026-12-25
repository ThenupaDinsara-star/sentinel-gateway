export const RELEASE_TAG = 'v3.0.1' as const;
export const CONFIDENCE_THRESHOLD = 0.88 as const;

export type AuditPhase = 'IDLE' | 'RUNNING' | 'HALTED_APPROVAL' | 'SEALED';
export type GateStatus = 'UNEXECUTED' | 'RUNNING' | 'PASS' | 'HOLD';
export type VisionDocumentId = 'INV-005' | 'INV-AE-2026-00419';

export interface WorkbenchState {
  releaseTag: typeof RELEASE_TAG;
  auditRunId: string | null;
  auditStartedAt: string | null;
  auditCompletedAt: string | null;
  activeDocumentId: VisionDocumentId | null;
  locale: 'en' | 'ar';
  confidenceThreshold: typeof CONFIDENCE_THRESHOLD;
  gateStatuses: Record<'sanitize' | 'extract' | 'law' | 'verify' | 'seal', GateStatus>;
  ledgerCount: number;
  phase: AuditPhase;
}

export const INITIAL_WORKBENCH_STATE: WorkbenchState = {
  releaseTag: RELEASE_TAG,
  auditRunId: null,
  auditStartedAt: null,
  auditCompletedAt: null,
  activeDocumentId: 'INV-AE-2026-00419',
  locale: 'en',
  confidenceThreshold: CONFIDENCE_THRESHOLD,
  gateStatuses: {
    sanitize: 'UNEXECUTED',
    extract: 'UNEXECUTED',
    law: 'UNEXECUTED',
    verify: 'UNEXECUTED',
    seal: 'UNEXECUTED',
  },
  ledgerCount: 0,
  phase: 'IDLE',
};

export function confidenceStatus(confidence: number): 'PASS' | 'HOLD' | 'UNVERIFIED' {
  if (!Number.isFinite(confidence)) return 'UNVERIFIED';
  return confidence >= CONFIDENCE_THRESHOLD ? 'PASS' : 'HOLD';
}

export function hasExecutedAudit(state: WorkbenchState): boolean {
  return state.auditRunId !== null &&
    state.auditStartedAt !== null &&
    state.phase !== 'IDLE';
}

export function isTerminalProofAllowed(state: WorkbenchState): boolean {
  return hasExecutedAudit(state) &&
    state.phase === 'SEALED' &&
    state.gateStatuses.seal === 'PASS';
}

export type WorkbenchAction =
  | { type: 'SET_LOCALE'; locale: 'en' | 'ar' }
  | { type: 'SET_DOCUMENT'; documentId: VisionDocumentId }
  | { type: 'SET_LEDGER_COUNT'; count: number }
  | { type: 'SET_GATE_STATUS'; gate: keyof WorkbenchState['gateStatuses']; status: GateStatus }
  | { type: 'AUDIT_STARTED'; startedAt: string }
  | { type: 'AUDIT_HALTED'; completedAt: string }
  | { type: 'AUDIT_SEALED'; runId: string; completedAt: string };

export function workbenchReducer(
  state: WorkbenchState,
  action: WorkbenchAction
): WorkbenchState {
  switch (action.type) {
    case 'SET_LOCALE':
      return { ...state, locale: action.locale };
    case 'SET_DOCUMENT':
      return { ...state, activeDocumentId: action.documentId };
    case 'SET_LEDGER_COUNT':
      return {
        ...state,
        ledgerCount: Number.isFinite(action.count) ? Math.max(0, Math.floor(action.count)) : 0,
      };
    case 'SET_GATE_STATUS':
      if (state.phase !== 'RUNNING' || state.gateStatuses[action.gate] === action.status) return state;
      return {
        ...state,
        gateStatuses: { ...state.gateStatuses, [action.gate]: action.status },
      };
    case 'AUDIT_STARTED':
      if (state.phase === 'RUNNING') return state;
      return {
        ...state,
        auditRunId: null,
        auditStartedAt: action.startedAt,
        auditCompletedAt: null,
        gateStatuses: {
          sanitize: 'RUNNING',
          extract: 'RUNNING',
          law: 'RUNNING',
          verify: 'RUNNING',
          seal: 'RUNNING',
        },
        phase: 'RUNNING',
      };
    case 'AUDIT_HALTED':
      if (state.phase !== 'RUNNING') return state;
      return {
        ...state,
        auditCompletedAt: action.completedAt,
        gateStatuses: {
          ...state.gateStatuses,
          extract: 'HOLD',
          seal: 'UNEXECUTED',
        },
        phase: 'HALTED_APPROVAL',
      };
    case 'AUDIT_SEALED':
      if (state.phase !== 'RUNNING' || !action.runId.trim() || !state.auditStartedAt) return state;
      return {
        ...state,
        auditRunId: action.runId,
        auditCompletedAt: action.completedAt,
        gateStatuses: {
          sanitize: 'PASS',
          extract: 'PASS',
          law: 'PASS',
          verify: 'PASS',
          seal: 'PASS',
        },
        phase: 'SEALED',
      };
  }
}
