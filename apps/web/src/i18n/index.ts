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
 * TypeScript enforces that `ar: Record<keyof typeof en, string>` defines every single key.
 */
export const en = {
  // Brand & Positioning
  appName: 'Sentinel',
  appFullName: 'Sentinel Gateway',
  appSubtitle: '5-Gate Neuro-Symbolic Clearinghouse',
  disclaimerBanner:
    'Automated Invoice Verification, Cryptographic Archiving & Factual Draft Generation — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.',
  disclaimerShort: 'Factual verification & archiving only — not legal advice.',
  disclaimerFooter:
    'Not legal advice · Not a bank · Not a customs broker · Not an FTA-accredited ASP',
  notLegalAdvice: 'Factual Draft — Not Legal Advice',
  guardrailLabel: 'Guardrail',
  guardrailValue: 'C >= 0.88 · Fail-Closed',
  privacyLabel: 'Privacy & Proof',
  privacyValue: 'ZDR · RFC 8785 / Merkle',
  sampleTag: 'Sample',

  // Chrome & Controls
  themeDark: 'Obsidian',
  themeLight: 'Paper Light',
  switchToLight: 'Switch to Paper Light',
  switchToDark: 'Switch to Obsidian Dark',
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Expand sidebar',
  openNav: 'Open navigation',
  closeNav: 'Close navigation',
  commandHint: 'Jump...',
  commandPlaceholder: 'Jump to workspace, switch theme, or toggle EN / AR...',
  noCommands: 'No matching commands.',
  preferences: 'Preferences',
  online: 'Live',
  connecting: 'Connecting...',
  degraded: 'Degraded',
  offline: 'Offline · Retry',
  retry: 'Retry health check',
  refresh: 'Refresh',
  close: 'Close',
  copy: 'Copy',
  copied: 'Copied',
  copyActionFailed: 'Copy failed. Check browser clipboard permissions and try again.',
  proofActionsTitle: 'Proof & Actions',
  copyMerkleRoot: 'Copy Hash',
  verifyProofReceipt: 'Verify Proof',
  exportAuditJson: 'Export JSON',
  proofActionFailed: 'The proof action could not be completed. Check browser permissions and try again.',
  apply: 'Apply',
  cancel: 'Cancel',
  submit: 'Submit',
  reset: 'Reset',
  reloadView: 'Reload View',
  errorTitle: 'Workspace Recovery',
  errorDesc:
    'An unexpected rendering error occurred in this workspace. Your gateway and ledger records are unaffected.',
  loadingWorkspace: 'Loading workspace...',
  kbdHints: 'Up/Down Navigate · Enter Run · Cmd+K Jump',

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
  navMissionShort: 'Agent',
  navMissionDesc: '5-gate neuro-symbolic audit, counter-verify & Merkle seal',
  navClearingLabel: 'Clearing Desk',
  navClearingShort: 'Clearing',
  navClearingDesc: 'Multi-pack scanner, statutory clocks & factual dispute drafts',
  navVisionLabel: 'Vision Extractor',
  navVisionShort: 'Vision',
  navVisionDesc: '6-tuple grounding & Zero Data Retention telemetry',
  navStudioLabel: 'Fleet Batch & IR',
  navStudioShort: 'Batch & IR',
  navStudioDesc: '50-doc fleet audit, defect history & replay diff',
  navMerkleLabel: 'Merkle Proofs',
  navMerkleShort: 'Proofs',
  navMerkleDesc: 'RFC 6962 inclusion, tamper test & consistency log',
  navLabLabel: 'Approvals & Lab',
  navLabShort: 'Assurance',
  navLabDesc: 'Human review queue, red-team arena, MCP & A2A lab',
  navAuditLabel: 'Audit & Developer',
  navAuditShort: 'Platform',
  navAuditDesc: 'SLA clocks, golden corpus evals, webhooks & OpenAPI 3.1',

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
  readyForAudit: 'Ready for Audit',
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

  // Tab 1: Clearing Terminal (AgentMissionControl)
  activeQueue: 'Active Queue',
  selectedExposure: 'Selected Exposure',
  exposureAtRisk: 'Exposure At Risk',
  statutoryRegime: 'Statutory Regime',
  queueTotalExposure: 'Queue Total Exposure',
  gateIdle: 'Idle',
  gateRunning: 'Running',
  gatePassed: 'Passed',
  gateEscalated: 'Escalated',
  historicalVacatedTitle: 'Historical / Vacated Regulatory Context (Non-Enforced)',
  advisoryLabel: 'ADVISORY',
  historicalVacatedDescription: 'Post-vacatur billed-party privity — advisory only; not enforced.',
  filterAll: 'All',
  filterDnd: 'D&D',
  filterLc: 'LC',
  filterEinv: 'E-Inv',
  auditOwnInvoice: '+ Audit Your Own Invoice',
  intakeModalTitle: 'Audit Your Own Invoice',
  intakeModalSubtitle: 'Stateless intake under Zero Data Retention (store: false).',
  intakeDropTitle: 'Drop a JSON invoice, text notice, or paste below',
  intakeDropHint: 'Supports JSON, plain text, or PDF metadata notes.',
  browseFile: 'Browse file',
  runAgent: 'Run Autonomous Audit',
  stopAudit: 'Cancel',
  viewDefectHistory: 'View Defect History',
  gateSanitize: 'Sanitize',
  gateExtract: 'Extract',
  gateRules: 'Rules',
  gateVerify: 'Counter-Verify',
  gateSeal: 'Merkle Seal',
  tabDocument: 'Document',
  tabEdit: 'Edit',
  tabRawJson: 'Raw JSON',
  docClockLabel: '30-Day Statutory Window',
  docDaysElapsed: 'days elapsed',
  docFlaggedMissing: 'Flagged Missing',
  docFlaggedAdvisory: 'Advisory Only',
  docLineItems: 'Line Items',
  docIssuer: 'Issuer',
  docCarrier: 'Carrier',
  docBilledParty: 'Billed Party',
  docReference: 'Ref / BoL',
  docInvoiceNumber: 'Invoice #',
  docAmountDue: 'Amount Due',
  docPort: 'Port',
  docInvoiceDate: 'Invoice Date',
  docLastCharge: 'Last Charge',
  notProvided: 'Not provided',
  statutoryChecklist: 'Statutory Rule Checklist',
  checklistPending: 'Pending',
  checklistRunning: 'Running',
  checklistPassed: 'Passed',
  checklistViolation: 'Violation',
  checklistEscalated: 'Escalated',
  verdictCleared: 'CLEARED',
  verdictBlocked: 'BLOCKED',
  verdictEscalated: 'ESCALATED',
  eventPlan: 'Plan',
  eventRuleGate: 'Rule Gate',
  eventObservation: 'Observation',
  eventCounterVerify: 'Counter-Verify',
  eventGuardrail: 'Guardrail',
  eventInputRequired: 'Input Required',
  eventMerkleSeal: 'Merkle Seal',
  eventStep: 'Step',
  auditFailed: 'Audit failed.',
  evidencePatchJson: 'Evidence patch JSON',
  lineItem: 'Line',
  quantityShort: 'Qty',
  rule5417: '30-day VOCC invoice issuance deadline',
  rule5416e: 'Mandatory compliance certification text',
  rule5416c: 'Daily rate and container arithmetic match',
  ruleRfc6962: 'JCS canonical leaf and Merkle proof',
  verdictRecoverable: 'Recoverable Exposure',
  verdictZeroDefects: 'Zero deterministic defects across evaluated statutory rules.',
  verdictFindingsPrefix: 'factual finding(s) documented',
  verdictDismissedPrefix: 'vacated/invalid claim(s) dismissed',
  dbDegradedNotice: 'Edge ledger write degraded (persisted: false). Verdict and Merkle proof remain valid locally.',
  offlineCertBtn: 'Offline Cert .html',
  shareLinkBtn: 'Share /r/ Link',
  linkCopied: 'Link Copied',
  inspectRawTrace: 'Inspect Raw Trace',
  hideRawTrace: 'Hide Raw Trace',
  resumeTitle: 'Evidence Required to Resume',
  resumeHint: 'Audit paused instead of guessing absent fields. Supply the missing evidence JSON below.',
  resumeBtn: 'Submit Evidence & Resume',
  resumingBtn: 'Resuming...',
  investigationGoal: 'Audit instruction',
  invalidJsonError: 'Evidence patch must be valid JSON.',
  emptyQueue: 'No cases match this filter.',
  clearFilter: 'Show All Cases',
  standby: 'Standby',
  sseFrames: 'SSE Frames',
  guardrailTriggered: 'Guardrail(s)',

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
  visionEmpty: 'Upload a synthetic document or inspect the sample grounding overlay.',
  visionZdrBadge: 'Zero Data Retention',
  visionKeyMissing: 'Gemini API key is not configured on this edge worker (HTTP 503).',

  // Tab 4: Fleet Batch & Policy IR
  studioTitle: 'Fleet Batch Audit & Policy IR',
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
  appSubtitle: 'غرفة مقاصة تجارية عصبية رمزية بخمس بوابات',
  disclaimerBanner:
    'التحقق الآلي من الفواتير والأرشفة التشفيرية وإعداد المسودات الواقعية فقط — ليست استشارة قانونية، وليست مصرفاً، وليست وسيطاً جمركياً، وليست مزود خدمة معتمداً لدى الهيئة الاتحادية للضرائب.',
  disclaimerShort: 'تحقق وأرشفة واقعية فقط — ليست استشارة قانونية.',
  disclaimerFooter:
    'ليست استشارة قانونية · ليست مصرفاً · ليست وسيطاً جمركياً · ليست مزود خدمة معتمداً لدى الهيئة الاتحادية للضرائب',
  notLegalAdvice: 'مسودة واقعية — ليست استشارة قانونية',
  guardrailLabel: 'الضابط الآمن',
  guardrailValue: 'C >= 0.88 · إغلاق آمن',
  privacyLabel: 'الخصوصية والإثبات',
  privacyValue: 'ZDR · RFC 8785 / Merkle',
  sampleTag: 'عينة',

  // Chrome & Controls
  themeDark: 'أوبسيديان',
  themeLight: 'ورقي فاتح',
  switchToLight: 'التبديل إلى الوضع الفاتح',
  switchToDark: 'التبديل إلى وضع أوبسيديان الداكن',
  collapseSidebar: 'طي القائمة الجانبية',
  expandSidebar: 'توسيع القائمة الجانبية',
  openNav: 'فتح القائمة',
  closeNav: 'إغلاق القائمة',
  commandHint: 'انتقال...',
  commandPlaceholder: 'انتقل إلى مساحة عمل، بدّل السمة، أو غيّر اللغة...',
  noCommands: 'لا توجد أوامر مطابقة.',
  preferences: 'التفضيلات',
  online: 'متصل',
  connecting: 'جارٍ الاتصال...',
  degraded: 'أداء منخفض',
  offline: 'غير متصل · إعادة المحاولة',
  retry: 'إعادة فحص الاتصال',
  refresh: 'تحديث',
  close: 'إغلاق',
  copy: 'نسخ',
  copied: 'تم النسخ',
  copyActionFailed: 'تعذر النسخ. تحقق من أذونات الحافظة في المتصفح وحاول مجدداً.',
  proofActionsTitle: 'الإثبات والإجراءات',
  copyMerkleRoot: 'نسخ بصمة ميركل',
  verifyProofReceipt: 'التحقق من الإثبات',
  exportAuditJson: 'تصدير حزمة التدقيق',
  proofActionFailed: 'تعذر إكمال إجراء الإثبات. تحقق من أذونات المتصفح وحاول مجدداً.',
  apply: 'تطبيق',
  cancel: 'إلغاء',
  submit: 'إرسال',
  reset: 'إعادة ضبط',
  reloadView: 'إعادة تحميل العرض',
  errorTitle: 'استعادة مساحة العمل',
  errorDesc: 'حدث خطأ غير متوقع أثناء عرض هذه الواجهة. بيانات البوابة والسجل لم تتأثر.',
  loadingWorkspace: 'جارٍ تحميل مساحة العمل...',
  kbdHints: 'الأسهم للتنقل · Enter للتشغيل · Cmd+K للقفز',

  // Health popover
  healthTitle: 'قياسات بوابة الحافة',
  httpStatus: 'حالة HTTP',
  specification: 'المواصفة',
  serverTimingLabel: 'توزيع المراحل (Server-Timing)',
  roundTrip: 'زمن الاستجابة الكلي',
  noServerTiming: 'لا يتوفر ترويسة Server-Timing.',
  apiBaseOverride: 'تجاوز رابط API الأساسي',
  sameOriginDefault: 'نفس النطاق (افتراضي)',

  // Nav groups
  groupClearing: 'المقاصة',
  groupAssurance: 'الضمان',
  groupPlatform: 'المنصة',

  // Nav workspaces (7 tabs)
  navMissionLabel: 'منصة المقاصة',
  navMissionShort: 'الوكيل',
  navMissionDesc: 'تدقيق خماسي المراحل وتحقق مضاد وختم ميركل',
  navClearingLabel: 'مكتب المقاصة',
  navClearingShort: 'المقاصة',
  navClearingDesc: 'فحص متعدد الحزم والساعات النظامية ومسودات النزاع',
  navVisionLabel: 'مستخرج الرؤية',
  navVisionShort: 'الرؤية',
  navVisionDesc: 'الإحداثيات السداسية والاستخراج دون احتفاظ بالبيانات',
  navStudioLabel: 'الدفعات والسياسات',
  navStudioShort: 'الدفعات',
  navStudioDesc: 'فحص 50 مستنداً وسجل أنماط الناقلين وإعادة التشغيل',
  navMerkleLabel: 'إثباتات ميركل',
  navMerkleShort: 'الإثباتات',
  navMerkleDesc: 'إثباتات RFC 6962 واختبار التلاعب وسجل الاتساق',
  navLabLabel: 'الاعتمادات والمختبر',
  navLabShort: 'الضمان',
  navLabDesc: 'المراجعة البشرية وساحة الاختبار ومختبر MCP و A2A',
  navAuditLabel: 'التدقيق والمطورين',
  navAuditShort: 'المنصة',
  navAuditDesc: 'ساعات الاستحقاق ونتائج التقييم والويب هوك وOpenAPI',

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

  // Tab 1: Clearing Terminal
  activeQueue: 'قائمة العمل النشطة',
  selectedExposure: 'التعرض المحدد',
  exposureAtRisk: 'التعرض المعرّض للمخاطر',
  statutoryRegime: 'النظام النظامي',
  queueTotalExposure: 'إجمالي تعرض القائمة',
  gateIdle: 'خامل',
  gateRunning: 'قيد التنفيذ',
  gatePassed: 'اجتاز',
  gateEscalated: 'مصعّد',
  historicalVacatedTitle: 'السياق التنظيمي التاريخي / الملغى (غير مطبّق)',
  advisoryLabel: 'استرشادي',
  historicalVacatedDescription: 'علاقة الطرف المفوتر بعد الإلغاء القضائي — استرشادي فقط؛ غير مطبّق.',
  filterAll: 'الكل',
  filterDnd: 'غرامة حاويات',
  filterLc: 'اعتماد مستندي',
  filterEinv: 'فاتورة إلكترونية',
  auditOwnInvoice: '+ دقّق فاتورتك الخاصة',
  intakeModalTitle: 'تدقيق فاتورتك الخاصة',
  intakeModalSubtitle: 'استقبال بلا احتفاظ بالبيانات (store: false).',
  intakeDropTitle: 'أفلت ملف JSON أو نص الفاتورة أو الصق أدناه',
  intakeDropHint: 'يدعم JSON والنص العادي وملاحظات PDF.',
  browseFile: 'اختيار ملف',
  runAgent: 'تشغيل التدقيق الذاتي',
  stopAudit: 'إلغاء',
  viewDefectHistory: 'عرض سجل المخالفات',
  gateSanitize: 'التعقيم',
  gateExtract: 'الاستخراج',
  gateRules: 'القواعد',
  gateVerify: 'التحقق المضاد',
  gateSeal: 'ختم ميركل',
  tabDocument: 'المستند',
  tabEdit: 'تعديل',
  tabRawJson: 'JSON خام',
  docClockLabel: 'مهلة 30 يوماً النظامية',
  docDaysElapsed: 'يوماً منقضياً',
  docFlaggedMissing: 'حقل إلزامي مفقود',
  docFlaggedAdvisory: 'استشاري فقط',
  docLineItems: 'بنود الفاتورة',
  docIssuer: 'المُصدِر',
  docCarrier: 'الناقل',
  docBilledParty: 'الطرف المفوتر',
  docReference: 'المرجع / بوليصة الشحن',
  docInvoiceNumber: 'رقم الفاتورة',
  docAmountDue: 'المبلغ المستحق',
  docPort: 'الميناء',
  docInvoiceDate: 'تاريخ الفاتورة',
  docLastCharge: 'آخر تاريخ رسم',
  notProvided: 'غير متاح',
  statutoryChecklist: 'قائمة التحقق النظامية',
  checklistPending: 'قيد الانتظار',
  checklistRunning: 'قيد التنفيذ',
  checklistPassed: 'اجتاز',
  checklistViolation: 'مخالفة',
  checklistEscalated: 'مصعّد',
  verdictCleared: 'تمت التصفية',
  verdictBlocked: 'محظور',
  verdictEscalated: 'مصعّد للمراجعة',
  eventPlan: 'الخطة',
  eventRuleGate: 'بوابة القواعد',
  eventObservation: 'النتيجة',
  eventCounterVerify: 'التحقق المضاد',
  eventGuardrail: 'الضابط الوقائي',
  eventInputRequired: 'الأدلة مطلوبة',
  eventMerkleSeal: 'ختم ميركل',
  eventStep: 'الخطوة',
  auditFailed: 'تعذر إكمال التدقيق.',
  evidencePatchJson: 'بيانات الأدلة بصيغة JSON',
  lineItem: 'بند',
  quantityShort: 'الكمية',
  rule5417: 'المهلة النظامية لإصدار فاتورة الناقل خلال 30 يوماً',
  rule5416e: 'نص شهادة الامتثال الإلزامية',
  rule5416c: 'تطابق السعر اليومي والحسابات الخاصة بالحاويات',
  ruleRfc6962: 'ورقة معيارية وفق JCS وإثبات ميركل',
  verdictRecoverable: 'التعرض القابل للاسترداد',
  verdictZeroDefects: 'لا توجد مخالفات حتمية ضمن القواعد النظامية المفحوصة.',
  verdictFindingsPrefix: 'نتائج واقعية موثقة',
  verdictDismissedPrefix: 'ادعاءات ملغاة/غير صالحة تم استبعادها',
  dbDegradedNotice: 'تعذّر حفظ السجل في قاعدة البيانات (persisted: false). القرار وإثبات ميركل صالحان محلياً.',
  offlineCertBtn: 'شهادة دون اتصال .html',
  shareLinkBtn: 'مشاركة رابط /r/',
  linkCopied: 'تم نسخ الرابط',
  inspectRawTrace: 'فحص التتبع الخام',
  hideRawTrace: 'إخفاء التتبع الخام',
  resumeTitle: 'أدلة مطلوبة لاستئناف التدقيق',
  resumeHint: 'توقف التدقيق بدلاً من تخمين الحقول المفقودة. أدخل بيانات JSON المرفقة أدناه للاستئناف.',
  resumeBtn: 'إرسال الأدلة واستئناف التدقيق',
  resumingBtn: 'جارٍ الاستئناف...',
  investigationGoal: 'تعليمات التدقيق',
  invalidJsonError: 'يجب أن تكون بيانات الأدلة بصيغة JSON صالحة.',
  emptyQueue: 'لا توجد حالات مطابقة لهذا التصفية.',
  clearFilter: 'عرض جميع الحالات',
  standby: 'انتظار',
  sseFrames: 'إطارات SSE',
  guardrailTriggered: 'ضوابط مفعّلة',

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

  // Tab 4: Fleet Batch & Policy IR
  studioTitle: 'التدقيق الجماعي ومترجم السياسات',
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
 * BiDi isolation helper: pins code IDs, refs, dates, hashes, latencies, versions,
 * formulas, TRNs, IBANs, XML/JSON, URLs, and English fixture identifiers to LTR inside RTL.
 */
export function Ltr({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return React.createElement(
    'span',
    {
      dir: 'ltr',
      translate: 'no',
      className: `ltr-pin notranslate tabular-nums ${className}`.trim(),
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

export function formatMoney(
  amount: number,
  currency: string = 'USD',
  locale: Locale = 'en',
  fractionDigits = 0
): string {
  const code = (currency || 'USD').toUpperCase();
  const label = code === 'USD' ? 'US$' : code;
  const value = Number.isFinite(amount) ? amount : 0;
  return `${label} ${formatNumber(value, locale, fractionDigits)}`;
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
 * Backwards-compatible structured view consumed by Tabs 2–7 and legacy call sites.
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
    runAgent: dict.runAgent,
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
