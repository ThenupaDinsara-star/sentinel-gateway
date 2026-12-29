import { useEffect, useRef, useState } from 'react';

export type WebMcpStatus = 'active' | 'standby' | 'error';

export interface WebMcpToolHandlers {
  onGetLedgerHead: () => Promise<unknown>;
  onInspectLedgerEntry: (leafIndex: number) => Promise<unknown>;
  onVerifyZkMandate: (payload: {
    commitment: string;
    orderAmount: number;
    unitScale: number;
    spendNonce: string;
    nullifier: string;
    proof: Record<string, unknown>;
  }) => Promise<unknown>;
}

interface ModelContextToolDef {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean };
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

interface ModelContextLike {
  registerTool?: (tool: ModelContextToolDef, options?: { signal?: AbortSignal }) => Promise<void> | void;
}

export function useSentinelWebMcp(handlers: WebMcpToolHandlers): {
  status: WebMcpStatus;
  toolCount: number;
} {
  const [status, setStatus] = useState<WebMcpStatus>('standby');
  const [toolCount, setToolCount] = useState(0);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const doc =
      typeof document !== 'undefined'
        ? (document as Document & { modelContext?: ModelContextLike })
        : undefined;
    const mc = doc?.modelContext;
    if (!mc || typeof mc.registerTool !== 'function') {
      setStatus('standby');
      setToolCount(0);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const tools: ModelContextToolDef[] = [
      {
        name: 'sentinel_get_ledger_head',
        description: 'Fetch the linearizable SQLite SCITT transparency log head signed by ML-DSA-65.',
        annotations: { readOnlyHint: true },
        execute: async () => handlersRef.current.onGetLedgerHead(),
      },
      {
        name: 'sentinel_inspect_ledger_entry',
        description: 'Inspect a specific hash-chained entry in the global Sentinel transparency log.',
        inputSchema: {
          type: 'object',
          properties: {
            leafIndex: { type: 'integer', minimum: 0 },
          },
          required: ['leafIndex'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        execute: async (args) => {
          const leafIndex = args?.leafIndex;
          if (typeof leafIndex !== 'number' || !Number.isInteger(leafIndex) || leafIndex < 0) {
            throw new Error('leafIndex must be an integer >= 0');
          }
          return handlersRef.current.onInspectLedgerEntry(leafIndex);
        },
      },
      {
        name: 'sentinel_verify_zk_mandate',
        description: 'Verify a 12-bit Ristretto255 Pedersen + CDS94 blind cap mandate without revealing secretMaxCap.',
        inputSchema: {
          type: 'object',
          properties: {
            commitment: { type: 'string' },
            orderAmount: { type: 'integer', minimum: 0 },
            unitScale: { type: 'integer', minimum: 1 },
            spendNonce: { type: 'string' },
            nullifier: { type: 'string' },
            proof: { type: 'object' },
          },
          required: ['commitment', 'orderAmount', 'spendNonce', 'nullifier', 'proof'],
          additionalProperties: false,
        },
        annotations: { consequentialHint: true },
        execute: async (args) => {
          const commitment = args?.commitment;
          const orderAmount = args?.orderAmount;
          const unitScale = args?.unitScale === undefined ? 100 : args.unitScale;
          const spendNonce = args?.spendNonce;
          const nullifier = args?.nullifier;
          const proof = args?.proof;
          if (
            typeof commitment !== 'string' ||
            commitment.length < 64 ||
            typeof orderAmount !== 'number' ||
            !Number.isInteger(orderAmount) ||
            orderAmount < 0 ||
            typeof unitScale !== 'number' ||
            !Number.isInteger(unitScale) ||
            unitScale < 1 ||
            typeof spendNonce !== 'string' ||
            !spendNonce.trim() ||
            typeof nullifier !== 'string' ||
            !/^[0-9a-fA-F]{64}$/.test(nullifier) ||
            !proof ||
            typeof proof !== 'object' ||
            Array.isArray(proof)
          ) {
            throw new Error('Invalid blind ZK mandate arguments');
          }
          return handlersRef.current.onVerifyZkMandate({
            commitment,
            orderAmount,
            unitScale,
            spendNonce: spendNonce.trim(),
            nullifier,
            proof: proof as Record<string, unknown>,
          });
        },
      },
    ];

    Promise.all(
      tools.map((tool) => Promise.resolve(mc.registerTool!(tool, { signal: controller.signal })))
    )
      .then(() => {
        if (!cancelled) {
          setStatus('active');
          setToolCount(tools.length);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
          setToolCount(0);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  return { status, toolCount };
}
