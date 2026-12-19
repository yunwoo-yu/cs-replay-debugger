import {
  CART_AFTER,
  CART_BEFORE,
  CART_TEST,
  DONATION_AFTER,
  DONATION_BEFORE,
  DONATION_TEST,
  IDENTITY_AFTER,
  IDENTITY_BEFORE,
  IDENTITY_TEST,
  MULTITAB_AFTER,
  MULTITAB_BEFORE,
  MULTITAB_TEST,
  SUBSCRIPTION_AFTER,
  SUBSCRIPTION_BEFORE,
  SUBSCRIPTION_TEST,
} from './playbook-snippets.ts';
import type { Session } from './types.ts';

/**
 * 시나리오별 코드 컨텍스트 플레이북.
 *
 * 라이브 샌드박스 3종과 사전 녹화 세션 5종에 대해, 장애가 재현되는 실제 핸들러/클라이언트 코드를
 * AI 프롬프트와 결정론적 폴백 패치의 기준으로 제공한다.
 * - 고향사랑기부 · 멀티탭 어드민 · 미리주문 마켓의 BEFORE 코드는 src/sandbox/SandboxRuntime.tsx 의
 *   실제 핸들러 코드를 그대로 옮긴 것이다 (scenario-playbooks.test.ts 가 원본과 일치 여부를 검증).
 * - 구독 갱신 · 본인인증 세션은 사전 녹화 세션의 흐름을 옮긴 참고 핸들러 코드다.
 */

export type ScenarioKey =
  | 'donation-return'
  | 'multitab-admin'
  | 'cart-quote'
  | 'subscription-renew'
  | 'identity-verify'
  | 'generic';
export type NamedScenarioKey = Exclude<ScenarioKey, 'generic'>;

export interface CodeContextSnippet {
  scenario: NamedScenarioKey;
  /** 사람이 읽는 컨텍스트 제목 */
  title: string;
  /** 실제(또는 참고) 코드 파일 경로 */
  filePath: string;
  /** 핸들러·함수 이름 */
  symbol: string;
  language: 'ts' | 'tsx';
  /** 이 코드에서 관찰되는 문제 지점 설명 */
  bugNote: string;
  code: string;
}

export interface ScenarioPlaybook {
  key: NamedScenarioKey;
  label: string;
  filePath: string;
  symbol: string;
  language: 'ts' | 'tsx';
  context: CodeContextSnippet;
  patchTitle: string;
  patchReason: string;
  testFramework: 'vitest';
  testFilePath: string;
  testTitle: string;
  testSummary: string;
  before: string;
  after: string;
  testCode: string;
  issueTitle: string;
  labels: string[];
}

const DONATION_PLAYBOOK: ScenarioPlaybook = {
  key: 'donation-return',
  label: '고향사랑기부 — 외부 결제 복귀 후 401·완료 미반영·중복 납부',
  filePath: 'src/sandbox/SandboxRuntime.tsx',
  symbol: 'handleReturn / handleRetry',
  language: 'tsx',
  context: {
    scenario: 'donation-return',
    title: '고향사랑기부 결제 복귀·재시도 핸들러 (라이브 샌드박스 실제 코드)',
    filePath: 'src/sandbox/SandboxRuntime.tsx',
    symbol: 'handleReturn / handleRetry',
    language: 'tsx',
    bugNote:
      'handleReturn은 401 이후 토큰 갱신·재조회로 PAID 응답을 받고도 setStatusText/setMemo를 갱신하지 않습니다. handleRetry는 in-flight 잠금이 없어 연타 시 POST /api/donations가 중복 전송되고, 500 응답에 없는 order.orderId를 방어 없이 읽어 Unhandled Rejection이 발생합니다.',
    code: DONATION_BEFORE,
  },
  patchTitle: '토큰 만료 후 재조회 결과를 화면에 반영하고 재시도 중복 전송을 잠금',
  patchReason:
    '결제 복귀 확인(401) 후 토큰을 갱신하고 재조회한 결과(PAID)를 화면 상태에 반영하며, 재시도 버튼에 in-flight 잠금과 Idempotency-Key, 실패 응답 방어를 추가해 중복 납부와 Unhandled Rejection을 막습니다.',
  testFramework: 'vitest',
  testFilePath: 'src/sandbox/__tests__/donation-return.test.tsx',
  testTitle: '고향사랑기부 외부 결제 복귀 회귀 테스트',
  testSummary: '401 → 토큰 갱신 1회 → PAID 상태 반영, 재시도 연타 시 요청 1회, 500 응답 방어를 검증합니다.',
  before: DONATION_BEFORE,
  after: DONATION_AFTER,
  testCode: DONATION_TEST,
  issueTitle: '[결제·납부] 외부 결제 복귀 후 토큰 만료로 완료 미반영·재시도 중복 납부',
  labels: ['bug', 'payment', 'auth'],
};

const MULTITAB_PLAYBOOK: ScenarioPlaybook = {
  key: 'multitab-admin',
  label: '웰로·웰로비즈 멀티탭 어드민 — 쿠키 덮어쓰기 401·승인 완료 오표시',
  filePath: 'src/sandbox/SandboxRuntime.tsx',
  symbol: 'approve',
  language: 'tsx',
  context: {
    scenario: 'multitab-admin',
    title: '멀티탭 어드민 승인 핸들러 (라이브 샌드박스 실제 코드)',
    filePath: 'src/sandbox/SandboxRuntime.tsx',
    symbol: 'approve',
    language: 'tsx',
    bugNote:
      '승인 요청이 401로 실패해도 catch에서 setProcessed("승인 완료")를 호출합니다. 이어서 /api/me를 두 번 연달아 호출하고 401 본문의 user.role을 방어 없이 읽어 TypeError(Unhandled Rejection, 스택 src/auth/AuthProvider.tsx:64)가 발생합니다.',
    code: MULTITAB_BEFORE,
  },
  patchTitle: '승인 실패 시 완료 표시 방지·세션 확인 방어·탭 간 세션 무효화 전파',
  patchReason:
    '승인 요청의 성공 여부를 먼저 확인해 실패(401)를 완료로 표시하지 않고, 응답에 user가 없어도 예외가 없도록 옵셔널 체이닝으로 읽으며, 다른 탭 로그인으로 세션이 바뀌면 모든 탭에 알려 재로그인으로 유도합니다.',
  testFramework: 'vitest',
  testFilePath: 'src/sandbox/__tests__/multitab-admin.test.tsx',
  testTitle: '멀티탭 어드민 승인 회귀 테스트',
  testSummary: '승인 401을 성공으로 처리하지 않는지, /api/me 401 본문에서 role을 읽어도 예외가 없는지 검증합니다.',
  before: MULTITAB_BEFORE,
  after: MULTITAB_AFTER,
  testCode: MULTITAB_TEST,
  issueTitle: '[인증·세션] 다른 탭 로그인 후 승인 401인데 화면엔 "승인 완료" 표시',
  labels: ['bug', 'auth', 'multi-tab'],
};

const CART_PLAYBOOK: ScenarioPlaybook = {
  key: 'cart-quote',
  label: '미리주문 마켓 — 주문서 만료(410)·재고 부족(409)·504 후 완료 오표시',
  filePath: 'src/sandbox/SandboxRuntime.tsx',
  symbol: 'confirmPayment / pay / retryPayment',
  language: 'tsx',
  context: {
    scenario: 'cart-quote',
    title: '미리주문 마켓 결제 승인·재시도 핸들러 (라이브 샌드박스 실제 코드)',
    filePath: 'src/sandbox/SandboxRuntime.tsx',
    symbol: 'confirmPayment / pay / retryPayment',
    language: 'tsx',
    bugNote:
      'confirmPayment는 응답 res.ok와 무관하게 완료 화면으로 전환하고 409/504 응답에 없는 order.totalAmount를 방어 없이 읽어 TypeError를 냅니다. pay·retryPayment에는 재시도 중복 전송을 막는 in-flight 잠금이 없습니다(중복 시 504).',
    code: CART_BEFORE,
  },
  patchTitle: '결제 승인 실패(409·504) 시 완료 전환 방지·실패 분기·중복 승인 잠금',
  patchReason:
    '결제 승인 응답의 ok 여부를 먼저 확인하고 409(재고 부족)·504(타임아웃)에 따라 실패 상태를 유지·안내하며, 응답에 order가 없어도 예외 없이 처리하고 in-flight 잠금과 Idempotency-Key로 중복 승인을 막습니다.',
  testFramework: 'vitest',
  testFilePath: 'src/sandbox/__tests__/cart-checkout.test.tsx',
  testTitle: '미리주문 마켓 결제 승인 회귀 테스트',
  testSummary: '409 응답을 실패로 반환하는지, order 누락 시 예외가 없는지, Idempotency-Key가 붙는지 검증합니다.',
  before: CART_BEFORE,
  after: CART_AFTER,
  testCode: CART_TEST,
  issueTitle: '[재고·주문] 주문서 만료·재고 부족(409)으로 결제 실패인데 화면엔 "결제 완료" 표시',
  labels: ['bug', 'checkout', 'inventory'],
};

const SUBSCRIPTION_PLAYBOOK: ScenarioPlaybook = {
  key: 'subscription-renew',
  label: '정기 구독 갱신 — 5xx 재시도 폭주·중복 청구 위험·성공 후 실패 표시',
  filePath: 'src/features/billing/renew-subscription.ts',
  symbol: 'renewSubscription',
  language: 'ts',
  context: {
    scenario: 'subscription-renew',
    title: '구독 갱신 재시도 클라이언트 핸들러 (사전 세션 ④ 참고 코드)',
    filePath: 'src/features/billing/renew-subscription.ts',
    symbol: 'renewSubscription',
    language: 'ts',
    bugNote:
      '500·503에도 Idempotency-Key 없이 같은 갱신 요청을 최대 4번 재전송해 중복 청구 위험을 만듭니다. 성공(ACTIVE) 후에도 늦게 처리된 이전 실패 응답의 후속 로직이 화면 상태를 "결제 실패"로 덮어씁니다.',
    code: SUBSCRIPTION_BEFORE,
  },
  patchTitle: 'Idempotency-Key 공유·5xx만 제한 재시도·in-flight 공유·성공 상태 보호',
  patchReason:
    '같은 갱신 시도 전체가 하나의 Idempotency-Key를 공유해 서버가 중복 청구를 거절하게 하고, 5xx·429만 지수 백오프로 제한 재시도하며, 진행 중 요청을 공유하고 성공 응답 즉시 확정해 이전 실패 응답이 화면을 덮어쓰지 못하게 합니다.',
  testFramework: 'vitest',
  testFilePath: 'src/features/billing/__tests__/renew-subscription.test.ts',
  testTitle: '구독 갱신 재시도·중복 청구 회귀 테스트',
  testSummary: '500·503 후 200에서 같은 Idempotency-Key로 재시도하는지, 4xx는 재시도하지 않는지, 동시 호출이 요청을 공유하는지 검증합니다.',
  before: SUBSCRIPTION_BEFORE,
  after: SUBSCRIPTION_AFTER,
  testCode: SUBSCRIPTION_TEST,
  issueTitle: '[결제·빌링] 구독 갱신 5xx 재시도로 중복 청구 위험·성공 후 "결제 실패" 표시',
  labels: ['bug', 'billing', 'duplicate-charge'],
};

const IDENTITY_PLAYBOOK: ScenarioPlaybook = {
  key: 'identity-verify',
  label: '휴대폰 본인인증 — 콜백 누락·PENDING 폴링·504 타임아웃·재요청 3연타',
  filePath: 'src/features/signup/session.ts',
  symbol: 'pollSignupSession / requestIdentityCode',
  language: 'ts',
  context: {
    scenario: 'identity-verify',
    title: '본인인증 세션 폴링·요청 핸들러 (사전 세션 ⑤ 참고 코드)',
    filePath: 'src/features/signup/session.ts',
    symbol: 'pollSignupSession / requestIdentityCode',
    language: 'ts',
    bugNote:
      '202 PENDING과 504를 구분하지 않고 같은 간격으로 계속 폴링합니다. 응답에 result가 없으면 방어 없이 requestId를 읽어 TypeError(Unhandled Rejection, 스택 src/features/signup/session.ts:71)가 나고, "인증 다시 시도"를 누를 때마다 새 요청을 만듭니다.',
    code: IDENTITY_BEFORE,
  },
  patchTitle: '폴링 상한·504 즉시 전환·응답 방어·requestId 검증',
  patchReason:
    '가입 세션 확인을 최대 3회로 제한하고 504·408 게이트웨이 타임아웃은 즉시 사용자 안내와 수동 재확인으로 전환하며, 응답 shape이 달라도 옵셔널 체이닝과 검증으로 TypeError를 없애고 requestId 누락을 명확한 오류로 처리합니다.',
  testFramework: 'vitest',
  testFilePath: 'src/features/signup/__tests__/session.test.ts',
  testTitle: '본인인증 폴링·콜백 누락 회귀 테스트',
  testSummary: '504 즉시 중단, PENDING 3회 상한, 응답 누락 방어, requestId 검증을 테스트합니다.',
  before: IDENTITY_BEFORE,
  after: IDENTITY_AFTER,
  testCode: IDENTITY_TEST,
  issueTitle: '[가입·인증] 본인인증 후 가입 확인 고착·재요청 3연타·504 타임아웃',
  labels: ['bug', 'auth', 'identity-verification'],
};

export const SCENARIO_PLAYBOOKS: Record<NamedScenarioKey, ScenarioPlaybook> = {
  'donation-return': DONATION_PLAYBOOK,
  'multitab-admin': MULTITAB_PLAYBOOK,
  'cart-quote': CART_PLAYBOOK,
  'subscription-renew': SUBSCRIPTION_PLAYBOOK,
  'identity-verify': IDENTITY_PLAYBOOK,
};

const SCENARIO_HOSTS: Array<{ host: string; key: NamedScenarioKey }> = [
  { host: 'hometown-love.example', key: 'donation-return' },
  { host: 'admin.wello.example', key: 'multitab-admin' },
  { host: 'miri-order.example', key: 'cart-quote' },
  { host: 'billing.example', key: 'subscription-renew' },
  { host: 'signup.example', key: 'identity-verify' },
];

const SCENARIO_TEXT_PATTERNS: Array<{ pattern: RegExp; key: NamedScenarioKey }> = [
  { pattern: /고향사랑|hometown-love/i, key: 'donation-return' },
  { pattern: /웰로비즈|웰로 어드민|admin\.wello/i, key: 'multitab-admin' },
  { pattern: /미리주문|miri-order/i, key: 'cart-quote' },
  { pattern: /구독 결제|빌링|billing\.example/i, key: 'subscription-renew' },
  { pattern: /본인인증|signup\.example/i, key: 'identity-verify' },
];

function hostOfUrl(rawUrl: string): string | null {
  try {
    return new URL(rawUrl, 'https://placeholder.invalid').host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * 세션의 호스트·앱 이름 단서로 시나리오를 판별한다.
 * 외부 로그 임포트처럼 단서가 없으면 'generic' 으로 두고 규칙 기반 템플릿을 사용한다.
 */
export function detectScenarioKey(session: Session): ScenarioKey {
  const hosts = new Set<string>();
  if (session.env.url) {
    const host = hostOfUrl(session.env.url);
    if (host) hosts.add(host);
  }
  for (const event of session.events) {
    if (event.type !== 'network') continue;
    const host = hostOfUrl(event.url);
    if (host) hosts.add(host);
  }
  for (const candidate of SCENARIO_HOSTS) {
    if (hosts.has(candidate.host)) return candidate.key;
  }

  const text = `${session.appName} ${session.title} ${session.scenario} ${session.tags.join(' ')}`;
  for (const candidate of SCENARIO_TEXT_PATTERNS) {
    if (candidate.pattern.test(text)) return candidate.key;
  }
  return 'generic';
}

export function getPlaybook(key: ScenarioKey): ScenarioPlaybook | null {
  return key === 'generic' ? null : SCENARIO_PLAYBOOKS[key];
}

/** 프롬프트와 패치 생성에 넘길 코드 컨텍스트 (시나리오가 없으면 빈 배열) */
export function resolveCodeContext(session: Session): CodeContextSnippet[] {
  const playbook = getPlaybook(detectScenarioKey(session));
  return playbook ? [playbook.context] : [];
}

/** Gemini 사용자 프롬프트의 [관련 코드 컨텍스트] 블록 */
export function formatCodeContextForPrompt(snippets: CodeContextSnippet[]): string {
  if (snippets.length === 0) return '';
  const lines: string[] = [];
  snippets.forEach((snippet, index) => {
    lines.push(`## ${index + 1}. ${snippet.title}`);
    lines.push(`- 파일: ${snippet.filePath} (${snippet.symbol})`);
    lines.push(`- 관찰된 문제: ${snippet.bugNote}`);
    lines.push('```' + snippet.language);
    lines.push(snippet.code);
    lines.push('```');
  });
  return lines.join('\n');
}
