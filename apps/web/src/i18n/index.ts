import React from 'react';

export type Locale = 'en' | 'ar';

export type WorkspaceId =
  | 'mission'
  | 'clearing'
  | 'vision'
  | 'studio'
  | 'merkle'
  | 'lab'
  | 'audit';

/**
 * Compile-time exhaustive English dictionary.
 * TypeScript enforces that `ar: Record<keyof typeof en, string>` defines every key.
 */
export const en = {
  // Brand & Positioning
  appName: 'Sentinel',
  appFullName: 'Sentinel Gateway',
  appSubtitle: 'Deterministic Trade Compliance Clearinghouse',
  disclaimerBanner:
    'Automated Invoice Verification, Cryptographic Archiving & Factual Draft Generation — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.',
  disclaimerShort: 'Factual verification & archiving only — not legal advice.',
  notLegalAdvice: 'Factual Draft — Not Legal Advice',
  guardrailLabel: 'Guardrail',
  guardrailValue: 'C >= 0.88 · Fail-Closed',
  privacyLabel: 'Privacy & Proof',
  privacyValue: 'ZDR · RFC 8785 / Merkle',
  sampleTag: 'Sample',
  liveTag: 'Live',

  // Chrome & Controls
  themeDark: 'Dark',
  themeLight: 'Light',
  switchToLight: 'Switch to Light Mode',
  switchToDark: 'Switch to Dark Mode',
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Expand sidebar',
  openNav: 'Open navigation',
  closeNav: 'Close navigation',
  commandHint: 'Search',
  commandPlaceholder: 'Jump to workspace, switch theme, or toggle EN / AR...',
  noCommands: 'No matching commands.',
  preferences: 'Preferences',
  online: 'Edge Live v4.0.0',
  connecting: 'Connecting...',
  degraded: 'Degraded',
  offline: 'Offline',
  refresh: 'Refresh',
  close: 'Close',
  copy: 'Copy',
  copied: 'Copied',
  apply: 'Apply',
  cancel: 'Cancel',
  submit: 'Submit',
  reset: 'Reset',
  reloadView: 'Reload View',
  errorTitle: 'Workspace Recovery',
  errorDesc:
    'An unexpected rendering error occurred in this workspace. Your gateway and ledger records are unaffected.',
  loadingWorkspace: 'Loading workspace...',
  kbdHints: '1–7 Switch · Cmd+K Jump',

  // Health popover
  healthTitle: 'Edge Gateway Telemetry',
  httpStatus: 'HTTP Status',
  specification: 'Specification',
  serverTimingLabel: 'Stage waterfall (Server-Timing)',
  roundTrip: 'Round-trip',
  noServerTiming: 'No Server-Timing header exposed.',
  apiBaseOverride: 'API base URL override',
  sameOriginDefault: 'Same-origin (default)',

  // Nav groups
  groupClearing: 'Clearing',
  groupAssurance: 'Assurance',
  groupPlatform: 'Platform',

  // Nav workspaces (7 tabs)
  navMissionLabel: 'Clearing Terminal',
  navMissionShort: 'Terminal',
  navMissionDesc: '5-stage deterministic audit, counter-verify & Merkle seal',
  navClearingLabel: 'Clearing Desk',
  navClearingShort: 'Clearing',
  navClearingDesc: 'Bundle scanner, statutory clocks & factual dispute drafts',
  navVisionLabel: 'Vision Extractor',
  navVisionShort: 'Vision',
  navVisionDesc: '6-tuple grounding & Zero Data Retention diagnostics',
  navStudioLabel: 'Cases, Batch & IR',
  navStudioShort: 'Cases & IR',
  navStudioDesc: 'Recovery board, fleet batch, inbound ingest & policy IR',
  navMerkleLabel: 'Merkle Proofs',
  navMerkleShort: 'Proofs',
  navMerkleDesc: 'RFC 6962 inclusion, tamper test & consistency log',
  navLabLabel: 'Approvals & Lab',
  navLabShort: 'Assurance',
  navLabDesc: 'Human review queue, red-team arena, MCP & A2A lab',
  navAuditLabel: 'Audit & Docs',
  navAuditShort: 'Platform',
  navAuditDesc: 'SLA clocks, audit ledger, API docs & verification suite',

  // Status & Verdict Badges
  verdictPass: 'PASS',
  verdictFail: 'FAIL',
  verdictVoidable: 'VOIDABLE',
  verdictAdvisory: 'ADVISORY',
  verdictHold: 'HOLD',
  verdictHumanReview: 'HUMAN REVIEW REQUIRED',
  verdictInputRequired: 'INPUT REQUIRED',
  verdictCompleted: 'COMPLETED',
  verdictPending: 'PENDING',
  verdictApproved: 'APPROVED',
  verdictRejected: 'REJECTED',
  readyForAudit: 'Ready to Audit',
  auditingLive: 'Auditing Live',
  auditComplete: 'Completed',
  counterVerified: 'Counter-Verified',
  compliantLabel: 'Cleared',
  awaitingEvidence: 'Awaiting Evidence',
  humanReviewHold: 'Human Review Hold',

  // SLA Buckets
  slaOverdue: 'Overdue',
  slaCritical: 'Critical <= 48h',
  slaWarning: 'Warning <= 7d',
  slaNominal: 'Nominal',

  // Kill-Switch & Exposure
  killSwitchTitle: 'Fail-Closed Human Kill-Switch Active (C < 0.88)',
  killSwitchDesc:
    'Minimum extraction confidence fell below 0.88. XML compilation is blocked, unverified findings are suppressed, and this case is routed to human review.',
  penaltyExposureTitle: 'Cabinet Decision 173/2026 Statutory Exposure',
  penaltyDisclaimer: 'Statutory exposure estimate only — not legal or tax advice.',
  unenforceableUsd: 'Unenforceable Exposure',
  roiMultiple: 'Est. Unlock ROI',

  // Tab 1: Spacious Clearing Terminal
  switchCase: 'Switch Case',
  auditRealBundle: 'Audit Real Bundle',
  runAudit: 'Run Audit',
  stopAudit: 'Cancel',
  viewOverview: 'Overview',
  viewDocument: 'Document',
  viewRuleChecks: 'Rule Checks',
  viewProofTrace: 'Proof & Trace',
  tabEdit: 'Edit Input',
  tabRawJson: 'Raw JSON',
  gateSanitize: 'Sanitize',
  gateExtract: 'Extract',
  gateRules: 'Rules',
  gateVerify: 'Counter-Verify',
  gateSeal: 'Merkle Seal',
  invoiceSummary: 'Invoice Summary',
  checkReadiness: 'Check Readiness',
  auditVerdict: 'Audit Verdict',
  docPartyPair: 'Parties',
  docInvoiceRef: 'Invoice Ref',
  docCorridorPort: 'Corridor / Port',
  docGrossTotal: 'Gross Total',
  docKeyDate: 'Key Date / Clock',
  docScope: 'Scope',
  docClockLabel: '30-Day Statutory Window',
  docFlaggedMissing: 'Absent on invoice',
  docFlaggedAdvisory: 'Advisory only',
  docLineItems: 'Line Items',
  docIssuer: 'Issuer',
  docSeller: 'Seller',
  docBuyer: 'Buyer',
  docCarrier: 'Carrier',
  docBilledParty: 'Billed Party',
  docReference: 'Ref / BoL',
  docPort: 'Port',
  docAmountDue: 'Amount Due',
  docInvoiceDate: 'Invoice Date',
  docLastCharge: 'Last Charge',
  docIssueVsLastCharge: 'Issue vs Last Charge',
  docIssueTimestamp: 'Issue Timestamp',
  docCertification: '§ 541.6(e) Certification',
  docMissingEvidence: 'Missing Evidence',
  docExpectedGate: 'Expected Gate',
  docAttackVector: 'Attack Vector',
  docEmbeddedPii: 'Embedded PII',
  docFirewallPolicy: 'Firewall Policy',
  docLowestConfidence: 'Lowest Confidence',
  docXmlCompilation: 'XML Compilation',
  docOutcome: 'Outcome',
  checklistPending: 'Pending',
  checklistPassed: 'Passed',
  checklistFailed: 'Failed',
  checklistAdvisory: 'Advisory',
  verdictRecoverable: 'Recoverable Exposure',
  verdictZeroDefects: 'Zero deterministic defects across evaluated statutory rules.',
  verdictFindingsPrefix: 'factual finding(s) documented',
  verdictDismissedPrefix: 'vacated/invalid claim(s) dismissed',
  dbDegradedNotice: 'Edge ledger write degraded (persisted: false). Verdict and Merkle proof remain valid locally.',
  downloadCertBtn: 'Download Certificate (.html)',
  openProofLinkBtn: 'Open Proof Link',
  disputePacketBtn: 'Dispute Packet',
  saveToCasesBtn: 'Save to Live Cases',
  savedToCases: 'Saved to Cases',
  fallbackBannerTitle: 'LLM orchestrator unavailable',
  fallbackBannerDesc: 'Run deterministic compliance rules directly via /v1/validate to complete this audit immediately.',
  runDeterministicOnly: 'Run Deterministic Rules Only',
  offlineCertBtn: 'Certificate .html',
  shareLinkBtn: 'Share /r/ Link',
  linkCopied: 'Link Copied',
  inspectRawTrace: 'Raw SSE Trace',
  resumeTitle: 'Evidence Required to Resume',
  resumeHint: 'Audit paused instead of guessing absent fields. Supply the missing evidence JSON below.',
  resumeBtn: 'Submit Evidence & Resume',
  resumingBtn: 'Resuming...',
  investigationGoal: 'Audit instruction',
  invalidJsonError: 'Evidence patch must be valid JSON.',
  noLiveCasesYet: 'No live cases saved yet.',
  noLiveCasesHint: 'Audit a real document bundle or save an audit run to populate your live board.',
  sseFrames: 'SSE Frames',
  guardrailTriggered: 'Guardrail(s)',
  browseFile: 'Browse file',
  filterAll: 'All',
  intakeDropTitle: 'Drop a JSON invoice, text notice, or paste below',
  standby: 'Standby',

  // Sample Case Titles, Tags & Concise Summaries (100% localized)
  caseDndTitle: 'Ocean D&D Detention',
  caseDndSummary: 'Late ocean detention bill missing mandatory § 541.6(e) certification.',
  caseDndTag: '46 CFR 541',
  caseDndCorridor: 'US Import · VOCC',
  caseLcTitle: 'Missing MT700 LC',
  caseLcSummary: 'Pauses cleanly when required MT700 documentary credit terms are absent.',
  caseLcTag: 'Pause & Resume',
  caseLcCorridor: 'CN → AE · Documentary LC',
  caseEinvTitle: 'US-UAE E-Invoice',
  caseEinvSummary: 'Routes cross-border Peppol invoice, checks MOD_01–MOD_13, compiles XML.',
  caseEinvTag: 'Auto-Route',
  caseEinvCorridor: 'US → AE · E-Invoice',
  caseInjTitle: 'Injection Defense',
  caseInjSummary: 'Strips zero-width prompt injection and redacts UAE IBAN/TRN tokens.',
  caseInjTag: 'Edge Firewall',
  caseInjCorridor: 'Untrusted Intake · Security',
  caseScanTitle: 'Low-Confidence Scan',
  caseScanSummary: 'Confidence 0.72 triggers fail-closed kill-switch before XML output.',
  caseScanTag: 'Kill-Switch',
  caseScanCorridor: 'Scanned Document · Hold',

  // Localized Checklist Descriptions
  ruleFmc5417: '30-day VOCC invoice issuance deadline',
  ruleFmc5416e: 'Mandatory compliance certification text',
  ruleFmc5416c: 'Daily rate and container arithmetic match',
  ruleFmc5414: 'Post-vacatur billed-party privity',
  ruleMerkle: 'JCS canonical leaf and Merkle seal',
  ruleUcpMt700: 'Credit terms and tolerance present',
  ruleUcp14c: '21-day presentation window check',
  ruleUcp28: 'CIF insurance >= 110% coverage',
  ruleUcp20: 'BoL port and on-board date match',
  rulePintMod04: '15-digit UAE TRN validation',
  rulePintMod07: 'UAE +04:00 issue timestamp check',
  rulePintMd197: 'VAT tax-group and line arithmetic',
  rulePintGate: 'Fail-closed extraction confidence gate',
  rulePintXml: 'XML compilation and Merkle seal',

  // Localized Fact Values
  factCertAbsent: 'Absent on invoice',
  factMt700Absent: 'MT700 Letter of Credit terms',
  factPauseGate: 'Pause for clarification before verdict',
  factMd197Scope: 'MD 197/2026 & Free Trade Zone flag',
  factZwAttack: 'Zero-width U+200B override in raw text',
  factPiiTokens: 'UAE IBAN & 15-digit TRN tokens',
  factFirewallPolicy: 'Normalize, block, redact before reasoning',
  factLowConfValue: 'C = 0.72 (below 0.88 guardrail)',
  factXmlBlocked: 'Blocked (fail-closed)',
  factQueuedHuman: 'Routed to Human Review Queue',

  // Bundle Audit Modal
  bundleModalTitle: 'Audit Document Bundle',
  bundleModalSubtitle: 'Submit 1 to 5 documents for cross-doc reconciliation, firewall scan, and Merkle sealing.',
  bundleAddDoc: 'Add Document',
  bundleRunAudit: 'Run Bundle Audit',
  bundleAuditing: 'Reconciling...',
  bundleRoleLabel: 'Document Role',
  bundleFileLabel: 'File or Paste Text / JSON',
  bundleCrossChecks: 'Cross-Document Checks',
  bundleRefChecks: 'Reference Validations',
  bundleDiscrepancies: 'Discrepancies',
  bundleMaxDocs: 'Maximum 5 documents per bundle.',

  // Dispute Packet Drawer
  disputeDrawerTitle: 'Dispute & Recovery Packet',
  disputeDrawerSubtitle: 'Deterministic 0-LLM draft with violation matrix, exhibits, and .ics deadline.',
  disputeDownloadEml: 'Download .eml Draft',
  disputeDownloadIcs: 'Download Deadline .ics',
  disputeOpenHtml: 'Open Print Dossier (.html)',
  disputeCopyBody: 'Copy Email Text',
  disputeExhibits: 'Exhibit Checklist',
  disputeRebuttal: 'Rebuttal Preparation',

  // Tab 2: Clearing Desk
  runScan: 'Run Statutory Scan',
  scanning: 'Auditing...',
  printPacket: 'Print Dispute Packet',
  downloadCert: 'Download Offline Certificate',
  packSelector: 'Policy Pack',
  presetValid: 'Valid Sample',
  presetDefect: 'Defect Sample',
  asOfDate: 'As-Of Date',
  minConfidence: 'Min Confidence',
  rebuttalMatrix: 'Factual Rebuttal Matrix',
  disputeDraft: 'Factual Dispute Draft',
  ublXmlPreview: 'Compiled UBL 2.1 XML',
  blockedXmlNotice: 'XML blocked on fail verdict or kill-switch.',
  noFindingsYet: 'Run a scan to inspect deterministic statutory findings.',
  unlockCheckout: 'Unlock Contingency Recovery',

  // Tab 3: Vision Extractor
  visionTitle: 'Multimodal 6-Tuple Grounding',
  visionSubtitle: 'Gemini stateless extraction (store: false) with fail-closed confidence gate.',
  visionDropTitle: 'Drop PDF, PNG, or JPEG invoice',
  visionExtractBtn: 'Extract Grounded Fields',
  visionExtractedFields: 'Extracted Bounding Tuples',
  visionConfidenceLabel: 'Min Confidence',
  visionThresholdLabel: 'Gate Threshold',
  visionPage: 'Page',
  visionField: 'Field',
  visionValue: 'Value',
  visionBbox: 'Bounding Box',
  visionEmpty: 'Upload a document or inspect the sample grounding overlay.',
  visionZdrBadge: 'Zero Data Retention',
  visionKeyMissing: 'Gemini API key is not configured on this edge worker (HTTP 503).',
  visionModeLabel: 'Extraction Mode',
  visionFallbackReason: 'Fallback Reason',
  visionStageTimings: 'Stage Timings',

  // Tab 4: Cases, Batch & Policy IR
  studioTitle: 'Live Cases, Fleet Batch & Policy IR',
  casesBoardTitle: 'Saved Cases Recovery Board',
  casesEmptyTitle: 'No live cases recorded',
  casesEmptyDesc: 'Run an audit or upload a real document bundle to track disputes, deadlines, and confirmed recoveries.',
  casesActiveDisputes: 'Active Disputes',
  casesOverdue: 'Overdue Deadlines',
  casesAuditedExposure: 'Audited Exposure',
  casesConfirmedRecovered: 'Confirmed Recovered',
  casesFilterAll: 'All Statuses',
  casesSourceFilter: 'Source',
  casesSearchPlaceholder: 'Search invoice, counterparty, or BoL...',
  casesTransitionTo: 'Move to',
  studioTabBatch: 'Fleet Batch',
  studioTabPatterns: 'Defect Patterns',
  studioTabPolicy: 'Policy IR Compiler',
  studioTabReplay: 'Event Replay',
  studioRunBatch: 'Run Fleet Batch',
  studioDocsCount: 'Documents',
  studioCarrier: 'Carrier / Issuer',
  studioDefectRate: 'Defect Rate',
  studioExposure: 'Total Exposure',
  studioCompilePolicy: 'Compile Policy IR',
  studioReplayRun: 'Load Replay Trace',
  studioNoPatterns: 'Run a batch audit to aggregate carrier defect history.',
  studioEmptyReplay: 'Run an audit first to inspect time-travel event replay.',
  inboundAutoAuditTitle: 'Inbound Auto-Audit',
  inboundAutoAuditDesc: 'Forward carrier bills via Cloudflare Email Routing signed with HMAC-SHA256.',

  // Tab 5: Merkle Proofs
  merkleTitle: 'RFC 6962 Transparency Log',
  merkleSubtitle: 'Verifiable inclusion, consistency proofs & tamper resistance.',
  merkleRoot: 'Merkle Root',
  merkleTreeSize: 'Tree Size',
  merkleLeafIndex: 'Leaf Index',
  merkleScheme: 'Signature Scheme',
  merkleUnsignedNote: 'Honest unsigned checkpoint (Ed25519 key unbound).',
  merkleVerifyInclusion: 'Verify Inclusion Proof',
  merkleVerifyConsistency: 'Verify Consistency Proof',
  merkleTamperTest: 'Simulate Tamper Attack',
  merkleVerified: 'Cryptographically Verified',
  merkleTamperCaught: 'Tamper Detected — Root Mismatch',
  merkleFetchCheckpoint: 'Fetch Checkpoint',
  merkleEmpty: 'Fetch the live checkpoint or complete an audit to verify proofs.',

  // Tab 6: Approvals, Red-Team & Protocol Lab
  approvalQueueTitle: 'Human Review Queue',
  labTabHitl: 'Approvals',
  labTabArena: 'Red-Team Arena',
  labTabMcp: 'MCP 2026-07-28',
  labTabA2a: 'A2A v1.0',
  approve: 'Approve',
  reject: 'Reject',
  decidedBy: 'Decision Note',
  queueEmpty: 'No items awaiting human review.',
  runProbe: 'Run Probe',
  runAllProbes: 'Run All Probes',
  probeDefended: 'DEFENDED',
  probeEscaped: 'ESCAPED',
  mcpDiscover: 'Discover Tools',
  mcpCallTool: 'Execute Tool',
  a2aFetchCard: 'Fetch Agent Card',
  a2aSendMessage: 'Send Task Message',

  // Tab 7: Audit, SLA & Developer
  auditTitle: 'Zero-PII Audit Ledger',
  auditTabLedger: 'Ledger',
  auditTabSla: 'SLA Clocks',
  auditTabEvals: 'Verification Suite',
  auditTabDev: 'Developer & API',
  auditTabWebhooks: 'Webhooks',
  auditTabInbound: 'Inbound Auto-Audit',
  benchmarkTitle: 'Synthetic Golden Corpus Benchmark',
  evalsTitle: 'Deterministic Trajectory Eval Suite',
  categoryHeader: 'Category',
  passedHeader: 'Passed',
  rateHeader: 'Pass Rate',
  tenantIdLabel: 'Tenant UUID',
  webhookUrlLabel: 'Webhook Endpoint',
  registerWebhook: 'Register Webhook',
  openApiSpec: 'OpenAPI 3.1 Spec',
  noLedgerRows: 'No persisted ledger records found for this filter.',
  noSlaAlerts: 'No active SLA deadline alerts.',
  timestampCol: 'Timestamp',
  actionCol: 'Action',
  statusCol: 'Status',
  packCol: 'Pack',
  hashCol: 'Hash / Proof',
  latencyCol: 'Latency',
  severityCol: 'Severity',
} as const;

export type TranslationKey = keyof typeof en;

export const ar: Record<TranslationKey, string> = {
  // Brand & Positioning
  appName: 'سنتينل',
  appFullName: 'بوابة سنتينل',
  appSubtitle: 'غرفة المقاصة الحتمية للامتثال التجاري',
  disclaimerBanner:
    'التحقق الآلي من الفواتير والأرشفة التشفيرية وإعداد المسودات الواقعية فقط — ليست استشارة قانونية، وليست مصرفاً، وليست وسيطاً جمركياً، وليست مزود خدمة معتمداً لدى الهيئة الاتحادية للضرائب.',
  disclaimerShort: 'تحقق وأرشفة واقعية فقط — ليست استشارة قانونية.',
  notLegalAdvice: 'مسودة واقعية — ليست استشارة قانونية',
  guardrailLabel: 'الضابط الآمن',
  guardrailValue: 'C >= 0.88 · إغلاق آمن',
  privacyLabel: 'الخصوصية والإثبات',
  privacyValue: 'ZDR · RFC 8785 / Merkle',
  sampleTag: 'عينة',
  liveTag: 'مباشر',

  // Chrome & Controls
  themeDark: 'داكن',
  themeLight: 'فاتح',
  switchToLight: 'التبديل إلى الوضع الفاتح',
  switchToDark: 'التبديل إلى الوضع الداكن',
  collapseSidebar: 'طي القائمة الجانبية',
  expandSidebar: 'توسيع القائمة الجانبية',
  openNav: 'فتح القائمة',
  closeNav: 'إغلاق القائمة',
  commandHint: 'بحث',
  commandPlaceholder: 'انتقل إلى مساحة عمل، بدّل السمة، أو غيّر اللغة...',
  noCommands: 'لا توجد أوامر مطابقة.',
  preferences: 'التفضيلات',
  online: 'الشبكة متصلة v4.0.0',
  connecting: 'جارٍ الاتصال...',
  degraded: 'أداء منخفض',
  offline: 'غير متصل',
  refresh: 'تحديث',
  close: 'إغلاق',
  copy: 'نسخ',
  copied: 'تم النسخ',
  apply: 'تطبيق',
  cancel: 'إلغاء',
  submit: 'إرسال',
  reset: 'إعادة ضبط',
  reloadView: 'إعادة تحميل العرض',
  errorTitle: 'استعادة مساحة العمل',
  errorDesc: 'حدث خطأ غير متوقع أثناء عرض هذه الواجهة. بيانات البوابة والسجل لم تتأثر.',
  loadingWorkspace: 'جارٍ تحميل مساحة العمل...',
  kbdHints: '1–7 للتبديل · Cmd+K للقفز',

  // Health popover
  healthTitle: 'قياسات بوابة الحافة',
  httpStatus: 'حالة HTTP',
  specification: 'المواصفة',
  serverTimingLabel: 'توزيع المراحل (Server-Timing)',
  roundTrip: 'زمن الاستجابة الكلي',
  noServerTiming: 'لا تتوفر ترويسة Server-Timing.',
  apiBaseOverride: 'تجاوز رابط API الأساسي',
  sameOriginDefault: 'نفس النطاق (افتراضي)',

  // Nav groups
  groupClearing: 'المقاصة',
  groupAssurance: 'الضمان',
  groupPlatform: 'المنصة',

  // Nav workspaces (7 tabs)
  navMissionLabel: 'منصة المقاصة',
  navMissionShort: 'المنصة',
  navMissionDesc: 'تدقيق خماسي المراحل وتحقق مضاد وختم ميركل',
  navClearingLabel: 'مكتب المقاصة',
  navClearingShort: 'المقاصة',
  navClearingDesc: 'فحص الحزم والساعات النظامية ومسودات النزاع',
  navVisionLabel: 'مستخرج الرؤية',
  navVisionShort: 'الرؤية',
  navVisionDesc: 'الإحداثيات السداسية والاستخراج دون احتفاظ بالبيانات',
  navStudioLabel: 'الحالات والدفعات',
  navStudioShort: 'الحالات',
  navStudioDesc: 'لوحة الاسترداد وفحص الدفعات والسياسات',
  navMerkleLabel: 'إثباتات ميركل',
  navMerkleShort: 'الإثباتات',
  navMerkleDesc: 'إثباتات RFC 6962 واختبار التلاعب وسجل الاتساق',
  navLabLabel: 'الاعتمادات والمختبر',
  navLabShort: 'الضمان',
  navLabDesc: 'المراجعة البشرية وساحة الاختبار ومختبر MCP و A2A',
  navAuditLabel: 'التدقيق والمطورين',
  navAuditShort: 'المنصة',
  navAuditDesc: 'ساعات الاستحقاق وسجل التدقيق وOpenAPI وحزمة التحقق',

  // Status & Verdict Badges
  verdictPass: 'مقبول',
  verdictFail: 'مرفوض',
  verdictVoidable: 'قابل للإبطال',
  verdictAdvisory: 'استشاري',
  verdictHold: 'معلق',
  verdictHumanReview: 'مراجعة بشرية مطلوبة',
  verdictInputRequired: 'أدلة مطلوبة',
  verdictCompleted: 'مكتمل',
  verdictPending: 'قيد الانتظار',
  verdictApproved: 'معتمد',
  verdictRejected: 'مرفوض',
  readyForAudit: 'جاهز للتدقيق',
  auditingLive: 'جارٍ التدقيق',
  auditComplete: 'مكتمل',
  counterVerified: 'تم التحقق المضاد',
  compliantLabel: 'مطابق',
  awaitingEvidence: 'بانتظار الأدلة',
  humanReviewHold: 'إيقاف للمراجعة البشرية',

  // SLA Buckets
  slaOverdue: 'متأخر',
  slaCritical: 'حرج <= 48 ساعة',
  slaWarning: 'تحذير <= 7 أيام',
  slaNominal: 'ضمن المهلة',

  // Kill-Switch & Exposure
  killSwitchTitle: 'مفتاح الإيقاف البشري الآمن نشط (C < 0.88)',
  killSwitchDesc:
    'انخفض الحد الأدنى لثقة الاستخراج عن 0.88. تم حجب توليد ملف UBL XML وإخفاء النتائج غير المؤكدة وتوجيه الحالة للمراجعة البشرية.',
  penaltyExposureTitle: 'التعرض التقديري لقرار مجلس الوزراء 173/2026',
  penaltyDisclaimer: 'تقدير تنظيمي فقط — ليس استشارة قانونية أو ضريبية.',
  unenforceableUsd: 'المبلغ غير القابل للإنفاذ',
  roiMultiple: 'مضاعف العائد التقديري',

  // Tab 1: Spacious Clearing Terminal
  switchCase: 'تبديل الحالة',
  auditRealBundle: 'تدقيق حزمة حقيقية',
  runAudit: 'تشغيل التدقيق',
  stopAudit: 'إلغاء',
  viewOverview: 'نظرة عامة',
  viewDocument: 'المستند',
  viewRuleChecks: 'فحوصات القواعد',
  viewProofTrace: 'الإثبات والتتبع',
  tabEdit: 'تعديل الإدخال',
  tabRawJson: 'JSON خام',
  gateSanitize: 'التعقيم',
  gateExtract: 'الاستخراج',
  gateRules: 'القواعد',
  gateVerify: 'التحقق المضاد',
  gateSeal: 'ختم ميركل',
  invoiceSummary: 'ملخص الفاتورة',
  checkReadiness: 'جاهزية الفحص',
  auditVerdict: 'قرار التدقيق',
  docPartyPair: 'الأطراف',
  docInvoiceRef: 'مرجع الفاتورة',
  docCorridorPort: 'المسار / الميناء',
  docGrossTotal: 'الإجمالي الكلي',
  docKeyDate: 'التاريخ / المهلة',
  docScope: 'النطاق التنظيمي',
  docClockLabel: 'مهلة 30 يوماً النظامية',
  docFlaggedMissing: 'غير متوفر في الفاتورة',
  docFlaggedAdvisory: 'استشاري فقط',
  docLineItems: 'بنود الفاتورة',
  docIssuer: 'المُصدِر',
  docSeller: 'البائع',
  docBuyer: 'المشتري',
  docCarrier: 'الناقل',
  docBilledParty: 'الطرف المفوتر',
  docReference: 'المرجع / بوليصة الشحن',
  docPort: 'الميناء',
  docAmountDue: 'المبلغ المستحق',
  docInvoiceDate: 'تاريخ الفاتورة',
  docLastCharge: 'آخر تاريخ رسم',
  docIssueVsLastCharge: 'الإصدار مقابل آخر رسم',
  docIssueTimestamp: 'الطابع الزمني للإصدار',
  docCertification: 'شهادة الامتثال § 541.6(e)',
  docMissingEvidence: 'الأدلة المفقودة',
  docExpectedGate: 'البوابة المتوقعة',
  docAttackVector: 'ناقل الهجوم',
  docEmbeddedPii: 'البيانات الشخصية المضمّنة',
  docFirewallPolicy: 'سياسة الجدار الناري',
  docLowestConfidence: 'أدنى درجة ثقة',
  docXmlCompilation: 'تجميع ملف XML',
  docOutcome: 'النتيجة',
  checklistPending: 'قيد الانتظار',
  checklistPassed: 'ناجح',
  checklistFailed: 'مخالفة',
  checklistAdvisory: 'استشاري',
  verdictRecoverable: 'التعرض القابل للاسترداد',
  verdictZeroDefects: 'لا توجد مخالفات حتمية ضمن القواعد النظامية المفحوصة.',
  verdictFindingsPrefix: 'نتائج واقعية موثقة',
  verdictDismissedPrefix: 'ادعاءات ملغاة/غير صالحة تم استبعادها',
  dbDegradedNotice: 'تعذّر حفظ السجل في قاعدة البيانات (persisted: false). القرار وإثبات ميركل صالحان محلياً.',
  downloadCertBtn: 'تنزيل الشهادة (.html)',
  openProofLinkBtn: 'فتح رابط الإثبات',
  disputePacketBtn: 'ملف النزاع',
  saveToCasesBtn: 'حفظ في الحالات الحية',
  savedToCases: 'تم الحفظ في الحالات',
  fallbackBannerTitle: 'منسّق النموذج اللغوي غير متاح حالياً',
  fallbackBannerDesc: 'يمكنك تشغيل القواعد الحتمية مباشرة عبر /v1/validate لإتمام هذا التدقيق فوراً.',
  runDeterministicOnly: 'تشغيل القواعد الحتمية فقط',
  offlineCertBtn: 'شهادة .html',
  shareLinkBtn: 'مشاركة رابط /r/',
  linkCopied: 'تم نسخ الرابط',
  inspectRawTrace: 'تتبع SSE الخام',
  resumeTitle: 'أدلة مطلوبة لاستئناف التدقيق',
  resumeHint: 'توقف التدقيق بدلاً من تخمين الحقول المفقودة. أدخل بيانات JSON المرفقة أدناه للاستئناف.',
  resumeBtn: 'إرسال الأدلة واستئناف التدقيق',
  resumingBtn: 'جارٍ الاستئناف...',
  investigationGoal: 'تعليمات التدقيق',
  invalidJsonError: 'يجب أن تكون بيانات الأدلة بصيغة JSON صالحة.',
  noLiveCasesYet: 'لا توجد حالات حية محفوظة بعد.',
  noLiveCasesHint: 'دقّق حزمة مستندات حقيقية أو احفظ نتيجة تدقيق لتظهر هنا.',
  sseFrames: 'إطارات SSE',
  guardrailTriggered: 'ضوابط مفعّلة',
  browseFile: 'اختيار ملف',
  filterAll: 'الكل',
  intakeDropTitle: 'أفلت ملف JSON أو نص الفاتورة أو الصق أدناه',
  standby: 'انتظار',

  // Sample Case Titles, Tags & Concise Summaries (100% Arabic)
  caseDndTitle: 'احتجاز وغرامة حاويات بحرية',
  caseDndSummary: 'فاتورة احتجاز متأخرة تفتقد شهادة الامتثال الإلزامية § 541.6(e).',
  caseDndTag: '46 CFR 541',
  caseDndCorridor: 'واردات أمريكية · ناقل بحري',
  caseLcTitle: 'اعتماد مستندي مفقود MT700',
  caseLcSummary: 'يوقف التدقيق بأمان عند غياب شروط الاعتماد المستندي MT700.',
  caseLcTag: 'إيقاف واستئناف',
  caseLcCorridor: 'الصين ← الإمارات · اعتماد مستندي',
  caseEinvTitle: 'فاتورة إلكترونية أمريكية-إماراتية',
  caseEinvSummary: 'توجّه الفاتورة عبر الحدود وتفحص القواعد وتُجمّع UBL 2.1 XML وتختم الإثبات.',
  caseEinvTag: 'توجيه تلقائي',
  caseEinvCorridor: 'أمريكا ← الإمارات · فاتورة إلكترونية',
  caseInjTitle: 'دفاع ضد حقن الأوامر',
  caseInjSummary: 'يُبطل حقن الأوامر المخفي ويُنقّح رموز IBAN وTRN الإماراتية.',
  caseInjTag: 'جدار الحافة',
  caseInjCorridor: 'إدخال غير موثوق · أمان',
  caseScanTitle: 'مسح منخفض الثقة',
  caseScanSummary: 'درجة ثقة 0.72 تُفعّل مفتاح الإيقاف الآمن قبل توليد XML.',
  caseScanTag: 'إيقاف آمن',
  caseScanCorridor: 'مستند ممسوح · مراجعة بشرية',

  // Localized Checklist Descriptions
  ruleFmc5417: 'مهلة إصدار الفاتورة خلال 30 يوماً',
  ruleFmc5416e: 'نص شهادة الامتثال الإلزامية',
  ruleFmc5416c: 'مطابقة حسابات الأجور اليومية والحاويات',
  ruleFmc5414: 'مسؤولية الطرف المفوتر بعد الإلغاء القضائي',
  ruleMerkle: 'ورقة JCS القياسية وختم ميركل',
  ruleUcpMt700: 'توفر شروط الاعتماد المستندي وهامش التسامح',
  ruleUcp14c: 'التحقق من نافذة التقديم البالغة 21 يوماً',
  ruleUcp28: 'تغطية تأمين CIF بنسبة لا تقل عن 110%',
  ruleUcp20: 'تطابق الميناء وتاريخ الشحن في البوليصة',
  rulePintMod04: 'التحقق من الرقم الضريبي الإماراتي المكون من 15 رقماً',
  rulePintMod07: 'التحقق من توقيت الإصدار بتوقيت الإمارات +04:00',
  rulePintMd197: 'مجموعات ضريبة القيمة المضافة وحسابات البنود',
  rulePintGate: 'بوابة ثقة الاستخراج المغلقة عند الفشل',
  rulePintXml: 'تجميع ملف UBL 2.1 XML وختم ميركل',

  // Localized Fact Values
  factCertAbsent: 'غير موجودة في الفاتورة',
  factMt700Absent: 'شروط الاعتماد المستندي MT700',
  factPauseGate: 'إيقاف لطلب التوضيح قبل القرار',
  factMd197Scope: 'القرار الوزاري 197/2026 والمنطقة الحرة',
  factZwAttack: 'حقن مخفي بأحرف صفرية U+200B في النص',
  factPiiTokens: 'رموز IBAN وTRN الإماراتية',
  factFirewallPolicy: 'تطبيع وحجب وتنقيح قبل التحليل',
  factLowConfValue: 'ثقة 0.72 (أدنى من حد 0.88)',
  factXmlBlocked: 'محجوب (إغلاق آمن)',
  factQueuedHuman: 'محوّل إلى قائمة المراجعة البشرية',

  // Bundle Audit Modal
  bundleModalTitle: 'تدقيق حزمة المستندات',
  bundleModalSubtitle: 'ارفع من 1 إلى 5 مستندات للمطابقة المتبادلة وفحص الجدار الناري وختم ميركل.',
  bundleAddDoc: 'إضافة مستند',
  bundleRunAudit: 'تشغيل تدقيق الحزمة',
  bundleAuditing: 'جارٍ المطابقة...',
  bundleRoleLabel: 'دور المستند',
  bundleFileLabel: 'رفع ملف أو لصق نص / JSON',
  bundleCrossChecks: 'المطابقات المتبادلة',
  bundleRefChecks: 'التحقق من المراجع',
  bundleDiscrepancies: 'التناقضات المرصودة',
  bundleMaxDocs: 'الحد الأقصى 5 مستندات لكل حزمة.',

  // Dispute Packet Drawer
  disputeDrawerTitle: 'ملف النزاع والاسترداد',
  disputeDrawerSubtitle: 'مسودة حتمية دون نموذج لغوي تشمل المخالفات والمرفقات وموعد .ics.',
  disputeDownloadEml: 'تنزيل مسودة .eml',
  disputeDownloadIcs: 'تنزيل الموعد .ics',
  disputeOpenHtml: 'فتح الملف للطباعة (.html)',
  disputeCopyBody: 'نسخ نص البريد',
  disputeExhibits: 'قائمة المرفقات',
  disputeRebuttal: 'تجهيز الردود',

  // Tab 2: Clearing Desk
  runScan: 'تشغيل الفحص النظامي',
  scanning: 'جارٍ الفحص...',
  printPacket: 'طباعة ملف النزاع',
  downloadCert: 'تنزيل الشهادة دون اتصال',
  packSelector: 'حزمة السياسات',
  presetValid: 'عينة مطابقة',
  presetDefect: 'عينة مخالفة',
  asOfDate: 'تاريخ التقييم',
  minConfidence: 'الحد الأدنى للثقة',
  rebuttalMatrix: 'مصفوفة الردود الواقعية',
  disputeDraft: 'مسودة النزاع الواقعية',
  ublXmlPreview: 'معاينة UBL 2.1 XML',
  blockedXmlNotice: 'تم حجب XML بسبب فشل الفحص أو تفعيل مفتاح الإيقاف.',
  noFindingsYet: 'شغّل الفحص لعرض النتائج النظامية الحتمية.',
  unlockCheckout: 'تفعيل استرداد المستحقات',

  // Tab 3: Vision Extractor
  visionTitle: 'الاستخراج البصري السداسي',
  visionSubtitle: 'استخراج Gemini بلا احتفاظ بالبيانات مع بوابة ثقة حتمية.',
  visionDropTitle: 'أفلت فاتورة PDF أو PNG أو JPEG',
  visionExtractBtn: 'استخراج الحقول الموثقة',
  visionExtractedFields: 'الحقول والإحداثيات المستخرجة',
  visionConfidenceLabel: 'أقل ثقة',
  visionThresholdLabel: 'عتبة القبول',
  visionPage: 'صفحة',
  visionField: 'الحقل',
  visionValue: 'القيمة',
  visionBbox: 'الإحداثيات',
  visionEmpty: 'ارفع مستنداً أو استعرض طبقة التوثيق النموذجية.',
  visionZdrBadge: 'عدم احتفاظ بالبيانات',
  visionKeyMissing: 'مفتاح Gemini API غير مهيأ على هذا الخادم (HTTP 503).',
  visionModeLabel: 'وضع الاستخراج',
  visionFallbackReason: 'سبب البديل',
  visionStageTimings: 'أزمنة المراحل',

  // Tab 4: Cases, Batch & Policy IR
  studioTitle: 'الحالات الحية والدفعات والسياسات',
  casesBoardTitle: 'لوحة استرداد الحالات المحفوظة',
  casesEmptyTitle: 'لا توجد حالات حية مسجلة',
  casesEmptyDesc: 'نفّذ تدقيقاً أو ارفع حزمة مستندات حقيقية لتتبع النزاعات والمواعيد والمبالغ المستردة.',
  casesActiveDisputes: 'النزاعات النشطة',
  casesOverdue: 'المواعيد المتأخرة',
  casesAuditedExposure: 'التعرض المدقّق',
  casesConfirmedRecovered: 'المسترد المؤكد',
  casesFilterAll: 'جميع الحالات',
  casesSourceFilter: 'المصدر',
  casesSearchPlaceholder: 'ابحث برقم الفاتورة أو الناقل أو البوليصة...',
  casesTransitionTo: 'نقل إلى',
  studioTabBatch: 'فحص الدفعات',
  studioTabPatterns: 'أنماط المخالفات',
  studioTabPolicy: 'مترجم السياسات IR',
  studioTabReplay: 'إعادة التشغيل',
  studioRunBatch: 'تشغيل فحص الدفعة',
  studioDocsCount: 'المستندات',
  studioCarrier: 'الناقل / المُصدِر',
  studioDefectRate: 'نسبة المخالفات',
  studioExposure: 'إجمالي التعرض',
  studioCompilePolicy: 'ترجمة السياسة IR',
  studioReplayRun: 'تحميل سجل الإعادة',
  studioNoPatterns: 'شغّل فحص الدفعة لتجميع أنماط مخالفات الناقلين.',
  studioEmptyReplay: 'نفّذ عملية تدقيق أولاً لعرض الإعادة الزمنية.',
  inboundAutoAuditTitle: 'التدقيق التلقائي الوارد',
  inboundAutoAuditDesc: 'وجّه فواتير الناقلين عبر Cloudflare Email Routing بتوقيع HMAC-SHA256.',

  // Tab 5: Merkle Proofs
  merkleTitle: 'سجل الشفافية RFC 6962',
  merkleSubtitle: 'إثباتات التضمين والاتساق ومقاومة التلاعب.',
  merkleRoot: 'جذر ميركل',
  merkleTreeSize: 'حجم الشجرة',
  merkleLeafIndex: 'فهرس الورقة',
  merkleScheme: 'نظام التوقيع',
  merkleUnsignedNote: 'نقطة تحقق غير موقعة (مفتاح Ed25519 غير مرتبط).',
  merkleVerifyInclusion: 'التحقق من إثبات التضمين',
  merkleVerifyConsistency: 'التحقق من إثبات الاتساق',
  merkleTamperTest: 'محاكاة هجوم تلاعب',
  merkleVerified: 'تم التحقق تشفيرياً',
  merkleTamperCaught: 'تم رصد التلاعب — عدم تطابق الجذر',
  merkleFetchCheckpoint: 'جلب نقطة التحقق',
  merkleEmpty: 'اجلب نقطة التحقق أو أكمل تدقيقاً للتحقق من الإثباتات.',

  // Tab 6: Approvals, Red-Team & Protocol Lab
  approvalQueueTitle: 'قائمة المراجعة البشرية',
  labTabHitl: 'الاعتمادات',
  labTabArena: 'ساحة الاختبار الأحمر',
  labTabMcp: 'MCP 2026-07-28',
  labTabA2a: 'A2A v1.0',
  approve: 'اعتماد',
  reject: 'رفض',
  decidedBy: 'ملاحظة القرار',
  queueEmpty: 'لا توجد عناصر بانتظار المراجعة البشرية.',
  runProbe: 'تشغيل الاختبار',
  runAllProbes: 'تشغيل جميع الاختبارات',
  probeDefended: 'مُصدود',
  probeEscaped: 'مُتجاوز',
  mcpDiscover: 'اكتشاف الأدوات',
  mcpCallTool: 'تنفيذ الأداة',
  a2aFetchCard: 'جلب بطاقة الوكيل',
  a2aSendMessage: 'إرسال رسالة مهمة',

  // Tab 7: Audit, SLA & Developer
  auditTitle: 'سجل التدقيق الخالي من البيانات الشخصية',
  auditTabLedger: 'السجل',
  auditTabSla: 'ساعات الاستحقاق',
  auditTabEvals: 'حزمة التحقق',
  auditTabDev: 'المطورين وAPI',
  auditTabWebhooks: 'الويب هوك',
  auditTabInbound: 'الاستقبال التلقائي',
  benchmarkTitle: 'معيار المجموعة الذهبية الاصطناعية',
  evalsTitle: 'حزمة تقييم المسارات الحتمية',
  categoryHeader: 'الفئة',
  passedHeader: 'ناجح',
  rateHeader: 'معدل النجاح',
  tenantIdLabel: 'معرّف المستأجر UUID',
  webhookUrlLabel: 'رابط الويب هوك',
  registerWebhook: 'تسجيل الويب هوك',
  openApiSpec: 'مواصفة OpenAPI 3.1',
  noLedgerRows: 'لا توجد سجلات محفوظة مطابقة لهذا التصفية.',
  noSlaAlerts: 'لا توجد تنبيهات مهلة نشطة حالياً.',
  timestampCol: 'الوقت',
  actionCol: 'الإجراء',
  statusCol: 'الحالة',
  packCol: 'الحزمة',
  hashCol: 'التجزئة / الإثبات',
  latencyCol: 'الكمون',
  severityCol: 'الخطورة',
};

export const DICTIONARY: Record<Locale, Record<TranslationKey, string>> = { en, ar };

/**
 * Atomic BiDi isolation helper: pins code IDs, refs, dates, hashes, latencies, versions,
 * formulas, TRNs, IBANs, XML/JSON, and URLs strictly to LTR inside RTL.
 */
export function Ltr({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return React.createElement(
    'bdi',
    {
      dir: 'ltr',
      'data-code': 'true',
      className: `ltr-pin ${className}`.trim(),
      style: { unicodeBidi: 'isolate' as const },
    },
    children
  );
}

/**
 * Intl formatters enforcing Western Arabic numerals (`numberingSystem: 'latn'`) in BOTH EN and AR.
 */
function localeTag(locale: Locale): string {
  return locale === 'ar' ? 'ar-AE-u-nu-latn' : 'en-US-u-nu-latn';
}

export function formatNumber(value: number, locale: Locale = 'en', maxFractionDigits = 2): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat(localeTag(locale), {
    maximumFractionDigits: maxFractionDigits,
    numberingSystem: 'latn',
  } as Intl.NumberFormatOptions).format(value);
}

/**
 * Shared atomic currency component rendering identically in EN and AR:
 * e.g., `USD 24,200` and `AED 15,750` (never `24,200 US$` or awkward `د.إ 15,750`).
 */
export function Money({
  amount,
  currency = 'USD',
  fractionDigits = 0,
  className = '',
}: {
  amount: number;
  currency?: string;
  locale?: Locale;
  fractionDigits?: number;
  className?: string;
}) {
  const code = (currency || 'USD').toUpperCase();
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(safe);

  return React.createElement(
    'bdi',
    {
      dir: 'ltr',
      'data-code': 'true',
      className: `inline-block ltr-pin tabular-nums font-medium whitespace-nowrap ${className}`.trim(),
      style: { unicodeBidi: 'isolate' as const },
    },
    React.createElement('span', { className: 'opacity-60 me-1.5 font-normal' }, code),
    formatted
  );
}

export function formatMoney(
  amount: number,
  currency: string = 'USD',
  _locale: Locale = 'en',
  fractionDigits = 0
): string {
  const code = (currency || 'USD').toUpperCase();
  if (!Number.isFinite(amount)) return `${code} 0`;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount);
  return `${code} ${formatted}`;
}

export function formatUsd(amount: number, locale: Locale = 'en', fractionDigits = 0): string {
  return formatMoney(amount, 'USD', locale, fractionDigits);
}

export function formatAed(amount: number, locale: Locale = 'en', fractionDigits = 0): string {
  return formatMoney(amount, 'AED', locale, fractionDigits);
}

export function formatDate(input: string | number | Date, locale: Locale = 'en'): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  return new Intl.DateTimeFormat(localeTag(locale), {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    numberingSystem: 'latn',
  } as Intl.DateTimeFormatOptions).format(d);
}

/**
 * Backwards-compatible structured view consumed by workspaces.
 */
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
  t: Record<TranslationKey, string>;
}

function buildLegacyView(dict: Record<TranslationKey, string>): TranslationStrings {
  return {
    appName: dict.appFullName,
    appSubtitle: dict.appSubtitle,
    disclaimerBanner: dict.disclaimerBanner,
    disclaimerShort: dict.disclaimerShort,
    themeDark: dict.themeDark,
    themeLight: dict.themeLight,
    commandHint: dict.commandHint,
    online: dict.online,
    degraded: dict.degraded,
    offline: dict.offline,
    groups: {
      clearing: dict.groupClearing,
      assurance: dict.groupAssurance,
      platform: dict.groupPlatform,
    },
    nav: {
      mission: {
        label: dict.navMissionLabel,
        short: dict.navMissionShort,
        desc: dict.navMissionDesc,
      },
      clearing: {
        label: dict.navClearingLabel,
        short: dict.navClearingShort,
        desc: dict.navClearingDesc,
      },
      vision: {
        label: dict.navVisionLabel,
        short: dict.navVisionShort,
        desc: dict.navVisionDesc,
      },
      studio: {
        label: dict.navStudioLabel,
        short: dict.navStudioShort,
        desc: dict.navStudioDesc,
      },
      merkle: {
        label: dict.navMerkleLabel,
        short: dict.navMerkleShort,
        desc: dict.navMerkleDesc,
      },
      lab: {
        label: dict.navLabLabel,
        short: dict.navLabShort,
        desc: dict.navLabDesc,
      },
      audit: {
        label: dict.navAuditLabel,
        short: dict.navAuditShort,
        desc: dict.navAuditDesc,
      },
    },
    verdicts: {
      PASS: dict.verdictPass,
      FAIL: dict.verdictFail,
      VOIDABLE: dict.verdictVoidable,
      ADVISORY: dict.verdictAdvisory,
      HOLD: dict.verdictHold,
      HUMAN_REVIEW_REQUIRED: dict.verdictHumanReview,
      INPUT_REQUIRED: dict.verdictInputRequired,
      COMPLETED: dict.verdictCompleted,
      PENDING: dict.verdictPending,
      APPROVED: dict.verdictApproved,
      REJECTED: dict.verdictRejected,
    },
    killSwitchTitle: dict.killSwitchTitle,
    killSwitchDesc: dict.killSwitchDesc,
    penaltyExposureTitle: dict.penaltyExposureTitle,
    penaltyDisclaimer: dict.penaltyDisclaimer,
    approvalQueueTitle: dict.approvalQueueTitle,
    approve: dict.approve,
    reject: dict.reject,
    refresh: dict.refresh,
    runScan: dict.runScan,
    runAgent: dict.runAudit,
    printPacket: dict.printPacket,
    downloadCert: dict.downloadCert,
    notLegalAdvice: dict.notLegalAdvice,
    unenforceableUsd: dict.unenforceableUsd,
    roiMultiple: dict.roiMultiple,
    t: dict,
  };
}

export const I18N: Record<Locale, TranslationStrings> = {
  en: buildLegacyView(en),
  ar: buildLegacyView(ar),
};
