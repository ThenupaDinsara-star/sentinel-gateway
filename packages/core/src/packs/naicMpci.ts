// NAIC MPCI (Maritime Pre-Load Cargo Information) Customs Policy Pack.

import type { PolicyPack, PolicyRule, RuleTraceEntry } from '../ir';

export interface NaicMpciPayload {
  hsCode: string;
  originCountryIso2: string;
  declaredCustomsValue: number;
  currency?: string;
  shipperName: string;
  consigneeName: string;
  billOfLadingNumber?: string;
  portOfLoading?: string;
  portOfDischarge?: string;
}

const naicMpciRules: PolicyRule<NaicMpciPayload>[] = [
  {
    ruleId: 'NAIC-MPCI-HS',
    clause: 'NAIC MPCI / HS Code',
    title: 'HS Code Format (6–10 Numeric Digits)',
    severity: 'HIGH',
    category: 'customs',
    description: 'MPCI filing requires a valid 6- to 10-digit numeric Harmonized System code.',
    evaluate: ({ payload }) =>
      /^\d{6,10}$/.test(payload.hsCode?.trim() ?? '')
        ? { status: 'PASS', message: `hsCode=${payload.hsCode}` }
        : {
            status: 'FAIL',
            finding: {
              severity: 'HIGH',
              verdict: 'FAIL',
              fieldPath: 'hsCode',
              message: `Invalid MPCI HS Code "${payload.hsCode}". Must be 6 to 10 numeric digits.`,
              remediation: 'Provide a numeric HS code between 6 and 10 digits.',
            },
          },
  },
  {
    ruleId: 'NAIC-MPCI-ORIGIN',
    clause: 'NAIC MPCI / Country of Origin',
    title: 'ISO-2 Uppercase Origin Country Code',
    severity: 'HIGH',
    category: 'customs',
    description: 'Origin country must be a 2-letter uppercase ISO 3166-1 alpha-2 code.',
    evaluate: ({ payload }) =>
      /^[A-Z]{2}$/.test(payload.originCountryIso2?.trim() ?? '')
        ? { status: 'PASS', message: `origin=${payload.originCountryIso2}` }
        : {
            status: 'FAIL',
            finding: {
              severity: 'HIGH',
              verdict: 'FAIL',
              fieldPath: 'originCountryIso2',
              message: `Invalid MPCI origin country "${payload.originCountryIso2}". Must be 2 uppercase letters (ISO-2).`,
              remediation: 'Use an uppercase ISO 3166-1 alpha-2 code (e.g., CN, DE, US, AE).',
            },
          },
  },
  {
    ruleId: 'NAIC-MPCI-VAL',
    clause: 'NAIC MPCI / Customs Valuation',
    title: 'Positive Declared Customs Value',
    severity: 'CRITICAL',
    category: 'valuation',
    description: 'Declared customs value must be a finite number strictly greater than zero.',
    evaluate: ({ payload }) =>
      typeof payload.declaredCustomsValue === 'number' &&
      Number.isFinite(payload.declaredCustomsValue) &&
      payload.declaredCustomsValue > 0
        ? { status: 'PASS', message: `value=${payload.declaredCustomsValue}` }
        : {
            status: 'FAIL',
            finding: {
              severity: 'CRITICAL',
              verdict: 'FAIL',
              fieldPath: 'declaredCustomsValue',
              exposureCurrency: payload.currency || 'AED',
              message: 'MPCI declared customs value must be a finite number > 0.',
              remediation: 'Declare the positive transaction/customs value of the cargo.',
            },
          },
  },
  {
    ruleId: 'NAIC-MPCI-PARTIES',
    clause: 'NAIC MPCI / Shipper & Consignee',
    title: 'Shipper and Consignee Identification',
    severity: 'CRITICAL',
    category: 'parties',
    description: 'Both shipper and consignee legal names must be non-empty.',
    evaluate: ({ payload }) => {
      const missing: string[] = [];
      if (!payload.shipperName || payload.shipperName.trim().length < 2) missing.push('shipperName');
      if (!payload.consigneeName || payload.consigneeName.trim().length < 2) missing.push('consigneeName');
      if (missing.length > 0) {
        return {
          status: 'FAIL',
          findings: missing.map((field) => ({
            severity: 'CRITICAL' as const,
            verdict: 'FAIL' as const,
            fieldPath: field,
            message: `Mandatory MPCI party field "${field}" is missing or invalid.`,
            remediation: `Supply the legal ${field === 'shipperName' ? 'shipper' : 'consignee'} name.`,
          })),
        };
      }
      return { status: 'PASS' };
    },
  },
];

export const naicMpciPack: PolicyPack<NaicMpciPayload> = {
  id: 'naic-mpci',
  name: 'UAE NAIC MPCI — Maritime Pre-Load Cargo Information',
  version: '2.0.0',
  authority: 'UAE Federal Authority for Identity, Citizenship, Customs & Port Security (NAIC)',
  effectiveDate: '2026-07-01',
  defaultCurrency: 'AED',
  disclaimer:
    'Pre-flight cargo data validation only — NOT a customs broker filing and NOT legal advice.',
  rules: naicMpciRules,
  postProcess: (ctx, _findings, _trace: RuleTraceEntry[]) => ({
    hs_code_digits: (ctx.payload.hsCode ?? '').trim().length,
    origin_country_iso2: (ctx.payload.originCountryIso2 ?? '').trim(),
    declared_customs_value: ctx.payload.declaredCustomsValue,
  }),
};
