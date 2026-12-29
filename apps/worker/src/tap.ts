import {
  appendMemoryTransparencyLeaf,
  getConsensusLedgerStub,
  type ConsensusLedgerBinding,
} from './consensusLedger';

const TAP_TAGS = ['agent-browser-auth', 'agent-payer-auth', 'web-bot-auth'] as const;
const TAP_JWKS_URL = 'https://mcp.visa.com/.well-known/jwks';
const TAP_NONCE_TTL_MS = 8 * 60 * 1000;
const TAP_MAX_NONCES = 4096;

type TapTag = (typeof TAP_TAGS)[number];
type SfValue =
  | { type: 'string'; value: string }
  | { type: 'integer'; value: number }
  | { type: 'decimal'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'bytes'; value: string }
  | { type: 'token'; value: string };

interface SfParameter {
  name: string;
  value: SfValue;
}

interface SignatureComponent {
  identifier: string;
  parameters: SfParameter[];
}

interface SignatureInput {
  label: string;
  components: SignatureComponent[];
  parameters: SfParameter[];
}

interface TapJwk extends JsonWebKey {
  kid?: string;
  kty?: string;
  crv?: string;
  use?: string;
  alg?: string;
  key_ops?: string[];
}

export interface TapVerificationInput {
  method: string;
  url: string;
  headers: Headers;
  jwks?: unknown;
}

export type TapVerificationResult =
  | {
      verified: true;
      protocol: 'visa-tap-rfc9421';
      tag: TapTag;
      keyid: string;
      nonce: string;
      verifiedAt: string;
    }
  | {
      verified: false;
      status: 401 | 403;
      error: string;
    };

const seenTapNonces = new Map<string, number>();
let cachedVisaJwks: { value: unknown; expiresAt: number } | undefined;
let pendingVisaJwks: Promise<unknown | null> | undefined;

export function resetTapVerificationStateForTests(): void {
  seenTapNonces.clear();
  cachedVisaJwks = undefined;
  pendingVisaJwks = undefined;
}

function failure(status: 401 | 403, error: string): TapVerificationResult {
  return { verified: false, status, error };
}

function splitDictionary(value: string): string[] | null {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === '(') depth++;
    else if (char === ')') {
      if (--depth < 0) return null;
    } else if (char === ',' && depth === 0) {
      items.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quoted || escaped || depth !== 0) return null;
  items.push(value.slice(start).trim());
  return items.every(Boolean) ? items : null;
}

function readQuotedString(source: string, cursor: { position: number }): string | null {
  if (source[cursor.position] !== '"') return null;
  cursor.position++;
  let value = '';
  while (cursor.position < source.length) {
    const char = source[cursor.position++];
    if (char === '"') return value;
    if (char === '\\') {
      const escaped = source[cursor.position++];
      if (escaped !== '"' && escaped !== '\\') return null;
      value += escaped;
    } else {
      const code = char.charCodeAt(0);
      if (code < 0x20 || code > 0x7e) return null;
      value += char;
    }
  }
  return null;
}

function readBareValue(source: string, cursor: { position: number }): SfValue | null {
  if (source[cursor.position] === '"') {
    const value = readQuotedString(source, cursor);
    return value === null ? null : { type: 'string', value };
  }

  const remaining = source.slice(cursor.position);
  const boolean = /^\?([01])/.exec(remaining);
  if (boolean) {
    cursor.position += boolean[0].length;
    return { type: 'boolean', value: boolean[1] === '1' };
  }

  if (source[cursor.position] === ':') {
    const end = source.indexOf(':', cursor.position + 1);
    if (end < 0) return null;
    const encoded = source.slice(cursor.position + 1, end);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) return null;
    cursor.position = end + 1;
    return { type: 'bytes', value: encoded };
  }

  const number = /^-?(?:0|[1-9]\d*)(?:\.\d{1,3})?/.exec(remaining);
  if (number) {
    const value = Number(number[0]);
    if (!Number.isFinite(value) || Math.abs(value) > 999999999999999) return null;
    cursor.position += number[0].length;
    if (number[0].includes('.')) {
      return { type: 'decimal', value: number[0] };
    }
    if (!Number.isSafeInteger(value)) return null;
    return { type: 'integer', value };
  }

  const token = /^[A-Za-z*][A-Za-z0-9!#$%&'*+.^_`|~-]*/.exec(remaining);
  if (token) {
    cursor.position += token[0].length;
    return { type: 'token', value: token[0] };
  }
  return null;
}

function readParameters(source: string, cursor: { position: number }): SfParameter[] | null {
  const parameters: SfParameter[] = [];
  const seen = new Set<string>();
  while (cursor.position < source.length) {
    const beforeWhitespace = cursor.position;
    while (source[cursor.position] === ' ' || source[cursor.position] === '\t') cursor.position++;
    if (source[cursor.position] !== ';') {
      cursor.position = beforeWhitespace;
      break;
    }
    cursor.position++;
    while (source[cursor.position] === ' ' || source[cursor.position] === '\t') cursor.position++;
    const nameMatch = /^[a-z*][a-z0-9_.*-]*/.exec(source.slice(cursor.position));
    if (!nameMatch || seen.has(nameMatch[0])) return null;
    const name = nameMatch[0];
    seen.add(name);
    cursor.position += name.length;
    let parameterValue: SfValue = { type: 'boolean', value: true };
    if (source[cursor.position] === '=') {
      cursor.position++;
      const value = readBareValue(source, cursor);
      if (!value) return null;
      parameterValue = value;
    }
    parameters.push({ name, value: parameterValue });
  }
  return parameters;
}

function parseSignatureInputValue(label: string, source: string): SignatureInput | null {
  const cursor = { position: 0 };
  while (source[cursor.position] === ' ' || source[cursor.position] === '\t') cursor.position++;
  if (source[cursor.position++] !== '(') return null;
  const components: SignatureComponent[] = [];
  while (cursor.position < source.length) {
    while (source[cursor.position] === ' ' || source[cursor.position] === '\t') cursor.position++;
    if (source[cursor.position] === ')') {
      cursor.position++;
      break;
    }
    const identifier = readQuotedString(source, cursor);
    if (!identifier || identifier !== identifier.toLowerCase()) return null;
    const parameters = readParameters(source, cursor);
    if (!parameters) return null;
    components.push({ identifier, parameters });
    if (source[cursor.position] !== ' ' && source[cursor.position] !== '\t' && source[cursor.position] !== ')') {
      return null;
    }
  }
  if (components.length === 0) return null;
  const parameters = readParameters(source, cursor);
  if (!parameters) return null;
  while (source[cursor.position] === ' ' || source[cursor.position] === '\t') cursor.position++;
  if (cursor.position !== source.length) return null;
  return { label, components, parameters };
}

function parseSignatureInputs(value: string): SignatureInput[] | null {
  const entries = splitDictionary(value);
  if (!entries) return null;
  const parsed: SignatureInput[] = [];
  const labels = new Set<string>();
  for (const entry of entries) {
    const equalIndex = entry.indexOf('=');
    if (equalIndex <= 0) return null;
    const label = entry.slice(0, equalIndex).trim();
    if (!/^[a-z*][a-z0-9_.*-]*$/.test(label) || labels.has(label)) return null;
    labels.add(label);
    const input = parseSignatureInputValue(label, entry.slice(equalIndex + 1).trim());
    if (!input) return null;
    parsed.push(input);
  }
  return parsed;
}

function parseSignatureValues(value: string): Map<string, ArrayBuffer> | null {
  const entries = splitDictionary(value);
  if (!entries) return null;
  const parsed = new Map<string, ArrayBuffer>();
  for (const entry of entries) {
    const equalIndex = entry.indexOf('=');
    if (equalIndex <= 0) return null;
    const label = entry.slice(0, equalIndex).trim();
    if (!/^[a-z*][a-z0-9_.*-]*$/.test(label) || parsed.has(label)) return null;
    const encoded = entry.slice(equalIndex + 1).trim();
    const match = /^:([A-Za-z0-9+/]*={0,2}):(?:\s*;.*)?$/.exec(encoded);
    if (!match || match[1].length % 4 === 1) return null;
    try {
      const binary = atob(match[1] + '='.repeat((4 - (match[1].length % 4)) % 4));
      const bytes = new ArrayBuffer(binary.length);
      const byteView = new Uint8Array(bytes);
      for (let i = 0; i < binary.length; i++) byteView[i] = binary.charCodeAt(i);
      parsed.set(label, bytes);
    } catch {
      return null;
    }
  }
  return parsed;
}

function serializeSfString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function serializeParameters(parameters: SfParameter[]): string {
  return parameters
    .map(({ name, value }) => {
      if (value.type === 'boolean' && value.value) return `;${name}`;
      if (value.type === 'boolean') return `;${name}=?0`;
      if (value.type === 'string') return `;${name}=${serializeSfString(value.value)}`;
      if (value.type === 'bytes') return `;${name}=:${value.value}:`;
      return `;${name}=${value.value}`;
    })
    .join('');
}

function serializeBareValue(value: SfValue): string {
  if (value.type === 'string') return serializeSfString(value.value);
  if (value.type === 'boolean') return value.value ? '?1' : '?0';
  if (value.type === 'bytes') return `:${value.value}:`;
  if (value.type === 'decimal') return value.value;
  return String(value.value);
}

function serializeStructuredFieldMember(value: string): string | null {
  const cursor = { position: 0 };
  while (value[cursor.position] === ' ' || value[cursor.position] === '\t') cursor.position++;
  let serialized: string;
  if (value[cursor.position] === '(') {
    cursor.position++;
    const items: string[] = [];
    while (cursor.position < value.length) {
      while (value[cursor.position] === ' ' || value[cursor.position] === '\t') cursor.position++;
      if (value[cursor.position] === ')') {
        cursor.position++;
        break;
      }
      const item = readBareValue(value, cursor);
      if (!item) return null;
      const parameters = readParameters(value, cursor);
      if (!parameters) return null;
      items.push(`${serializeBareValue(item)}${serializeParameters(parameters)}`);
      if (value[cursor.position] !== ' ' && value[cursor.position] !== '\t' && value[cursor.position] !== ')') {
        return null;
      }
    }
    const parameters = readParameters(value, cursor);
    if (!parameters) return null;
    serialized = `(${items.join(' ')})${serializeParameters(parameters)}`;
  } else {
    const item = readBareValue(value, cursor);
    if (!item) return null;
    const parameters = readParameters(value, cursor);
    if (!parameters) return null;
    serialized = `${serializeBareValue(item)}${serializeParameters(parameters)}`;
  }
  while (value[cursor.position] === ' ' || value[cursor.position] === '\t') cursor.position++;
  return cursor.position === value.length ? serialized : null;
}

function serializeStructuredField(value: string): { serialized: string; dictionary?: Map<string, string> } | null {
  const entries = splitDictionary(value);
  if (!entries) return null;
  const firstEntry = entries[0];
  const isDictionary = /^[a-z*][a-z0-9_.*-]*(?:\s*=|$)/.test(firstEntry);
  if (!isDictionary) {
    const members = entries.map(serializeStructuredFieldMember);
    if (members.some((member) => member === null)) return null;
    return { serialized: (members as string[]).join(', ') };
  }

  const dictionary = new Map<string, string>();
  const serializedEntries: string[] = [];
  for (const entry of entries) {
    const match = /^([a-z*][a-z0-9_.*-]*)(?:\s*=\s*(.*))?$/.exec(entry);
    if (!match || dictionary.has(match[1])) return null;
    const member = match[2] === undefined ? '?1' : serializeStructuredFieldMember(match[2]);
    if (member === null) return null;
    dictionary.set(match[1], member);
    serializedEntries.push(match[2] === undefined ? match[1] : `${match[1]}=${member}`);
  }
  return { serialized: serializedEntries.join(', '), dictionary };
}

function serializeSignatureParameters(input: SignatureInput): string {
  const components = input.components
    .map(({ identifier, parameters }) => `${serializeSfString(identifier)}${serializeParameters(parameters)}`)
    .join(' ');
  return `(${components})${serializeParameters(input.parameters)}`;
}

function getParameter(input: SignatureInput, name: string): SfValue | undefined {
  return input.parameters.find((parameter) => parameter.name === name)?.value;
}

function resolveComponent(
  component: SignatureComponent,
  method: string,
  requestUrl: URL,
  headers: Headers
): string | null {
  if (component.identifier === '@query-param') {
    if (
      component.parameters.length !== 1 ||
      component.parameters[0].name !== 'name' ||
      component.parameters[0].value.type !== 'string'
    ) {
      return null;
    }
    const values = requestUrl.searchParams.getAll(component.parameters[0].value.value);
    return values.length > 0 ? values.join(', ') : null;
  }

  const structuredField = component.parameters.find((parameter) => parameter.name === 'sf');
  const byteSequence = component.parameters.find((parameter) => parameter.name === 'bs');
  const selectedKey = component.parameters.find((parameter) => parameter.name === 'key');
  for (const parameter of component.parameters) {
    if (parameter.name === 'sf' || parameter.name === 'bs') {
      if (parameter.value.type !== 'boolean' || !parameter.value.value) return null;
    } else if (parameter.name === 'key') {
      if (parameter.value.type !== 'string') return null;
    } else {
      return null;
    }
  }

  if (component.identifier.startsWith('@')) {
    if (component.parameters.length > 0) return null;
    switch (component.identifier) {
      case '@method':
        return method;
      case '@target-uri':
        return requestUrl.href;
      case '@authority':
        return requestUrl.host;
      case '@scheme':
        return requestUrl.protocol.slice(0, -1);
      case '@path':
        return requestUrl.pathname || '/';
      case '@query':
        return requestUrl.search || '?';
      case '@request-target':
        return `${requestUrl.pathname || '/'}${requestUrl.search}`;
      default:
        return null;
    }
  }

  if (
    (structuredField && structuredField.value.type !== 'boolean') ||
    (byteSequence && byteSequence.value.type !== 'boolean') ||
    (selectedKey && selectedKey.value.type !== 'string') ||
    (structuredField && byteSequence) ||
    (selectedKey && !structuredField)
  ) {
    return null;
  }
  const headerValue = headers.get(component.identifier);
  if (headerValue === null) return null;
  if (byteSequence) return `:${encodeBase64(new TextEncoder().encode(headerValue))}:`;
  if (structuredField || selectedKey) {
    const structured = serializeStructuredField(headerValue);
    if (!structured) return null;
    if (!selectedKey) return structured.serialized;
    if (selectedKey.value.type !== 'string') return null;
    return structured.dictionary?.get(selectedKey.value.value) ?? null;
  }
  if (component.parameters.length > 0) return null;
  switch (component.identifier) {
    default:
      return headers.get(component.identifier);
  }
}

function buildSignatureBase(
  input: SignatureInput,
  method: string,
  requestUrl: URL,
  headers: Headers
): string | null {
  const lines: string[] = [];
  for (const component of input.components) {
    const value = resolveComponent(component, method, requestUrl, headers);
    if (value === null) return null;
    const identifier = `${serializeSfString(component.identifier)}${serializeParameters(component.parameters)}`;
    lines.push(`${identifier}: ${value}`);
  }
  lines.push(`"@signature-params": ${serializeSignatureParameters(input)}`);
  return lines.join('\n');
}

function parseJwks(value: unknown): TapJwk[] | null {
  if (value === null || typeof value !== 'object' || !Array.isArray((value as { keys?: unknown }).keys)) {
    return null;
  }
  return (value as { keys: unknown[] }).keys.filter(
    (key): key is TapJwk => key !== null && typeof key === 'object' && !Array.isArray(key)
  );
}

async function fetchVisaJwks(): Promise<unknown | null> {
  const now = Date.now();
  if (cachedVisaJwks && cachedVisaJwks.expiresAt > now) return cachedVisaJwks.value;
  if (pendingVisaJwks) return pendingVisaJwks;

  const request = (async () => {
    try {
      const response = await fetch(TAP_JWKS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return null;
      const jwks: unknown = await response.json();
      if (!parseJwks(jwks)) return null;
      cachedVisaJwks = { value: jwks, expiresAt: Date.now() + TAP_NONCE_TTL_MS };
      return jwks;
    } catch {
      return null;
    }
  })();
  pendingVisaJwks = request;
  const result = await request;
  if (pendingVisaJwks === request) pendingVisaJwks = undefined;
  return result;
}

function consumeNonce(nonce: string, nowMs: number): boolean {
  for (const [seenNonce, seenExpiry] of seenTapNonces) {
    if (seenExpiry <= nowMs) seenTapNonces.delete(seenNonce);
  }
  if (seenTapNonces.has(nonce)) return false;
  while (seenTapNonces.size >= TAP_MAX_NONCES) {
    const oldest = seenTapNonces.keys().next().value;
    if (oldest === undefined) break;
    seenTapNonces.delete(oldest);
  }
  seenTapNonces.set(nonce, nowMs + TAP_NONCE_TTL_MS);
  return true;
}

export async function verifyTapSignature(
  input: TapVerificationInput,
  ledgerEnv?: { SENTINEL_LEDGER?: ConsensusLedgerBinding }
): Promise<TapVerificationResult> {
  const signatureInputHeader = input.headers.get('Signature-Input');
  if (!signatureInputHeader) return failure(401, 'TAP_SIGNATURE_INPUT_MISSING');
  const signatureHeader = input.headers.get('Signature');
  if (!signatureHeader) return failure(401, 'TAP_SIGNATURE_MISSING');

  const inputs = parseSignatureInputs(signatureInputHeader);
  const signatures = parseSignatureValues(signatureHeader);
  if (!inputs || !signatures) return failure(401, 'TAP_SIGNATURE_FORMAT_INVALID');
  const signatureInput = inputs.find((candidate) => signatures.has(candidate.label));
  if (!signatureInput) return failure(401, 'TAP_SIGNATURE_MISSING');

  const tagValue = getParameter(signatureInput, 'tag');
  if (tagValue?.type !== 'string' || !TAP_TAGS.includes(tagValue.value as TapTag)) {
    return failure(403, 'TAP_TAG_INVALID');
  }
  const createdValue = getParameter(signatureInput, 'created');
  const expiresValue = getParameter(signatureInput, 'expires');
  if (createdValue?.type !== 'integer' || expiresValue?.type !== 'integer') {
    return failure(401, 'TAP_SIGNATURE_TIME_INVALID');
  }
  const { value: created } = createdValue;
  const { value: expires } = expiresValue;
  if (expires < created || expires - created > 480) {
    return failure(401, 'TAP_SIGNATURE_WINDOW_INVALID');
  }
  const nowMs = Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);
  if (created > nowSeconds || nowSeconds > expires) {
    return failure(401, 'TAP_SIGNATURE_EXPIRED');
  }

  const nonceValue = getParameter(signatureInput, 'nonce');
  const keyIdValue = getParameter(signatureInput, 'keyid');
  if (nonceValue?.type !== 'string' || !nonceValue.value || nonceValue.value.length > 256) {
    return failure(401, 'TAP_NONCE_INVALID');
  }
  if (keyIdValue?.type !== 'string' || !keyIdValue.value) {
    return failure(401, 'TAP_KEYID_INVALID');
  }

  let requestUrl: URL;
  if (!input.method || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(input.method)) {
    return failure(401, 'TAP_REQUEST_TARGET_INVALID');
  }
  try {
    requestUrl = new URL(input.url);
    if ((requestUrl.protocol !== 'https:' && requestUrl.protocol !== 'http:') || requestUrl.username || requestUrl.password) {
      return failure(401, 'TAP_REQUEST_TARGET_INVALID');
    }
  } catch {
    return failure(401, 'TAP_REQUEST_TARGET_INVALID');
  }

  const signatureBase = buildSignatureBase(signatureInput, input.method, requestUrl, input.headers);
  if (!signatureBase) return failure(401, 'TAP_COMPONENT_UNSUPPORTED');

  const jwksValue = input.jwks === undefined ? await fetchVisaJwks() : input.jwks;
  if (jwksValue === null) return failure(401, 'TAP_JWKS_UNAVAILABLE');
  const jwks = parseJwks(jwksValue);
  if (!jwks) return failure(401, 'TAP_JWKS_INVALID');
  const jwk = jwks.find((key) => key.kid === keyIdValue.value);
  if (!jwk) return failure(401, 'TAP_KEY_NOT_FOUND');
  if (
    jwk.kty !== 'OKP' ||
    jwk.crv !== 'Ed25519' ||
    typeof jwk.x !== 'string' ||
    (jwk.use !== undefined && jwk.use !== 'sig') ||
    (jwk.alg !== undefined && jwk.alg !== 'EdDSA') ||
    (jwk.key_ops !== undefined && !jwk.key_ops.includes('verify'))
  ) {
    return failure(401, 'TAP_JWK_INVALID');
  }

  const signature = signatures.get(signatureInput.label);
  if (!signature) return failure(401, 'TAP_SIGNATURE_MISSING');
  let validSignature: boolean;
  try {
    const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'Ed25519' }, false, ['verify']);
    validSignature = await crypto.subtle.verify(
      { name: 'Ed25519' },
      publicKey,
      signature,
      new TextEncoder().encode(signatureBase)
    );
  } catch {
    return failure(401, 'TAP_SIGNATURE_INVALID');
  }
  if (!validSignature) return failure(401, 'TAP_SIGNATURE_INVALID');

  const digestBuf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${tagValue.value}|${keyIdValue.value}|${nonceValue.value}`)
  );
  const digest = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, '0')).join('');

  const ledger = getConsensusLedgerStub(ledgerEnv);
  if (ledger) {
    const consumed = await ledger.consumeTapNonce(nonceValue.value, nowMs, TAP_NONCE_TTL_MS, digest);
    if (!consumed.ok) {
      return failure(403, 'TAP_NONCE_REPLAY');
    }
  } else {
    if (!consumeNonce(nonceValue.value, nowMs)) {
      return failure(403, 'TAP_NONCE_REPLAY');
    }
    await appendMemoryTransparencyLeaf('TAP_VERIFIED', digest);
  }
  return {
    verified: true,
    protocol: 'visa-tap-rfc9421',
    tag: tagValue.value as TapTag,
    keyid: keyIdValue.value,
    nonce: nonceValue.value,
    verifiedAt: new Date(nowMs).toISOString(),
  };
}
