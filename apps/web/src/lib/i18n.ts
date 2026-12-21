export type Locale = 'en' | 'ar';

export type WorkspaceId =
  | 'mission'
  | 'clearing'
  | 'vision'
  | 'studio'
  | 'merkle'
  | 'lab'
  | 'audit';

export interface TranslationStrings {
  appName: string;
  appSubtitle: string;
  disclaimerBanner: string;
  disclaimerShort: string;
  themeDark: string;
  themeLight: string;
  commandHint: string;
  online: string;
  degraded: string;
  offline: string;
  nav: Record<WorkspaceId, { label: string; short: string; desc: string }>;
  verdicts: {
    PASS: string;
    FAIL: string;
    VOIDABLE: string;
    ADVISORY: string;
    HOLD: string;
    HUMAN_REVIEW_REQUIRED: string;
    INPUT_REQUIRED: string;
    COMPLETED: string;
    PENDING: string;
    APPROVED: string;
    REJECTED: string;
  };
  killSwitchTitle: string;
  killSwitchDesc: string;
  penaltyExposureTitle: string;
  penaltyDisclaimer: string;
  approvalQueueTitle: string;
  approve: string;
  reject: string;
  refresh: string;
  runScan: string;
  runAgent: string;
  printPacket: string;
  downloadCert: string;
  notLegalAdvice: string;
  unenforceableUsd: string;
  roiMultiple: string;
}

export const I18N: Record<Locale, TranslationStrings> = {
  en: {
    appName: 'Sentinel Gateway',
    appSubtitle: 'Deterministic Trade-Compliance Clearinghouse',
    disclaimerBanner:
      'Automated invoice verification, cryptographic archiving, and factual draft generation — NOT legal advice, NOT a bank, NOT a customs broker, NOT an FTA-accredited ASP.',
    disclaimerShort: 'Verification & factual drafting only — not legal advice.',
    themeDark: 'Obsidian',
    themeLight: 'Slate Light',
    commandHint: 'Search',
    online: 'Gateway Healthy',
    degraded: 'Degraded',
    offline: 'Unreachable',
    nav: {
      mission: {
        label: 'Agent Mission Control',
        short: 'Mission',
        desc: 'Autonomous SSE reasoning, guardrails & MRTR resume',
      },
      clearing: {
        label: 'FMC 541 & Clearing Desk',
        short: 'Clearing',
        desc: 'Multi-pack scanner, dispute drafts & CD 173/2026 exposure',
      },
      vision: {
        label: 'Vision Evidence Extractor',
        short: 'Vision',
        desc: '6-tuple grounding & Gemini ZDR extraction telemetry',
      },
      studio: {
        label: 'Batch, Patterns & Policy IR',
        short: 'Studio',
        desc: '50-doc fleet audit, carrier patterns & replay diff',
      },
      merkle: {
        label: 'Merkle Transparency',
        short: 'Merkle',
        desc: 'RFC 6962 inclusion, tamper test & consistency proofs',
      },
      lab: {
        label: 'HITL, Arena & Protocol Lab',
        short: 'Lab',
        desc: 'Approvals, Red-Team Arena, MCP 2026-07-28 & A2A v1.0',
      },
      audit: {
        label: 'Audit Ledger, SLA & Docs',
        short: 'Ledger',
        desc: 'SLA clocks, golden evals, webhooks & OpenAPI 3.1',
      },
    },
    verdicts: {
      PASS: 'PASS',
      FAIL: 'FAIL',
      VOIDABLE: 'VOIDABLE',
      ADVISORY: 'ADVISORY',
      HOLD: 'HOLD',
      HUMAN_REVIEW_REQUIRED: 'HUMAN REVIEW REQUIRED',
      INPUT_REQUIRED: 'INPUT REQUIRED',
      COMPLETED: 'COMPLETED',
      PENDING: 'PENDING',
      APPROVED: 'APPROVED',
      REJECTED: 'REJECTED',
    },
    killSwitchTitle: 'Fail-Closed Human Kill-Switch Active (C < 0.88)',
    killSwitchDesc:
      'Minimum extraction confidence fell below the 0.88 threshold. XML compilation is blocked, breaches are suppressed, and this document is routed to Human-in-the-Loop review.',
    penaltyExposureTitle: 'Cabinet Decision 173/2026 Statutory Exposure',
    penaltyDisclaimer: 'Statutory exposure estimate only — not legal or tax advice.',
    approvalQueueTitle: 'Human-in-the-Loop Approval Queue',
    approve: 'Approve',
    reject: 'Reject',
    refresh: 'Refresh',
    runScan: 'Run Scan',
    runAgent: 'Launch Agent Run',
    printPacket: 'Print Dispute Packet',
    downloadCert: 'Download Offline Certificate (.html)',
    notLegalAdvice: 'Factual Template — Not Legal Advice',
    unenforceableUsd: 'Unenforceable Exposure',
    roiMultiple: 'Est. Unlock ROI Multiple',
  },
  ar: {
    appName: 'بوابة سنتينل',
    appSubtitle: 'غرفة المقاصة الحتمية للامتثال التجاري',
    disclaimerBanner:
      'التحقق الآلي من الفواتير والأرشفة التشفيرية وإعداد المسودات الواقعية فقط — ليست استشارة قانونية، وليست مصرفاً، وليست وسيطاً جمركياً، وليست مزود خدمة معتمداً لدى الهيئة الاتحادية للضرائب.',
    disclaimerShort: 'تحقق ومسودات واقعية فقط — ليست استشارة قانونية.',
    themeDark: 'أوبسيديان',
    themeLight: 'فاتح',
    commandHint: 'بحث',
    online: 'البوابة متصلة',
    degraded: 'أداء منخفض',
    offline: 'غير متاح',
    nav: {
      mission: {
        label: 'مركز مهام الوكيل',
        short: 'المهام',
        desc: 'بث SSE للاستدلال والحواجز واستئناف الأدلة',
      },
      clearing: {
        label: 'ماسح FMC 541 ومكتب المقاصة',
        short: 'المقاصة',
        desc: 'فحص متعدد الحزم ومسودات النزاع وغرامات 173/2026',
      },
      vision: {
        label: 'مستخرج أدلة الرؤية',
        short: 'الرؤية',
        desc: 'الإحداثيات السداسية وقياسات الاستخراج دون احتفاظ',
      },
      studio: {
        label: 'التدقيق الجماعي والأنماط والسياسات',
        short: 'الاستوديو',
        desc: 'فحص 50 مستنداً وأنماط الناقلين وإعادة التشغيل',
      },
      merkle: {
        label: 'شفافية ميركل والتحقق',
        short: 'ميركل',
        desc: 'إثباتات RFC 6962 واختبار التلاعب والاتساق',
      },
      lab: {
        label: 'قائمة الاعتماد والساحة والبروتوكولات',
        short: 'المختبر',
        desc: 'المراجعة البشرية، الفريق الأحمر، MCP و A2A',
      },
      audit: {
        label: 'سجل التدقيق وSLA والوثائق',
        short: 'السجل',
        desc: 'ساعات الاستحقاق ونتائج التقييم والويب هوك وOpenAPI',
      },
    },
    verdicts: {
      PASS: 'مقبول',
      FAIL: 'مرفوض',
      VOIDABLE: 'قابل للإبطال',
      ADVISORY: 'استشاري',
      HOLD: 'معلق',
      HUMAN_REVIEW_REQUIRED: 'مراجعة بشرية مطلوبة',
      INPUT_REQUIRED: 'إدخال إضافي مطلوب',
      COMPLETED: 'مكتمل',
      PENDING: 'قيد الانتظار',
      APPROVED: 'معتمد',
      REJECTED: 'مرفوض',
    },
    killSwitchTitle: 'مفتاح الإيقاف البشري الآمن نشط (C < 0.88)',
    killSwitchDesc:
      'انخفض الحد الأدنى لثقة الاستخراج عن 0.88. تم حجب توليد ملف UBL XML وتوجيه المستند إلى قائمة المراجعة البشرية.',
    penaltyExposureTitle: 'التعرض التقديري لقرار مجلس الوزراء 173/2026',
    penaltyDisclaimer: 'تقدير تنظيمي فقط — ليس استشارة قانونية أو ضريبية.',
    approvalQueueTitle: 'قائمة اعتماد المراجعة البشرية',
    approve: 'اعتماد',
    reject: 'رفض',
    refresh: 'تحديث',
    runScan: 'تشغيل الفحص',
    runAgent: 'تشغيل الوكيل الذاتي',
    printPacket: 'طباعة ملف النزاع',
    downloadCert: 'تنزيل الشهادة دون اتصال (.html)',
    notLegalAdvice: 'نموذج واقعي — ليس استشارة قانونية',
    unenforceableUsd: 'المبلغ غير القابل للإنفاذ',
    roiMultiple: 'مضاعف العائد التقديري',
  },
};
