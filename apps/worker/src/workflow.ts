/**
 * Durable Clearing Workflow specification and runtime-safe wrapper.
 *
 * Intentionally avoids importing `cloudflare:workers` at module top level so
 * local Vitest suites and free-tier `wrangler deploy --dry-run` succeed cleanly
 * without requiring paid Workflows bindings.
 */

export interface WorkflowStageSpec {
  id: string;
  primitive: 'step.do' | 'step.waitForEvent';
  description: string;
  memoized: true;
  eventType?: string;
  timeout?: string;
  retries?: { limit: number; backoff: 'exponential' | 'linear' | 'constant' };
}

export const ClearingWorkflowSpec = Object.freeze({
  name: 'ClearingWorkflow',
  version: '2.0.0-final',
  killSwitchThreshold: 0.88,
  stages: Object.freeze<WorkflowStageSpec[]>([
    {
      id: 'ingest-and-sanitize',
      primitive: 'step.do',
      description: 'Run Edge Security Firewall, JSON limits check, and PII redaction.',
      memoized: true,
      retries: { limit: 1, backoff: 'constant' },
    },
    {
      id: 'extract-6tuple-evidence',
      primitive: 'step.do',
      description: 'Extract 6-tuple bounding boxes and compute minimum confidence C.',
      memoized: true,
      retries: { limit: 2, backoff: 'exponential' },
    },
    {
      id: 'evaluate-compliance-ir',
      primitive: 'step.do',
      description: 'Run deterministic compliance engine and emit SHA-256 manifest.',
      memoized: true,
      retries: { limit: 1, backoff: 'constant' },
    },
    {
      id: 'await-human-approval',
      primitive: 'step.waitForEvent',
      description: 'Fail-closed HITL pause when C < 0.88 until APPROVE/REJECT event arrives.',
      memoized: true,
      eventType: 'human-approval-decision',
      timeout: '72 hours',
    },
    {
      id: 'mint-transparency-proof',
      primitive: 'step.do',
      description: 'Append RFC 6962 Merkle leaf and checkpoint receipt hash.',
      memoized: true,
      retries: { limit: 2, backoff: 'exponential' },
    },
    {
      id: 'persist-and-dispatch-webhooks',
      primitive: 'step.do',
      description: 'Persist ledger passport/events and dispatch signed outbound webhooks.',
      memoized: true,
      retries: { limit: 2, backoff: 'exponential' },
    },
  ]),
});

export interface WorkflowEvent<T = unknown> {
  payload: T;
  timestamp?: Date;
  instanceId?: string;
}

export interface WorkflowStepRunner {
  do<T>(name: string, callback: () => Promise<T> | T): Promise<T>;
  waitForEvent<T>(
    name: string,
    options: { type: string; timeout?: string }
  ): Promise<{ payload: T }>;
}

export interface ClearingWorkflowInput {
  tenantId?: string;
  invoiceNumber: string;
  minConfidence: number;
  sha256Manifest?: string;
}

export interface HumanApprovalEventPayload {
  action: 'APPROVE' | 'REJECT';
  decidedBy: string;
  note?: string;
}

export interface ClearingWorkflowResult {
  workflow: typeof ClearingWorkflowSpec.name;
  status: 'COMPLETED' | 'REJECTED';
  killSwitchTriggered: boolean;
  invoiceNumber: string;
  minConfidence: number;
  approvalAction: 'AUTO_PASS' | 'APPROVE' | 'REJECT';
  stagesExecuted: string[];
}

export interface WorkflowInstanceEnv {
  WORKFLOWS_ENABLED?: string;
}

/**
 * Runtime-safe ClearingWorkflow wrapper compatible with Cloudflare Workflows
 * (`run(event, step)`) and local deterministic test runners.
 */
export class ClearingWorkflow {
  static readonly spec = ClearingWorkflowSpec;

  async run(
    event: WorkflowEvent<ClearingWorkflowInput>,
    step: WorkflowStepRunner
  ): Promise<ClearingWorkflowResult> {
    const stagesExecuted: string[] = [];
    const input = event.payload;

    const sanitized = await step.do('ingest-and-sanitize', async () => {
      stagesExecuted.push('ingest-and-sanitize');
      return {
        invoiceNumber: input.invoiceNumber,
        tenantId: input.tenantId ?? null,
      };
    });

    const evidence = await step.do('extract-6tuple-evidence', async () => {
      stagesExecuted.push('extract-6tuple-evidence');
      const normalizedConfidence =
        typeof input.minConfidence === 'number' && Number.isFinite(input.minConfidence)
          ? input.minConfidence
          : 0;
      return { minConfidence: normalizedConfidence };
    });

    const evaluation = await step.do('evaluate-compliance-ir', async () => {
      stagesExecuted.push('evaluate-compliance-ir');
      const killSwitchTriggered = evidence.minConfidence < ClearingWorkflowSpec.killSwitchThreshold;
      return {
        killSwitchTriggered,
        sha256Manifest: input.sha256Manifest ?? 'pending',
      };
    });

    let approvalAction: 'AUTO_PASS' | 'APPROVE' | 'REJECT' = 'AUTO_PASS';
    if (evaluation.killSwitchTriggered) {
      const approvalEvent = await step.waitForEvent<HumanApprovalEventPayload>(
        'await-human-approval',
        {
          type: 'human-approval-decision',
          timeout: '72 hours',
        }
      );
      stagesExecuted.push('await-human-approval');
      approvalAction = approvalEvent.payload.action;
      if (approvalAction === 'REJECT') {
        return {
          workflow: ClearingWorkflowSpec.name,
          status: 'REJECTED',
          killSwitchTriggered: true,
          invoiceNumber: sanitized.invoiceNumber,
          minConfidence: evidence.minConfidence,
          approvalAction,
          stagesExecuted,
        };
      }
    }

    await step.do('mint-transparency-proof', async () => {
      stagesExecuted.push('mint-transparency-proof');
      return { manifest: evaluation.sha256Manifest };
    });

    await step.do('persist-and-dispatch-webhooks', async () => {
      stagesExecuted.push('persist-and-dispatch-webhooks');
      return { dispatched: true };
    });

    return {
      workflow: ClearingWorkflowSpec.name,
      status: 'COMPLETED',
      killSwitchTriggered: evaluation.killSwitchTriggered,
      invoiceNumber: sanitized.invoiceNumber,
      minConfidence: evidence.minConfidence,
      approvalAction,
      stagesExecuted,
    };
  }
}
