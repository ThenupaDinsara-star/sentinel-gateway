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
  groups: {
    clearing: string;
    assurance: string;
    platform: string;
  };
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
    appSubtitle: 'Deterministic Trade Compliance Clearinghouse',
    disclaimerBanner:
      'Automated Invoice Verification, Cryptographic Archiving & Factual Draft Generation — Not Legal Advice, Not a Bank, Not a Customs Broker, Not an FTA-Accredited ASP.',
    disclaimerShort: 'Factual verification & archiving only — not legal advice.',
    themeDark: 'Obsidian',
    themeLight: 'Slate Light',
    commandHint: 'Jump to...',
    online: 'Edge Clearinghouse · Live',
    degraded: 'Degraded',
    offline: 'Unreachable',
    groups: {
      clearing: 'Clearing',
      assurance: 'Assurance',
      platform: 'Platform',
    },
    nav: {
      mission: {
        label: 'Autonomous Agent',
        short: 'Agent',
        desc: '5-stage neuro-symbolic audit, counter-verify & Merkle seal',
      },
      clearing: {
        label: 'Clearing Desk',
        short: 'Clearing',
        desc: 'Multi-pack scanner, statutory clocks & factual dispute drafts',
      },
      vision: {
        label: 'Vision Extractor',
        short: 'Vision',
        desc: '6-tuple grounding & Zero Data Retention telemetry',
      },
      studio: {
        label: 'Fleet Batch & Policy IR',
        short: 'Batch & IR',
        desc: '50-doc fleet audit, carrier defect history & replay diff',
      },
      merkle: {
        label: 'Cryptographic Proofs',
        short: 'Proofs',
        desc: 'RFC 6962 inclusion, tamper test & consistency log',
      },
      lab: {
        label: 'Approvals & Red-Team',
        short: 'Assurance',
        desc: 'Human review queue, adversarial arena, MCP & A2A lab',
      },
      audit: {
        label: 'Audit, SLA & Developer',
        short: 'Platform',
        desc: 'SLA clocks, golden corpus evals, webhooks & OpenAPI 3.1',
      },
    },
    verdicts: {
      PASS: 'PASS',
      FAIL: 'FAIL',
      VOIDABLE: 'VOIDABLE',
      ADVISORY: 'ADVISORY',
      HOLD: 'HOLD',
      HUMAN_REVIEW_REQUIRED: 'HUMAN REVIEW REQUIRED',
      INPUT_REQUIRED: 'EVIDENCE REQUIRED',
      COMPLETED: 'COMPLETED',
      PENDING: 'PENDING',
      APPROVED: 'APPROVED',
      REJECTED: 'REJECTED',
    },
    killSwitchTitle: 'Fail-Closed Human Kill-Switch Active (C < 0.88)',
    killSwitchDesc:
      'Minimum extraction confidence fell below 0.88. XML compilation is blocked, unverified findings are suppressed, and this case is routed to human review.',
    penaltyExposureTitle: 'Cabinet Decision 173/2026 Statutory Exposure',
    penaltyDisclaimer: 'Statutory exposure estimate only — not legal or tax advice.',
    approvalQueueTitle: 'Human Review Queue',
    approve: 'Approve',
    reject: 'Reject',
    refresh: 'Refresh',
    runScan: 'Run Statutory Scan',
    runAgent: 'Run Statutory Audit',
    printPacket: 'Print Dispute Packet',
    downloadCert: 'Download Offline Certificate',
    notLegalAdvice: 'Factual Draft — Not Legal Advice',
    unenforceableUsd: 'Unenforceable Exposure',
    roiMultiple: 'Est. Unlock ROI',
  },
  ar: {
    appName: 'بوابة سنتينل',
    appSubtitle: 'غرفة المقاصة الحتمية للامتثال التجاري',
    disclaimerBanner:
      'التحقق الآلي من الفواتير والأرشفة التشفيرية وإعداد المسودات الواقعية فقط — ليست استشارة قانونية، وليست مصرفاً، وليست وسيطاً جمركياً، وليست مزود خدمة معتمداً لدى الهيئة الاتحادية للضرائب.',
    disclaimerShort: 'تحقق وأرشفة واقعية فقط — ليست استشارة قانونية.',
    themeDark: 'أوبسيديان',
    themeLight: 'فاتح',
    commandHint: 'الانتقال إلى...',
    online: 'غرفة المقاصة · مباشر',
    degraded: 'أداء منخفض',
    offline: 'غير متاح',
    groups: {
      clearing: 'المقاصة',
      assurance: 'الضمان',
      platform: 'المنصة',
    },
    nav: {
      mission: {
        label: 'الوكيل الذاتي',
        short: 'الوكيل',
        desc: 'تدقيق خماسي المراحل وتحقق مضاد وختم ميركل',
      },
      clearing: {
        label: 'مكتب المقاصة',
        short: 'المقاصة',
        desc: 'فحص متعدد الحزم والساعات النظامية ومسودات النزاع',
      },
      vision: {
        label: 'مستخرج الرؤية',
        short: 'الرؤية',
        desc: 'الإحداثيات السداسية والاستخراج دون احتفاظ بالبيانات',
      },
      studio: {
        label: 'التدقيق الجماعي والسياسات',
        short: 'الدفعات',
        desc: 'فحص 50 مستنداً وسجل أنماط الناقلين وإعادة التشغيل',
      },
      merkle: {
        label: 'الإثباتات التشفيرية',
        short: 'الإثباتات',
        desc: 'إثباتات RFC 6962 واختبار التلاعب وسجل الاتساق',
      },
      lab: {
        label: 'الاعتمادات والفريق الأحمر',
        short: 'الضمان',
        desc: 'المراجعة البشرية، ساحة الاختبار، MCP و A2A',
      },
      audit: {
        label: 'سجل التدقيق وSLA والمطورين',
        short: 'المنصة',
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
      INPUT_REQUIRED: 'أدلة إضافية مطلوبة',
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
    approvalQueueTitle: 'قائمة المراجعة البشرية',
    approve: 'اعتماد',
    reject: 'رفض',
    refresh: 'تحديث',
    runScan: 'تشغيل الفحص النظامي',
    runAgent: 'تشغيل التدقيق النظامي',
    printPacket: 'طباعة ملف النزاع',
    downloadCert: 'تنزيل الشهادة دون اتصال',
    notLegalAdvice: 'مسودة واقعية — ليست استشارة قانونية',
    unenforceableUsd: 'المبلغ غير القابل للإنفاذ',
    roiMultiple: 'مضاعف العائد التقديري',
  },
};
