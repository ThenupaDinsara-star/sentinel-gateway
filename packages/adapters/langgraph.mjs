/**
 * Thin MIT adapter for LangGraph pre-execution spend-cap gate node.
 */
export function createSentinelLangGraphNode(options = {}) {
  const baseUrl = String(options.baseUrl || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');
  const apiKey = options.apiKey || null;
  return async function sentinelGateNode(state) {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl}/api/v4/zk/verify-cap`, {
      method: 'POST',
      headers,
      body: JSON.stringify(state.blindProof),
    });
    const receipt = await res.json();
    return {
      ...state,
      sentinelStatus: res.status,
      sentinelCleared: res.ok && receipt.blindCleared === true,
      sentinelReceipt: receipt,
    };
  };
}
