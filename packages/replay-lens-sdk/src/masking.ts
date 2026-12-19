/**
 * 민감정보 마스킹 유틸.
 * 리코더(SDK)와 세션 빌더·테스트가 함께 사용한다. 값 자체는 절대 보관하지 않는다.
 */

export const REDACTED = '[REDACTED]';

/**
 * 키 이름 기준 민감 필드 판별 (비밀번호·토큰·주민번호·카드·전화번호·API 키·OTP·autocomplete cc-* 등)
 */
const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd|phrase)?|pwd|secret|token|authorization|auth|cookie|session|rrno|resident|ssn|card|cvc|cvv|account|phone|tel|mobile|birth|otp|one[_-]?time|cc-(?:number|name|exp|csc|cvv|type)|credit[_-]?card|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|주민|비밀번호|계좌|카드|인증번호)/i;

export function isSensitiveKey(key: string): boolean {
  // token_type(tokenType) 은 토큰 종류 메타데이터라 비밀이 아니다
  if (/^token[_-]?type$/i.test(key)) return false;
  return SENSITIVE_KEY_PATTERN.test(key);
}

/** 입력 요소의 민감 여부: password/email/tel 타입, data-sensitive, 이름·오토컴플리트 패턴 */
export function isSensitiveInputElement(el: {
  type?: string | null;
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
  getAttribute?: (name: string) => string | null;
}): boolean {
  const type = (el.type ?? '').toLowerCase();
  if (type === 'password' || type === 'email' || type === 'tel') return true;
  if (el.getAttribute?.('data-sensitive') !== null && el.getAttribute?.('data-sensitive') !== undefined) return true;
  const haystack = [el.name, el.id, el.autocomplete].filter(Boolean).join(' ');
  return haystack !== '' && SENSITIVE_KEY_PATTERN.test(haystack);
}

const ABSOLUTE_URL_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/**
 * `a=1&b=2` 형태의 쿼리/폼 인코딩 문자열에서 민감 키의 값만 `[REDACTED]`(URL 인코딩)로 치환한다.
 * 입력 형식(상대 경로 여부, 키 순서, 비민감 키 인코딩)은 그대로 유지한다.
 */
export function maskFormEncoded(encoded: string): string {
  if (encoded === '') return encoded;
  let changed = false;
  const masked = encoded
    .split('&')
    .map((pair) => {
      if (pair === '') return pair;
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      const rawKey = pair.slice(0, eq);
      const key = safeDecode(rawKey);
      if (!isSensitiveKey(key)) return pair;
      changed = true;
      return `${rawKey}=${encodeURIComponent(REDACTED)}`;
    })
    .join('&');
  return changed ? masked : encoded;
}

function maskHashFragment(hash: string): string {
  if (hash === '' || hash === '#') return hash;
  const content = hash.slice(1);
  const queryIndex = content.indexOf('?');
  if (queryIndex !== -1) {
    const before = content.slice(0, queryIndex + 1);
    const query = content.slice(queryIndex + 1);
    return `#${before}${maskFormEncoded(query)}`;
  }
  if (content.includes('=') && !ABSOLUTE_URL_PATTERN.test(content)) {
    return `#${maskFormEncoded(content)}`;
  }
  return hash;
}

function maskRelativeUrl(rawUrl: string): string {
  const hashIndex = rawUrl.indexOf('#');
  const beforeHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : rawUrl.slice(hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const maskedBase =
    queryIndex === -1
      ? beforeHash
      : `${beforeHash.slice(0, queryIndex + 1)}${maskFormEncoded(beforeHash.slice(queryIndex + 1))}`;
  return `${maskedBase}${maskHashFragment(hash)}`;
}

/**
 * URL 쿼리스트링·해시 프래그먼트 중 민감 키의 값만 [REDACTED] 로 치환한다.
 * 상대 URL(`/api/me?token=abc`)은 절대 URL 로 바꾸지 않고 원래 상대 경로를 유지한다.
 */
export function stripSensitiveQuery(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl === '') return rawUrl;
  try {
    if (!ABSOLUTE_URL_PATTERN.test(rawUrl)) return maskRelativeUrl(rawUrl);
    const hashIndex = rawUrl.indexOf('#');
    const beforeHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
    const hash = hashIndex === -1 ? '' : rawUrl.slice(hashIndex);
    const url = new URL(beforeHash);
    let changed = false;
    for (const key of [...url.searchParams.keys()]) {
      if (isSensitiveKey(key)) {
        url.searchParams.set(key, REDACTED);
        changed = true;
      }
    }
    const maskedHash = maskHashFragment(hash);
    const base = changed ? url.toString() : beforeHash;
    return `${base}${maskedHash}`;
  } catch {
    return maskRelativeUrl(rawUrl);
  }
}

const XML_SENSITIVE_TAG_PATTERN = /<(\/?)([A-Za-z0-9_:-]+)([^>]*)>([^<]*)<\/\2>/g;
const JSON_PAIR_PATTERN = /("([^"]+)"\s*:\s*)("(?:[^"\\]|\\.)*"|[^,}\]\s]+)/g;
const KEY_VALUE_PATTERN =
  /([A-Za-z0-9_\-.[\]]*(?:pass(?:word|wd|phrase)?|pwd|secret|token|auth|api[_-]?key|access[_-]?key|private[_-]?key|otp|one[_-]?time|session|cookie|card|cvc|cvv)[A-Za-z0-9_\-[\]]*)(\s*=\s*)([^&\s"'<>`]+)/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi;

/**
 * 콘솔 문자열·에러 메시지·스택 같은 임의의 텍스트에서 민감 쿼리/토큰/`key=value`/XML 태그 값을 치환한다.
 */
export function maskSensitiveText(input: string): string {
  if (typeof input !== 'string' || input === '') return input;
  let out = input;
  // XML <password>...</password>
  out = out.replace(XML_SENSITIVE_TAG_PATTERN, (match, _slash, tag: string, attrs: string) => {
    if (!isSensitiveKey(tag)) return match;
    return `<${tag}${attrs}>${REDACTED}</${tag}>`;
  });
  // JSON 조각 "password":"..."
  out = out.replace(JSON_PAIR_PATTERN, (match, prefix: string, key: string) => {
    if (!isSensitiveKey(key)) return match;
    return `${prefix}"${REDACTED}"`;
  });
  // key=value / query string
  out = out.replace(KEY_VALUE_PATTERN, (_match, key: string, eq: string) => `${key}${eq}${REDACTED}`);
  // Authorization: Bearer ...
  out = out.replace(AUTH_SCHEME_PATTERN, (_match, scheme: string) => `${scheme} ${REDACTED}`);
  // URL 전체가 들어 있는 경우 hash/query 정규화
  if (ABSOLUTE_URL_PATTERN.test(out.trim())) {
    const trimmed = out.trim();
    const masked = stripSensitiveQuery(trimmed);
    if (masked !== trimmed) out = out.replace(trimmed, masked);
  }
  return out;
}

function looksLikeFormEncoded(text: string): boolean {
  if (text.includes('\n') || /\s/.test(text)) return false;
  return /^[^=&#\s]+=[^&]*(?:&[^=&#\s]+=[^&]*)*$/.test(text);
}

/** 문자열 내부에 이중 인코딩된 JSON·URL 인코딩·form 인코딩이 있으면 재귀적으로 마스킹한다. */
function maskEmbeddedString(value: string, depth: number): string {
  if (depth > 4) return maskSensitiveText(value);
  const trimmed = value.trim();
  if (trimmed === '') return value;
  if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length <= 200_000) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return JSON.stringify(maskSensitiveValue(parsed, depth + 1));
    } catch {
      /* 일반 문자열 */
    }
  }
  if (/%[0-9A-Fa-f]{2}/.test(trimmed) && /(%7B|%5B|%22|%3D|%26|%3A)/i.test(trimmed)) {
    try {
      const decoded = decodeURIComponent(trimmed);
      if (decoded !== trimmed) return maskEmbeddedString(decoded, depth + 1);
    } catch {
      /* 잘못된 퍼센트 인코딩 */
    }
  }
  if (looksLikeFormEncoded(trimmed)) return maskFormEncoded(trimmed);
  return maskSensitiveText(value);
}

/**
 * 임의의 JSON 값에서 민감 키의 값을 [REDACTED] 로 바꾼 사본을 돌려준다.
 * 순환 참조·깊이 초과는 안전하게 잘라 낸다.
 */
export function maskSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return maskEmbeddedString(value, depth);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => maskSensitiveValue(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? REDACTED : maskSensitiveValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** `maskSensitiveValue` 의 짧은 별칭 (기존 코드 호환용) */
export const maskValue = maskSensitiveValue;

function cloneJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneJsonValue(item));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) out[key] = cloneJsonValue(v);
  return out;
}

function mapStrings(value: unknown, limit: number): unknown {
  // 짧은 값(status: "PAID" 같은 상태 키)은 절대 자르지 않는다
  const cap = Math.max(limit, 32);
  if (typeof value === 'string') return value.length > cap ? value.slice(0, cap) : value;
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, limit));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) out[key] = mapStrings(v, limit);
    return out;
  }
  return value;
}

/** 가장 큰 배열/객체 컨테이너의 뒤쪽 절반을 잘라 낸다 (JSON 구조를 유지한 채 용량을 줄인다) */
function pruneLargestContainer(value: unknown): { value: unknown; changed: boolean } {
  // 각 컨테이너의 JSON 크기를 측정해 가장 큰 것 하나만 줄인다
  let bestPath: Array<string | number> | null = null;
  let bestSize = 0;
  const visit = (node: unknown, path: Array<string | number>) => {
    if (Array.isArray(node)) {
      if (path.length > 0 && node.length > 1) {
        const size = JSON.stringify(node).length;
        if (size > bestSize) {
          bestSize = size;
          bestPath = [...path];
        }
      }
      node.forEach((item, index) => visit(item, [...path, index]));
    } else if (node && typeof node === 'object') {
      const entries = Object.entries(node as Record<string, unknown>);
      if (path.length > 0 && entries.length > 1) {
        const size = JSON.stringify(node).length;
        if (size > bestSize) {
          bestSize = size;
          bestPath = [...path];
        }
      }
      for (const [key, v] of entries) visit(v, [...path, key]);
    }
  };
  visit(value, []);
  const shrinkContainer = (container: unknown) => {
    if (Array.isArray(container)) {
      container.length = Math.max(1, Math.floor(container.length / 2));
    } else if (container && typeof container === 'object') {
      const keys = Object.keys(container);
      const keep = Math.max(1, Math.floor(keys.length / 2));
      for (const key of keys.slice(keep)) delete (container as Record<string, unknown>)[key];
    }
  };
  const clone = cloneJsonValue(value);
  if (!bestPath) {
    // 자식 컨테이너가 없으면 루트 자체를 줄인다 (객체면 키가 적어도 1개는 남긴다)
    if ((Array.isArray(clone) && clone.length > 1) || (clone && typeof clone === 'object' && !Array.isArray(clone) && Object.keys(clone).length > 1)) {
      shrinkContainer(clone);
      return { value: clone, changed: true };
    }
    return { value, changed: false };
  }
  const targetPath = bestPath as Array<string | number>;
  let parent: any = clone;
  for (let i = 0; i < targetPath.length - 1; i += 1) parent = parent[targetPath[i] as never];
  const last = targetPath[targetPath.length - 1]!;
  shrinkContainer(parent[last as never]);
  return { value: clone, changed: true };
}

/** JSON 구조를 최대한 유지하면서 maxLength 안에 들어오게 줄인다. 불가능하면 null */
function shrinkJsonToFit(masked: unknown, maxLength: number): string | null {
  for (const limit of [1000, 400, 160, 60, 32]) {
    const candidate = mapStrings(masked, limit);
    const serialized = JSON.stringify(candidate);
    if (serialized.length <= maxLength) return serialized;
  }
  let current: unknown = mapStrings(masked, 32);
  for (let pass = 0; pass < 60; pass += 1) {
    const serialized = JSON.stringify(current);
    if (serialized.length <= maxLength) return serialized;
    const pruned = pruneLargestContainer(current);
    if (!pruned.changed) return null;
    current = pruned.value;
  }
  return null;
}

/**
 * 요청/응답 본문 문자열을 기록용으로 정리한다.
 * - JSON 이면 민감 키를 마스킹하고, 길이를 넘으면 JSON 구조(상태 키 등)가 유지되도록 문자열·컨테이너를 줄인다.
 * - form-urlencoded / XML / 일반 문자열이면 민감 패턴을 치환한 뒤 최대 길이로 자른다.
 */
export function sanitizeBody(body: string | null | undefined, maxLength = 2000): string | null {
  if (body === null || body === undefined) return null;
  const trimmed = body.trim();
  if (trimmed === '') return null;

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const masked = maskSensitiveValue(parsed);
    const serialized = JSON.stringify(masked);
    if (serialized.length <= maxLength) return serialized;
    const shrunk = shrinkJsonToFit(masked, maxLength);
    if (shrunk !== null) return shrunk;
    return `${serialized.slice(0, Math.max(0, maxLength - 1))}…`;
  } catch {
    let output: string;
    if (looksLikeFormEncoded(trimmed)) output = maskFormEncoded(trimmed);
    else output = maskSensitiveText(trimmed);
    if (output.length > maxLength) return `${output.slice(0, maxLength)}…`;
    return output;
  }
}

/** 콘솔 인자를 기록 가능한 문자열로 안전하게 변환 (Error 객체·순환 참조 방어 + 민감 문자열 마스킹) */
export function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return maskSensitiveText(arg);
      if (arg instanceof Error) return maskSensitiveText(`${arg.name}: ${arg.message}`);
      if (typeof arg === 'number' || typeof arg === 'boolean' || arg === null || arg === undefined) return String(arg);
      try {
        return JSON.stringify(maskSensitiveValue(arg));
      } catch {
        return maskSensitiveText(String(arg));
      }
    })
    .join(' ')
    .slice(0, 1000);
}
