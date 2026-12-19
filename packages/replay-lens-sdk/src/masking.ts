/**
 * 민감정보 마스킹 유틸.
 * 리코더(SDK)와 세션 빌더·테스트가 함께 사용한다. 값 자체는 절대 보관하지 않는다.
 */

export const REDACTED = '[REDACTED]';

/** 키 이름 기준 민감 필드 판별 (비밀번호·토큰·주민번호·카드·전화번호 등) */
const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|pwd|secret|token|authorization|auth|cookie|session|rrno|resident|ssn|card|cvc|cvv|account|phone|tel|mobile|birth|주민|비밀번호|계좌|카드)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

/** 입력 요소의 민감 여부: password 타입, data-sensitive, 이름/오토컴플리트 패턴 */
export function isSensitiveInputElement(el: {
  type?: string | null;
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
  getAttribute?: (name: string) => string | null;
}): boolean {
  if ((el.type ?? '').toLowerCase() === 'password') return true;
  if (el.getAttribute?.('data-sensitive') !== null && el.getAttribute?.('data-sensitive') !== undefined) return true;
  const haystack = [el.name, el.id, el.autocomplete].filter(Boolean).join(' ');
  return haystack !== '' && SENSITIVE_KEY_PATTERN.test(haystack);
}

/**
 * 임의의 JSON 값에서 민감 키의 값을 [REDACTED] 로 바꾼 사본을 돌려준다.
 * 순환 참조·깊이 초과는 안전하게 잘라 낸다.
 */
export function maskSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return stripSensitiveQuery(value);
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

/** URL 쿼리스트링 중 민감 키의 값만 [REDACTED] 로 치환 */
export function stripSensitiveQuery(rawUrl: string): string {
  try {
    const url = new URL(rawUrl, 'http://localhost');
    let changed = false;
    for (const key of [...url.searchParams.keys()]) {
      if (isSensitiveKey(key)) {
        url.searchParams.set(key, REDACTED);
        changed = true;
      }
    }
    return changed ? url.toString() : rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * 요청/응답 본문 문자열을 기록용으로 정리한다.
 * JSON 이면 민감 키를 마스킹한 뒤 최대 길이로 자른다. JSON 이 아니면 원문을 그대로 자른다.
 */
export function sanitizeBody(body: string | null | undefined, maxLength = 2000): string | null {
  if (body === null || body === undefined) return null;
  const trimmed = body.trim();
  if (trimmed === '') return null;

  let output: string;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    output = JSON.stringify(maskSensitiveValue(parsed));
  } catch {
    output = stripSensitiveQuery(trimmed);
  }
  if (output.length > maxLength) return `${output.slice(0, maxLength)}…`;
  return output;
}

/** 콘솔 인자를 기록 가능한 문자열로 안전하게 변환 (Error 객체·순환 참조 방어) */
export function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return arg;
      if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
      if (typeof arg === 'number' || typeof arg === 'boolean' || arg === null || arg === undefined) return String(arg);
      try {
        return JSON.stringify(maskSensitiveValue(arg));
      } catch {
        return String(arg);
      }
    })
    .join(' ')
    .slice(0, 1000);
}
