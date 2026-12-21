import { describe, it, expect } from 'vitest';
import {
  bytesToHex,
  canonicalizeJcs,
  compareUtf16CodeUnits,
  constantTimeEqualHex,
  hexToBytes,
  jcsBytes,
  jcsSha256Hex,
  sha256Bytes,
  sha256HexBytes,
} from '../jcs';
import {
  canonicalizePolicyIr,
  compilePolicyIrBundle,
  extractPolicyIrSnapshot,
  hashPolicyIr,
  type PolicyPack,
  type PolicyRule,
} from '../ir';
import {
  composePolicyPacks,
  evaluatePolicyPack,
  resolveRuleDependencies,
} from '../solver';

function makeRule(
  ruleId: string,
  overrides: Partial<PolicyRule<Record<string, unknown>>> = {}
): PolicyRule<Record<string, unknown>> {
  return {
    ruleId,
    clause: `CLAUSE-${ruleId}`,
    title: `Rule ${ruleId}`,
    severity: 'HIGH',
    category: 'test',
    description: `Deterministic test rule ${ruleId}`,
    evaluate: () => ({ status: 'PASS' }),
    ...overrides,
  };
}

function makePack(
  id: PolicyPack<Record<string, unknown>>['id'],
  rules: PolicyRule<Record<string, unknown>>[],
  overrides: Partial<PolicyPack<Record<string, unknown>>> = {}
): PolicyPack<Record<string, unknown>> {
  return {
    id,
    name: `Pack ${id}`,
    version: '2.0.0',
    authority: 'Sentinel Test Authority',
    effectiveDate: '2026-12-21',
    defaultCurrency: 'AED',
    disclaimer: 'Test disclaimer only.',
    rules,
    ...overrides,
  };
}

describe('RFC 8785 JCS (packages/core/src/jcs.ts)', () => {
  it('orders object keys by UTF-16 code units (including non-ASCII and surrogate pairs)', () => {
    // RFC 8785 §3.2.3 test vector keys:
    // "\r" (0x000D) < "1" (0x0031) < "\u0080" (0x0080) < "\u00f6" (0x00F6)
    // < "\u20ac" (0x20AC) < "\uD83D\uDE00" (0xD83D, U+1F600) < "\ufb33" (0xFB33)
    // Note: in Unicode code-point order U+1F600 > U+FB33, so UTF-16 order is critical.
    const input: Record<string, string> = {
      '\ufb33': 'hebrew',
      '\u20ac': 'euro',
      '\uD83D\uDE00': 'emoji',
      '1': 'one',
      '\r': 'cr',
      '\u00f6': 'ö',
      '\u0080': 'ctrl',
      a: 'lower-a',
      Z: 'upper-z',
    };

    const canonical = canonicalizeJcs(input);
    const expectedOrder = [
      '\r',
      '1',
      'Z',
      'a',
      '\u0080',
      '\u00f6',
      '\u20ac',
      '\uD83D\uDE00',
      '\ufb33',
    ];
    let lastPos = -1;
    for (const key of expectedOrder) {
      const token = `${JSON.stringify(key)}:`;
      const pos = canonical.indexOf(token);
      expect(pos).toBeGreaterThan(lastPos);
      lastPos = pos;
    }

    expect(compareUtf16CodeUnits('\uD83D\uDE00', '\ufb33')).toBeLessThan(0);
    expect(compareUtf16CodeUnits('Z', 'a')).toBeLessThan(0);
    expect(compareUtf16CodeUnits('a', 'ab')).toBeLessThan(0);
    expect(compareUtf16CodeUnits('same', 'same')).toBe(0);
  });

  it('normalizes -0 to 0 and serializes nested numbers per ECMAScript rules', () => {
    expect(canonicalizeJcs(-0)).toBe('0');
    expect(canonicalizeJcs({ a: -0, b: [0, -0, 1.0, 1e-6, 1e21] })).toBe(
      '{"a":0,"b":[0,0,1,0.000001,1e+21]}'
    );
  });

  it('handles nested arrays/objects, omits undefined/fn/symbol in objects, uses null in arrays', () => {
    const payload = {
      z: undefined,
      b: [1, undefined, () => 'x', Symbol('s'), null, { d: 2, a: 1, u: undefined }],
      a: true,
      fn: () => 'drop',
      sym: Symbol('drop'),
      n: null,
    };

    expect(canonicalizeJcs(payload)).toBe(
      '{"a":true,"b":[1,null,null,null,null,{"a":1,"d":2}],"n":null}'
    );
    expect(canonicalizeJcs(undefined)).toBe('null');
    expect(canonicalizeJcs(null)).toBe('null');
  });

  it('supports toJSON() objects and rejects non-finite numbers and bigint values', () => {
    const withToJson = {
      b: { toJSON: () => ({ z: 2, a: 1 }) },
      a: 'ok',
    };
    expect(canonicalizeJcs(withToJson)).toBe('{"a":"ok","b":{"a":1,"z":2}}');

    expect(() => canonicalizeJcs(NaN)).toThrow(TypeError);
    expect(() => canonicalizeJcs(Infinity)).toThrow(TypeError);
    expect(() => canonicalizeJcs(-Infinity)).toThrow(TypeError);
    expect(() => canonicalizeJcs({ x: NaN })).toThrow(TypeError);
    expect(() => canonicalizeJcs([Infinity])).toThrow(TypeError);
    expect(() => canonicalizeJcs(42n)).toThrow(TypeError);
    expect(() => canonicalizeJcs(() => 1)).toThrow(TypeError);
    expect(() => canonicalizeJcs(Symbol('top'))).toThrow(TypeError);
  });

  it('enforces maxDepth and maxBytes guards', () => {
    expect(canonicalizeJcs({ a: { b: 1 } }, { maxDepth: 2 })).toBe('{"a":{"b":1}}');
    expect(() => canonicalizeJcs({ a: { b: 1 } }, { maxDepth: 1 })).toThrow(RangeError);
    expect(() => canonicalizeJcs([[[1]]], { maxDepth: 2 })).toThrow(RangeError);

    expect(canonicalizeJcs({ a: '1234' }, { maxBytes: 12 })).toBe('{"a":"1234"}');
    expect(() => canonicalizeJcs({ a: '12345' }, { maxBytes: 12 })).toThrow(RangeError);
  });

  it('computes NIST SHA-256 vectors for empty and "abc" and deterministic jcsSha256Hex', async () => {
    const encoder = new TextEncoder();
    const emptyDigest = await sha256HexBytes(encoder.encode(''));
    expect(emptyDigest).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');

    const abcDigest = await sha256HexBytes(encoder.encode('abc'));
    expect(abcDigest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const rawBytes = await sha256Bytes(encoder.encode('abc'));
    expect(bytesToHex(rawBytes)).toBe(abcDigest);
    expect(bytesToHex(hexToBytes(abcDigest.toUpperCase()))).toBe(abcDigest);
    expect(() => hexToBytes('xyz')).toThrow(TypeError);
    expect(() => hexToBytes('abc')).toThrow(TypeError);

    const h1 = await jcsSha256Hex({ b: 2, a: { y: -0, x: [1, undefined] } });
    const h2 = await jcsSha256Hex({ a: { x: [1, undefined], y: 0 }, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toBe(await sha256HexBytes(jcsBytes({ a: { x: [1, null], y: 0 }, b: 2 })));
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('compares hex digests with constantTimeEqualHex', () => {
    const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(constantTimeEqualHex(digest, digest)).toBe(true);
    expect(constantTimeEqualHex(`  ${digest.toUpperCase()}  `, digest)).toBe(true);
    expect(
      constantTimeEqualHex(
        digest,
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ae'
      )
    ).toBe(false);
    expect(constantTimeEqualHex(digest, digest.slice(0, 62))).toBe(false);
    expect(constantTimeEqualHex('', '')).toBe(false);
    expect(constantTimeEqualHex('   ', '   ')).toBe(false);
  });
});

describe('Policy IR (packages/core/src/ir.ts)', () => {
  it('extractPolicyIrSnapshot sorts rules & dependsOn, strips runtime closures, and preserves descriptors', () => {
    const pack = makePack('pint-ae', [
      makeRule('R-02', {
        dependsOn: ['R-03', 'R-01'],
        voidableOnFail: false,
        exposureKey: 'EXP_SHARED',
      }),
      makeRule('R-01', { dependsOn: [] }),
      makeRule('R-03', { voidableOnFail: true }),
    ]);

    const snap = extractPolicyIrSnapshot(pack);
    expect(snap.ruleCount).toBe(3);
    expect(snap.rules.map((r) => r.ruleId)).toEqual(['R-01', 'R-02', 'R-03']);
    expect(snap.rules[0]).not.toHaveProperty('dependsOn');
    expect(snap.rules[0]).not.toHaveProperty('evaluate');
    expect(snap.rules[1].dependsOn).toEqual(['R-01', 'R-03']);
    expect(snap.rules[1].voidableOnFail).toBe(false);
    expect(snap.rules[1].exposureKey).toBe('EXP_SHARED');
    expect(snap.rules[2].voidableOnFail).toBe(true);
    expect(snap).not.toHaveProperty('postProcess');
  });

  it('canonicalizePolicyIr and hashPolicyIr are independent of rule and dependency ordering', async () => {
    const packA = makePack('fmc541', [
      makeRule('R-C', { dependsOn: ['R-B', 'R-A'] }),
      makeRule('R-A'),
      makeRule('R-B', { dependsOn: ['R-A'] }),
    ]);
    const packB = makePack('fmc541', [
      makeRule('R-B', { dependsOn: ['R-A'] }),
      makeRule('R-C', { dependsOn: ['R-A', 'R-B'] }),
      makeRule('R-A'),
    ]);

    expect(canonicalizePolicyIr(packA)).toBe(canonicalizePolicyIr(packB));
    const hashA = await hashPolicyIr(packA);
    const hashB = await hashPolicyIr(packB);
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);

    const packMutated = makePack('fmc541', [
      makeRule('R-B', { dependsOn: ['R-A'] }),
      makeRule('R-C', { dependsOn: ['R-A', 'R-B'], severity: 'CRITICAL' }),
      makeRule('R-A'),
    ]);
    expect(await hashPolicyIr(packMutated)).not.toBe(hashA);
  });

  it('compilePolicyIrBundle sorts packs by id and produces an order-independent bundleHash', async () => {
    const p1 = makePack('ucp600', [makeRule('U-1')]);
    const p2 = makePack('fmc541', [makeRule('F-1')]);
    const p3 = makePack('pint-ae', [makeRule('P-1')]);

    const bundle1 = await compilePolicyIrBundle([p1, p2, p3]);
    const bundle2 = await compilePolicyIrBundle([p3, p1, p2]);

    expect(bundle1.bundleHash).toBe(bundle2.bundleHash);
    expect(bundle1.bundleHash).toMatch(/^[0-9a-f]{64}$/);
    expect(bundle1.snapshots.map((s) => s.id)).toEqual(['fmc541', 'pint-ae', 'ucp600']);
  });
});

describe('Policy Solver DAG & Exposure Deduplication (packages/core/src/solver.ts)', () => {
  it('resolveRuleDependencies returns deterministic topological order with lexicographical tie-breaking', () => {
    const rules = [
      makeRule('R-D', { dependsOn: ['R-C', 'R-B'] }),
      makeRule('R-C', { dependsOn: ['R-A'] }),
      makeRule('R-B', { dependsOn: ['R-A'] }),
      makeRule('R-A'),
      makeRule('R-0'),
    ];

    const ordered = resolveRuleDependencies(rules);
    expect(ordered.map((r) => r.ruleId)).toEqual(['R-0', 'R-A', 'R-B', 'R-C', 'R-D']);

    // Reordering input yields identical topological order.
    const reversed = [...rules].reverse();
    expect(resolveRuleDependencies(reversed).map((r) => r.ruleId)).toEqual([
      'R-0',
      'R-A',
      'R-B',
      'R-C',
      'R-D',
    ]);
  });

  it('resolveRuleDependencies rejects duplicate ruleIds, unknown dependencies, and cycles', () => {
    expect(() =>
      resolveRuleDependencies([makeRule('DUP'), makeRule('DUP')])
    ).toThrow(/Duplicate ruleId/);

    expect(() =>
      resolveRuleDependencies([makeRule('R-1', { dependsOn: ['MISSING'] })])
    ).toThrow(/unknown rule MISSING/);

    expect(() =>
      resolveRuleDependencies([makeRule('SELF', { dependsOn: ['SELF'] })])
    ).toThrow(/Circular rule dependency/);

    expect(() =>
      resolveRuleDependencies([
        makeRule('A', { dependsOn: ['B'] }),
        makeRule('B', { dependsOn: ['C'] }),
        makeRule('C', { dependsOn: ['A'] }),
      ])
    ).toThrow(/Circular rule dependency/);
  });

  it('evaluatePolicyPack deduplicates exposureKey with max wins, sums unkeyed, handles advisories & voidable', async () => {
    const executionOrder: string[] = [];
    const pack = makePack(
      'pint-ae',
      [
        makeRule('R-2', {
          dependsOn: ['R-1'],
          exposureKey: 'SHARED_VAT',
          voidableOnFail: true,
          evaluate: (ctx) => {
            executionOrder.push('R-2');
            expect(ctx.priorResults.get('R-1')?.status).toBe('FAIL');
            return {
              status: 'FAIL',
              finding: {
                verdict: 'FAIL',
                message: 'Higher shared exposure',
                exposureAmount: 1500.25,
              },
            };
          },
        }),
        makeRule('R-1', {
          exposureKey: 'SHARED_VAT',
          evaluate: () => {
            executionOrder.push('R-1');
            return {
              status: 'FAIL',
              findings: [
                {
                  verdict: 'FAIL',
                  message: 'Lower shared exposure',
                  exposureAmount: 800,
                },
                {
                  verdict: 'FAIL',
                  message: 'Invalid negative ignored',
                  exposureAmount: -50,
                  exposureKey: 'NEG',
                },
                {
                  verdict: 'FAIL',
                  message: 'NaN ignored',
                  exposureAmount: Number.NaN,
                  exposureKey: 'NAN',
                },
                {
                  verdict: 'ADVISORY',
                  severity: 'ADVISORY',
                  message: 'FYI note',
                  exposureAmount: 9999,
                  exposureKey: 'ADV_IGNORED',
                },
              ],
            };
          },
        }),
        makeRule('R-3', {
          evaluate: () => {
            executionOrder.push('R-3');
            return {
              status: 'FAIL',
              finding: {
                verdict: 'FAIL',
                message: 'Unkeyed exposure',
                exposureAmount: 250.5,
              },
            };
          },
        }),
      ],
      {
        postProcess: (_ctx, findings) => ({ findingCount: findings.length }),
      }
    );

    const res = await evaluatePolicyPack(pack, { invoice: 1 }, { asOfDate: '2026-12-21' });
    expect(executionOrder).toEqual(['R-1', 'R-2', 'R-3']);
    expect(res.verdict).toBe('FAIL');
    expect(res.voidable).toBe(true);
    expect(res.findings).toHaveLength(5);
    expect(res.advisories).toHaveLength(1);
    // SHARED_VAT max(800, 1500.25) = 1500.25 + unkeyed 250.5 = 1750.75
    expect(res.totalExposure).toBe(1750.75);
    expect(res.policyIrHash).toBe(await hashPolicyIr(pack));
    expect(res.artifacts).toEqual({ findingCount: 5 });
    expect(res.cpu_ms).toBeGreaterThanOrEqual(0);
    expect(res.ruleTrace.map((t) => t.ruleId)).toEqual(['R-1', 'R-2', 'R-3']);

    // Advisory-only pack returns ADVISORY verdict and voidable=false
    const advisoryPack = makePack('ucp600', [
      makeRule('ADV-1', {
        severity: 'ADVISORY',
        voidableOnFail: true,
        evaluate: () => ({
          status: 'ADVISORY',
          finding: { verdict: 'ADVISORY', message: 'Check formatting' },
        }),
      }),
    ]);
    const advRes = await evaluatePolicyPack(advisoryPack, {});
    expect(advRes.verdict).toBe('ADVISORY');
    expect(advRes.voidable).toBe(false);
    expect(advRes.totalExposure).toBe(0);

    // Clean pack returns PASS
    const passPack = makePack('fmc541', [makeRule('OK-1')]);
    const passRes = await evaluatePolicyPack(passPack, {}, { asOfDate: 'invalid-date' });
    expect(passRes.verdict).toBe('PASS');
    expect(passRes.totalExposure).toBe(0);
  });

  it('composePolicyPacks deduplicates cross-pack exposure by (currency, exposureKey) with zero double-counting', async () => {
    const packA = makePack(
      'pint-ae',
      [
        makeRule('A-1', {
          evaluate: () => ({
            status: 'FAIL',
            findings: [
              {
                verdict: 'FAIL',
                message: 'Duplicate TRN defect (AED lower)',
                exposureKey: 'TRN_INVALID',
                exposureCurrency: 'AED',
                exposureAmount: 10000,
              },
              {
                verdict: 'FAIL',
                message: 'USD defect (lower)',
                exposureKey: 'LC_AMOUNT',
                exposureCurrency: 'USD',
                exposureAmount: 4000,
              },
              {
                verdict: 'FAIL',
                message: 'Unkeyed AED fine',
                exposureCurrency: 'AED',
                exposureAmount: 250.25,
              },
            ],
          }),
        }),
      ],
      { defaultCurrency: 'AED' }
    );

    const packB = makePack(
      'ucp600',
      [
        makeRule('B-1', {
          evaluate: () => ({
            status: 'FAIL',
            findings: [
              {
                verdict: 'FAIL',
                message: 'Duplicate TRN defect (AED higher — must win)',
                exposureKey: 'TRN_INVALID',
                exposureCurrency: 'AED',
                exposureAmount: 25000,
              },
              {
                verdict: 'FAIL',
                message: 'Same key different currency (USD kept separate)',
                exposureKey: 'TRN_INVALID',
                exposureCurrency: 'USD',
                exposureAmount: 1200,
              },
              {
                verdict: 'FAIL',
                message: 'USD defect (higher — must win)',
                exposureKey: 'LC_AMOUNT',
                exposureCurrency: 'USD',
                exposureAmount: 9500.5,
              },
              {
                verdict: 'FAIL',
                message: 'Unkeyed AED fine 2',
                exposureCurrency: 'AED',
                exposureAmount: 49.75,
              },
            ],
          }),
        }),
      ],
      { defaultCurrency: 'USD' }
    );

    const composed1 = await composePolicyPacks([
      { pack: packA, payload: {} },
      { pack: packB, payload: {} },
    ]);
    const composed2 = await composePolicyPacks([
      { pack: packB, payload: {} },
      { pack: packA, payload: {} },
    ]);

    expect(composed1.verdict).toBe('FAIL');
    expect(composed1.combinedPolicyIrHash).toBe(composed2.combinedPolicyIrHash);
    expect(composed1.deduplicatedExposureKeys).toEqual([
      'AED:TRN_INVALID',
      'USD:LC_AMOUNT',
      'USD:TRN_INVALID',
    ]);
    // AED: max(10000, 25000) + 250.25 + 49.75 = 25300
    // USD: max(4000, 9500.5) + 1200 = 10700.5
    expect(composed1.deduplicatedExposureByCurrency).toEqual({
      AED: 25300,
      USD: 10700.5,
    });
    expect(Object.keys(composed1.deduplicatedExposureByCurrency)).toEqual(['AED', 'USD']);
    expect(composed1.packResults).toHaveLength(2);
    expect(composed1.cpu_ms).toBeGreaterThanOrEqual(0);
  });
});
