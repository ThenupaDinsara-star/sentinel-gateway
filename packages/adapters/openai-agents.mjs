/**
 * Thin MIT adapter for OpenAI Agents SDK wrapping Sentinel Gateway blind cap verification.
 */
export function createSentinelOpenAiTool(options = {}) {
  const baseUrl = String(options.baseUrl || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');
  const apiKey = options.apiKey || null;
  return {
    type: 'function',
    name: 'sentinel_verify_zk_mandate',
    description: 'Verify a Ristretto255 ZK-blind spend-cap proof (0 bits leaked) with ML-DSA-65 receipt.',
    parameters: {
      type: 'object',
      required: ['commitment', 'orderAmount', 'unitScale', 'spendNonce', 'nullifier', 'proof'],
      properties: {
        commitment: { type: 'string' },
        orderAmount: { type: 'integer' },
        unitScale: { type: 'integer' },
        spendNonce: { type: 'string' },
        nullifier: { type: 'string' },
        proof: { type: 'object' },
      },
    },
    async execute(args) {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(`${baseUrl}/api/v4/zk/verify-cap`, {
        method: 'POST',
        headers,
        body: JSON.stringify(args),
      });
      return res.json();
    },
  };
}
