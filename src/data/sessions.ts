import { diffSnapshots } from '../lib/state-diff.ts';
import { sessionSchema } from '../lib/types.ts';
import type { ConsoleLevel, Session, SessionEvent, SessionEnv, UiSnapshot } from '../lib/types.ts';

/**
 * 사전 녹화된 실무 장애 세션 5종.
 * 로그인 없이 바로 체험할 수 있도록 흔한 웹 서비스 장애 제보 흐름을 그대로 옮겨 놓았다.
 * 모든 업체명·계정·주문번호는 허구이며, 민감값은 [REDACTED] 로 마스킹되어 있다.
 */

type DraftEvent =
  | { t: number; type: 'click'; label: string; target?: string }
  | { t: number; type: 'input'; field: string; label: string; value: string; sensitive: boolean }
  | { t: number; type: 'route'; path: string }
  | { t: number; type: 'network'; method: string; url: string; status: number; durationMs: number; requestBody?: string | null; responseBody?: string | null }
  | { t: number; type: 'console'; level: ConsoleLevel; message: string }
  | { t: number; type: 'error'; kind: 'uncaught' | 'unhandledrejection'; message: string; stack?: string }
  | { t: number; type: 'state'; snapshot: UiSnapshot };

interface SessionDefinition {
  id: string;
  title: string;
  appName: string;
  category: string;
  tags: string[];
  scenario: string;
  startedAt: string;
  durationMs: number;
  env: SessionEnv;
  initialState: UiSnapshot;
  events: DraftEvent[];
}

const T = (seconds: number): number => Math.round(seconds * 1000);

const snap = (screen: string, path: string, fields: Record<string, string>, flags: string[] = []): UiSnapshot => ({
  screen,
  path,
  fields,
  flags,
});

const click = (sec: number, label: string, target?: string): DraftEvent => ({ t: T(sec), type: 'click', label, target });
const input = (sec: number, field: string, label: string, value: string, sensitive = false): DraftEvent => ({
  t: T(sec),
  type: 'input',
  field,
  label,
  value,
  sensitive,
});
const route = (sec: number, path: string): DraftEvent => ({ t: T(sec), type: 'route', path });
const net = (
  sec: number,
  method: string,
  url: string,
  status: number,
  durationMs: number,
  bodies: { req?: string | null; res?: string | null } = {},
): DraftEvent => ({
  t: T(sec),
  type: 'network',
  method,
  url,
  status,
  durationMs,
  requestBody: bodies.req ?? null,
  responseBody: bodies.res ?? null,
});
const log = (sec: number, level: ConsoleLevel, message: string): DraftEvent => ({ t: T(sec), type: 'console', level, message });
const err = (sec: number, kind: 'uncaught' | 'unhandledrejection', message: string, stack?: string): DraftEvent => ({
  t: T(sec),
  type: 'error',
  kind,
  message,
  stack,
});
const state = (sec: number, snapshot: UiSnapshot): DraftEvent => ({ t: T(sec), type: 'state', snapshot });

function buildSession(def: SessionDefinition): Session {
  const sorted = def.events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.t - b.event.t || a.index - b.index)
    .map(({ event }) => event);

  let previous: UiSnapshot = def.initialState;
  const events: SessionEvent[] = sorted.map((draft, index) => {
    const id = `ev-${String(index + 1).padStart(2, '0')}`;
    if (draft.type === 'state') {
      const identical = JSON.stringify(draft.snapshot) === JSON.stringify(previous);
      const diff = identical ? [] : diffSnapshots(previous, draft.snapshot);
      previous = draft.snapshot;
      return { id, t: draft.t, type: 'state', snapshot: draft.snapshot, diff };
    }
    if (draft.type === 'click') {
      return { id, t: draft.t, type: 'click', label: draft.label, ...(draft.target ? { target: draft.target } : {}) };
    }
    if (draft.type === 'network') {
      return {
        id,
        t: draft.t,
        type: 'network',
        method: draft.method,
        url: draft.url,
        status: draft.status,
        durationMs: draft.durationMs,
        requestBody: draft.requestBody ?? null,
        responseBody: draft.responseBody ?? null,
        error: null,
        transport: 'fetch',
      };
    }
    if (draft.type === 'error') {
      return { id, t: draft.t, type: 'error', kind: draft.kind, message: draft.message, ...(draft.stack ? { stack: draft.stack } : {}) };
    }
    if (draft.type === 'input') {
      return { id, t: draft.t, type: 'input', field: draft.field, label: draft.label, value: draft.value, sensitive: draft.sensitive };
    }
    if (draft.type === 'route') {
      return { id, t: draft.t, type: 'route', path: draft.path };
    }
    return { id, t: draft.t, type: 'console', level: draft.level, message: draft.message };
  });

  return sessionSchema.parse({
    id: def.id,
    title: def.title,
    appName: def.appName,
    category: def.category,
    tags: def.tags,
    scenario: def.scenario,
    startedAt: def.startedAt,
    durationMs: def.durationMs,
    env: def.env,
    initialState: def.initialState,
    events,
  });
}

// ---------------------------------------------------------------------------
// ① Checkout Payment Gateway — 외부 PG 복귀 후 완료 미반영 + 중복 결제
// ---------------------------------------------------------------------------
const checkoutSession = buildSession({
  id: 'sess-checkout-return-401',
  title: '외부 PG 결제 복귀 후 완료가 화면에 안 뜨고, 재시도로 결제가 두 번 접수됨',
  appName: 'Checkout Payment Gateway',
  category: '결제·PG',
  tags: ['Checkout', '외부 PG 복귀', '401 토큰 만료', '중복 결제', '상태 불일치'],
  scenario: "카드 결제를 마쳤는데 '결제 확인 중'에서 안 넘어가요. 다시 눌렀더니 98,000원이 두 번 결제됐다고 나와요.",
  startedAt: '2026-12-18T09:41:07+09:00',
  durationMs: 27_800,
  env: {
    url: 'https://checkout.example/pay',
    browser: 'Safari 18',
    viewport: '393×852',
    device: 'iPhone 15 · iOS 18.2',
    appVersion: 'web 2.14.3',
    userId: 'user_8f3a (마스킹)',
    source: 'prerecorded',
  },
  initialState: snap('주문 결제', '/pay', {
    '결제 금액': '0원',
    '배송지': '선택 안 함',
    '진행 상태': '입력 중',
  }),
  events: [
    route(0, '/pay'),
    click(0.8, '금액 입력', 'input[name="amount"]'),
    input(1.2, 'amount', '결제 금액', '49000'),
    input(1.6, 'destination', '배송지', '서울 강남구'),
    state(2.0, snap('주문 결제', '/pay', { '결제 금액': '49,000원', '배송지': '서울 강남구', '진행 상태': '입력 중' })),
    click(2.3, '주문 내용 확인', 'input[name="agree"]'),
    click(4.2, '결제하기', 'button[data-track="결제하기"]'),
    net(4.3, 'POST', 'https://checkout.example/api/orders', 200, 380, {
      req: '{"amount":49000,"destination":"11680"}',
      res: '{"orderId":"ORD-20261218-7781","amount":49000,"status":"CREATED"}',
    }),
    route(4.9, '/pay/external?orderId=ORD-20261218-7781'),
    state(
      5.0,
      snap('외부 결제창 (가상 PG)', '/pay/external?orderId=ORD-20261218-7781', {
        '주문번호': 'ORD-20261218-7781',
        '결제 금액': '49,000원',
        '진행 상태': '결제 대기',
      }),
    ),
    click(11.5, '카드 결제 승인', 'button[data-track="pg-card"]'),
    click(12.3, '결제 완료', 'button[data-track="pg-done"]'),
    route(13.0, '/pay/complete?orderId=ORD-20261218-7781&result=success'),
    state(
      13.1,
      snap(
        '결제 결과 확인',
        '/pay/complete?orderId=ORD-20261218-7781&result=success',
        { '주문번호': 'ORD-20261218-7781', '진행 상태': '완료 확인 중...', '결제 내역': '미반영' },
        [],
      ),
    ),
    net(13.15, 'POST', 'https://checkout.example/api/orders/ORD-20261218-7781/confirm', 401, 120, {
      req: '{"orderId":"ORD-20261218-7781"}',
      res: '{"error":"TOKEN_EXPIRED","message":"액세스 토큰이 만료되었습니다"}',
    }),
    net(13.16, 'GET', 'https://checkout.example/api/orders/ORD-20261218-7781/status', 401, 95, {
      res: '{"error":"TOKEN_EXPIRED","message":"액세스 토큰이 만료되었습니다"}',
    }),
    log(13.3, 'error', '[checkout] 확인 요청 실패 {"status":401,"code":"TOKEN_EXPIRED"}'),
    state(
      13.4,
      snap(
        '결제 결과 확인',
        '/pay/complete?orderId=ORD-20261218-7781&result=success',
        { '주문번호': 'ORD-20261218-7781', '진행 상태': '완료 확인 중...', '결제 내역': '미반영' },
        ['toast: 인증이 만료되었습니다. 다시 시도해 주세요'],
      ),
    ),
    net(13.9, 'POST', 'https://checkout.example/api/auth/refresh', 200, 160, {
      req: '{"refreshToken":"[REDACTED]"}',
      res: '{"accessToken":"[REDACTED]","expiresIn":1800}',
    }),
    net(14.1, 'GET', 'https://checkout.example/api/orders/ORD-20261218-7781/status', 200, 2800, {
      res: '{"orderId":"ORD-20261218-7781","status":"PAID","amount":49000,"paidAt":"2026-12-18T09:41:21+09:00"}',
    }),
    route(20.6, '/pay'),
    state(20.8, snap('주문 결제', '/pay', { '결제 금액': '49,000원', '배송지': '서울 강남구', '진행 상태': '입력 중' })),
    click(21.0, '결제하기', 'button[data-track="결제하기"]'),
    net(21.05, 'POST', 'https://checkout.example/api/orders', 200, 2600, {
      req: '{"amount":49000,"destination":"11680"}',
      res: '{"orderId":"ORD-20261218-7782","amount":49000,"status":"CREATED"}',
    }),
    click(21.6, '결제하기', 'button[data-track="결제하기"]'),
    net(21.62, 'POST', 'https://checkout.example/api/orders', 200, 900, {
      req: '{"amount":49000,"destination":"11680"}',
      res: '{"orderId":"ORD-20261218-7783","amount":49000,"status":"CREATED"}',
    }),
    state(21.8, snap('주문 결제', '/pay', { '결제 금액': '49,000원', '배송지': '서울 강남구', '진행 상태': '결제 진행 중...' })),
    net(22.6, 'POST', 'https://checkout.example/api/orders/ORD-20261218-7783/confirm', 409, 280, {
      req: '{"orderId":"ORD-20261218-7783"}',
      res: '{"error":"DUPLICATE_ORDER","message":"동일 금액의 주문이 이미 접수되었습니다"}',
    }),
    log(22.9, 'warn', '[checkout] 중복 접수 거절(409) — 기존 접수 건을 유지합니다'),
    net(23.7, 'POST', 'https://checkout.example/api/orders/ORD-20261218-7782/confirm', 200, 360, {
      req: '{"orderId":"ORD-20261218-7782"}',
      res: '{"orderId":"ORD-20261218-7782","status":"PAID","amount":49000}',
    }),
    state(
      24.15,
      snap(
        '결제 완료',
        '/pay/complete?orderId=ORD-20261218-7782',
        {
          '주문번호': 'ORD-20261218-7781 · ORD-20261218-7782',
          '결제 금액': '98,000원 (2건)',
          '진행 상태': '결제 완료',
          '결제 내역': '완료',
        },
        ['toast: 결제가 완료되었습니다'],
      ),
    ),
    click(26.4, '결제 내역 보기', 'button[data-track="history"]'),
  ],
});

// ---------------------------------------------------------------------------
// ② Multi-Tab Admin Console — 쿠키 덮어쓰기 401 로그아웃
// ---------------------------------------------------------------------------
const multitabAdminSession = buildSession({
  id: 'sess-admin-multitab-401',
  title: '다른 탭에서 로그인하자 기존 탭 승인이 401로 거절됐는데 화면엔 "승인 완료"로 표시됨',
  appName: 'Multi-Tab Admin Console',
  category: '인증·세션',
  tags: ['멀티탭', '쿠키 덮어쓰기', '401 로그아웃', '낙관적 UI', 'Unhandled Rejection'],
  scenario: "운영 어드민에서 주문 승인을 눌렀는데 '승인 완료'라고 떴어요. 그런데 실제로는 승인이 안 됐다고 합니다.",
  startedAt: '2026-12-18T14:22:31+09:00',
  durationMs: 14_200,
  env: {
    url: 'https://admin.console.example/orders/1042',
    browser: 'Chrome 131',
    viewport: '1440×900',
    device: 'Windows 11 · 데스크톱',
    appVersion: 'web 4.8.0',
    userId: 'admin_kim (마스킹)',
    source: 'prerecorded',
  },
  initialState: snap('주문 어드민 · 주문 상세', '/orders/1042', {
    '로그인 계정': '운영자 A (주문 어드민 · 탭 A)',
    '주문': '주문 #1042',
    '주문 상태': '승인 대기',
    '처리 상태': '—',
  }),
  events: [
    route(0, '/orders/1042'),
    click(1.5, '새 탭 · 정산 어드민 열기', 'a[data-track="open-settlement-admin"]'),
    route(1.6, '/settlements/2026-12'),
    net(1.7, 'POST', 'https://admin.console.example/api/auth/login', 200, 240, {
      req: '{"email":"operator@console.example","password":"[REDACTED]"}',
      res: '{"user":{"name":"운영자 B","role":"operator"},"expiresIn":3600}',
    }),
    state(
      2.0,
      snap(
        '정산 어드민 · 정산 관리',
        '/settlements/2026-12',
        {
          '로그인 계정': '운영자 B (정산 어드민 · 정산 담당 · 탭 B)',
          '정산 기간': '2026년 12월',
          '정산 합계': '조회 중...',
          '처리 상태': '로그인됨',
        },
        ['tab: 탭 B (정산 어드민)'],
      ),
    ),
    net(2.1, 'GET', 'https://admin.console.example/api/settlements?month=2026-12', 200, 410, {
      res: '{"items":[{"id":"ST-9931","amount":1280000,"status":"READY"}],"total":1280000}',
    }),
    state(
      2.6,
      snap(
        '정산 어드민 · 정산 관리',
        '/settlements/2026-12',
        {
          '로그인 계정': '운영자 B (정산 어드민 · 정산 담당 · 탭 B)',
          '정산 기간': '2026년 12월',
          '정산 합계': '1,280,000원',
          '처리 상태': '정산 목록 조회됨',
        },
        ['tab: 탭 B (정산 어드민)'],
      ),
    ),
    click(5.0, '주문 어드민 탭으로 돌아가기', 'button[data-track="back-to-orders"]'),
    route(5.1, '/orders/1042'),
    state(
      5.2,
      snap(
        '주문 어드민 · 주문 상세',
        '/orders/1042',
        {
          '로그인 계정': '운영자 A (주문 어드민 · 탭 A)',
          '주문': '주문 #1042',
          '주문 상태': '승인 대기',
          '처리 상태': '—',
        },
        ['tab: 탭 A (주문 어드민 · 다른 탭에서 로그인됨)'],
      ),
    ),
    click(6.3, '승인하기', 'button[data-track="approve"]'),
    net(6.35, 'POST', 'https://admin.console.example/api/orders/1042/approve', 401, 220, {
      req: '{"orderId":"1042","action":"APPROVE"}',
      res: '{"error":"SESSION_INVALID","message":"다른 탭에서 로그인이 갱신되어 현재 세션이 만료되었습니다"}',
    }),
    log(6.6, 'error', '[approve] 실패: 401 SESSION_INVALID'),
    state(
      6.62,
      snap(
        '주문 어드민 · 주문 상세',
        '/orders/1042',
        {
          '로그인 계정': '운영자 A (주문 어드민 · 탭 A)',
          '주문': '주문 #1042',
          '주문 상태': '승인 대기',
          '처리 상태': '승인 완료',
        },
        ['toast: 세션이 만료되었습니다. 다시 로그인해 주세요.'],
      ),
    ),
    net(6.8, 'GET', 'https://admin.console.example/api/me', 401, 90, { res: '{"error":"SESSION_INVALID"}' }),
    net(7.05, 'GET', 'https://admin.console.example/api/me', 401, 85, { res: '{"error":"SESSION_INVALID"}' }),
    err(
      7.3,
      'unhandledrejection',
      "TypeError: Cannot read properties of undefined (reading 'role')",
      "TypeError: Cannot read properties of undefined (reading 'role')\n    at AuthProvider (src/auth/AuthProvider.tsx:64:28)",
    ),
    state(
      7.5,
      snap(
        '주문 어드민 · 주문 상세',
        '/orders/1042',
        {
          '로그인 계정': '알 수 없음 (세션 만료)',
          '주문': '주문 #1042',
          '주문 상태': '승인 대기',
          '처리 상태': '승인 완료',
        },
        ['toast: 세션이 만료되었습니다. 다시 로그인해 주세요.', 'banner: 다시 로그인 필요'],
      ),
    ),
    route(8.2, '/login?returnTo=%2Forders%2F1042'),
    state(
      8.3,
      snap(
        '로그인',
        '/login?returnTo=%2Forders%2F1042',
        { 아이디: 'admin@console.example', 안내: '세션이 만료되었습니다. 다시 로그인해 주세요.' },
        ['banner: 다른 탭에서 로그인 정보가 갱신되었습니다'],
      ),
    ),
    click(10.5, '뒤로가기', 'button[data-track="back"]'),
    click(12.4, '탭 닫기', 'button[data-track="close-tab"]'),
  ],
});

// ---------------------------------------------------------------------------
// ③ Cart & Inventory — 주문서 만료 · 재고 부족 결제 실패
// ---------------------------------------------------------------------------
const cartSession = buildSession({
  id: 'sess-cart-expired-stockout',
  title: '주문서 만료 후 재고 부족으로 결제가 실패했는데 화면은 "결제 완료"로 표시됨',
  appName: 'Cart & Inventory',
  category: '재고·주문',
  tags: ['주문서 만료(410)', '재고 부족(409)', '504 타임아웃', '중복 요청', 'Uncaught Error'],
  scenario: "결제 버튼을 눌렀는데 '결제 완료'라고 나와서 기다리고 있어요. 주문 내역에는 아무것도 없어요.",
  startedAt: '2026-12-19T18:05:12+09:00',
  durationMs: 16_200,
  env: {
    url: 'https://cart.example/cart',
    browser: 'Chrome 131',
    viewport: '360×800',
    device: 'Galaxy S24 · Android 15',
    appVersion: 'mweb 3.2.1',
    userId: 'guest_2ba1 (마스킹)',
    source: 'prerecorded',
  },
  initialState: snap(
    '장바구니 · 주문서',
    '/cart',
    {
      '주문서 번호': 'Q-20261219-041',
      '주문서 유효시간': '0분 남음 (만료)',
      상품: '노트북 파우치 2개 외 1건',
      '결제 금액': '39,000원',
      '진행 상태': '결제 대기',
    },
    ['banner: 주문서가 곧 만료됩니다'],
  ),
  events: [
    route(0, '/cart'),
    click(1.2, '결제하기', 'button[data-track="pay"]'),
    net(1.25, 'POST', 'https://cart.example/api/checkout/session', 410, 320, {
      req: '{"quoteId":"Q-20261219-041"}',
      res: '{"error":"QUOTE_EXPIRED","message":"주문서가 만료되었습니다. 새 주문서를 발급받아 주세요."}',
    }),
    log(1.6, 'warn', '[checkout] 주문서 만료(410) — 자동 재발급을 시도합니다'),
    state(
      1.7,
      snap('장바구니 · 주문서', '/cart', {
        '주문서 번호': 'Q-20261219-041',
        '주문서 유효시간': '10분 (재발급 중)',
        상품: '노트북 파우치 2개 외 1건',
        '결제 금액': '39,000원',
        '진행 상태': '주문서 재발급 중...',
      }),
    ),
    net(1.8, 'POST', 'https://cart.example/api/checkout/session', 200, 280, {
      req: '{"quoteId":"Q-20261219-041","renew":true}',
      res: '{"quoteId":"Q-20261219-041-R1","totalAmount":39000,"expiresIn":600,"items":[{"name":"노트북 파우치","qty":2,"unitPrice":12000},{"name":"USB-C 허브","qty":1,"unitPrice":15000}]}',
    }),
    state(
      2.2,
      snap('장바구니 · 주문서', '/cart', {
        '주문서 번호': 'Q-20261219-041-R1',
        '주문서 유효시간': '10분',
        상품: '노트북 파우치 2개 외 1건',
        '결제 금액': '39,000원',
        '진행 상태': '결제 승인 요청 중...',
      }),
    ),
    net(2.3, 'POST', 'https://cart.example/api/payments/confirm', 409, 2600, {
      req: '{"quoteId":"Q-20261219-041-R1","amount":39000,"method":"card"}',
      res: '{"error":"OUT_OF_STOCK","message":"재고가 부족합니다","items":[{"name":"노트북 파우치","available":0}]}',
    }),
    click(3.1, '결제하기', 'button[data-track="pay"]'),
    net(3.12, 'POST', 'https://cart.example/api/payments/confirm', 504, 2900, {
      req: '{"quoteId":"Q-20261219-041-R1","amount":39000,"method":"card"}',
      res: '{"error":"GATEWAY_TIMEOUT","message":"결제 대행사 응답 시간 초과"}',
    }),
    state(
      5.0,
      snap(
        '결제 완료',
        '/checkout/complete',
        { '주문서 번호': 'Q-20261219-041-R1', '결제 금액': '39,000원', '진행 상태': '결제 완료', 영수증: '영수증을 확인하세요' },
        ['toast: 결제가 완료되었습니다'],
      ),
    ),
    route(5.1, '/checkout/complete'),
    log(5.4, 'error', '[checkout] 영수증 정보 없음: order=undefined'),
    err(
      5.5,
      'uncaught',
      "TypeError: Cannot read properties of null (reading 'totalAmount')",
      "TypeError: Cannot read properties of null (reading 'totalAmount')\n    at CheckoutComplete (src/pages/CheckoutComplete.tsx:48:21)",
    ),
    log(6.1, 'error', '[checkout] 재시도 실패 504'),
    state(
      6.6,
      snap(
        '결제 실패',
        '/cart',
        {
          '주문서 번호': 'Q-20261219-041-R1',
          상품: '노트북 파우치 2개 외 1건',
          '결제 금액': '39,000원',
          '재고 안내': '노트북 파우치: 재고 0개',
          '진행 상태': '결제 실패',
        },
        ['banner: 재고가 부족해 결제를 완료하지 못했습니다'],
      ),
    ),
    net(7.2, 'POST', 'https://cart.example/api/cart/revalidate', 200, 350, {
      req: '{"quoteId":"Q-20261219-041-R1"}',
      res: '{"items":[{"name":"노트북 파우치","qty":0,"available":0},{"name":"USB-C 허브","qty":1,"available":12}],"totalAmount":15000}',
    }),
    state(
      7.6,
      snap(
        '결제 실패',
        '/cart',
        {
          '주문서 번호': 'Q-20261219-041-R1',
          상품: 'USB-C 허브 1개 (노트북 파우치 품절)',
          '결제 금액': '15,000원',
          '재고 안내': '노트북 파우치: 재고 0개',
          '진행 상태': '결제 실패 · 품절 상품 제외됨',
        },
        ['banner: 재고가 부족해 결제를 완료하지 못했습니다'],
      ),
    ),
    click(9.8, '고객센터 문의', 'button[data-track="contact"]'),
    route(9.9, '/support/contact?order=Q-20261219-041-R1'),
    state(
      10.0,
      snap(
        '고객센터 문의',
        '/support/contact?order=Q-20261219-041-R1',
        { '문의 유형': '결제 오류', '주문서 번호': 'Q-20261219-041-R1', 첨부: '세션 로그 자동 첨부' },
        ['banner: 상담원 연결 대기'],
      ),
    ),
  ],
});

// ---------------------------------------------------------------------------
// ④ Subscription Billing — 5xx 재시도 폭주와 성공 후 "결제 실패" 표시
// ---------------------------------------------------------------------------
const subscriptionSession = buildSession({
  id: 'sess-subscription-renew-5xx-retry',
  appName: 'Subscription Billing',
  category: '결제·빌링',
  tags: ['5xx 재시도', '중복 청구 위험', '지연(503)', '상태 불일치'],
  title: '정기 결제 갱신 500 오류 후 자동 재시도가 겹쳐 삼중 청구 위험이 생기고, 성공 후에도 "결제 실패"가 표시됨',
  scenario: "구독 갱신 결제가 세 번이나 시도됐다는 알림이 왔어요. 카드 명세서에 3건이 찍혔을까 봐 걱정됩니다.",
  startedAt: '2026-12-19T09:00:04+09:00',
  durationMs: 13_400,
  env: {
    url: 'https://billing.example/account/subscription',
    browser: 'Chrome 131',
    viewport: '1440×900',
    device: 'macOS 15 · 데스크톱',
    appVersion: 'web 5.1.2',
    userId: 'member_71cd (마스킹)',
    source: 'prerecorded',
  },
  initialState: snap('구독 관리', '/account/subscription', {
    플랜: '프로 월간 (₩19,900)',
    '결제 수단': '신용카드 ****-4821',
    '구독 상태': '갱신 필요 (D-0)',
    '진행 상태': '대기',
  }),
  events: [
    route(0, '/account/subscription'),
    click(0.9, '지금 갱신하기', 'button[data-track="renew"]'),
    net(0.95, 'POST', 'https://billing.example/api/subscriptions/renew', 500, 600, {
      req: '{"subscriptionId":"SUB-88213","plan":"pro-monthly"}',
      res: '{"error":"PG_INTERNAL_ERROR","message":"결제 대행사 내부 오류","traceId":"tr_9f2c"}',
    }),
    log(1.6, 'warn', '[billing] renew 500 — 150ms 후 재시도 (1/3)'),
    net(1.75, 'POST', 'https://billing.example/api/subscriptions/renew', 500, 500, {
      req: '{"subscriptionId":"SUB-88213","plan":"pro-monthly"}',
      res: '{"error":"PG_INTERNAL_ERROR","message":"결제 대행사 내부 오류","traceId":"tr_9f2c"}',
    }),
    log(2.3, 'warn', '[billing] renew 500 — 250ms 후 재시도 (2/3)'),
    net(2.55, 'POST', 'https://billing.example/api/subscriptions/renew', 503, 2100, {
      req: '{"subscriptionId":"SUB-88213","plan":"pro-monthly"}',
      res: '{"error":"SERVICE_UNAVAILABLE","message":"결제 서비스 일시 중단","retryAfter":1}',
    }),
    log(4.7, 'warn', '[billing] renew 503 — 900ms 후 재시도 (3/3)'),
    net(5.6, 'POST', 'https://billing.example/api/subscriptions/renew', 200, 900, {
      req: '{"subscriptionId":"SUB-88213","plan":"pro-monthly"}',
      res: '{"subscriptionId":"SUB-88213","status":"ACTIVE","chargedAmount":19900,"receiptId":"RCPT-77120","attempt":4}',
    }),
    state(
      6.55,
      snap(
        '구독 관리',
        '/account/subscription',
        {
          플랜: '프로 월간 (₩19,900)',
          '결제 수단': '신용카드 ****-4821',
          '구독 상태': '활성 (2027-01-19까지)',
          '진행 상태': '결제 완료',
        },
        ['toast: 구독이 갱신되었습니다'],
      ),
    ),
    state(
      9.0,
      snap(
        '구독 관리',
        '/account/subscription',
        {
          플랜: '프로 월간 (₩19,900)',
          '결제 수단': '신용카드 ****-4821',
          '구독 상태': '활성 (2027-01-19까지)',
          '진행 상태': '결제 실패 — 카드를 확인해 주세요',
        },
        ['toast: 결제에 실패했습니다. 카드 정보를 확인해 주세요.'],
      ),
    ),
    log(9.15, 'error', '[billing] 처리되지 않은 실패 응답: 503 Service Unavailable (tr_9f2c)'),
    click(10.6, '고객센터에 문의하기', 'button[data-track="contact"]'),
    state(
      11.2,
      snap(
        '1:1 문의 작성',
        '/support/new?topic=billing',
        { '문의 유형': '중복 결제 확인 요청', '구독 ID': 'SUB-88213', 첨부: '세션 로그 자동 첨부' },
        ['banner: 상담원 연결 대기'],
      ),
    ),
  ],
});

// ---------------------------------------------------------------------------
// ⑤ OAuth / Verification Callback — 콜백 누락으로 인증 대기 고착 + 재요청 3연타 + 504
// ---------------------------------------------------------------------------
const oauthCallbackSession = buildSession({
  id: 'sess-oauth-callback-timeout',
  title: '외부 인증 콜백이 누락되어 "인증 대기"가 풀리지 않고 폴링 중 504 타임아웃이 발생함',
  appName: 'OAuth / Verification Callback',
  category: '로그인·인증',
  tags: ['OAuth', '콜백 누락', '504 타임아웃', '중복 요청', '폴링'],
  scenario: "소셜 로그인을 다 마쳤는데 '인증 확인 중'에서 계속 멈춰 있어요. 다시 하라고 해서 세 번 했어요.",
  startedAt: '2026-12-19T21:14:40+09:00',
  durationMs: 21_400,
  env: {
    url: 'https://auth.example/login/callback',
    browser: 'Safari 18',
    viewport: '393×852',
    device: 'iPhone 15 · iOS 18.2',
    appVersion: 'web 2.2.0',
    userId: 'guest_55fe (마스킹)',
    source: 'prerecorded',
  },
  initialState: snap('OAuth 로그인', '/login/callback', {
    '로그인 수단': '소셜 계정 (외부 IdP)',
    '인증 상태': '대기',
    '진행 상태': '인증 요청 전',
  }),
  events: [
    route(0, '/login/callback'),
    click(0.9, '소셜 로그인 계속하기', 'button[data-track="oauth-start"]'),
    net(0.95, 'POST', 'https://auth.example/api/oauth/session', 200, 340, {
      req: '{"provider":"[REDACTED]","purpose":"login"}',
      res: '{"requestId":"OAUTH-55021","expiresIn":180}',
    }),
    state(1.4, snap('OAuth 로그인', '/login/callback', { '로그인 수단': '소셜 계정 (외부 IdP)', '인증 상태': '외부 인증 페이지 이동', '진행 상태': '인증 대기' })),
    input(6.2, 'code', '인증 코드', '[REDACTED]', true),
    click(7.0, '인증 확인', 'button[data-track="oauth-verify"]'),
    net(7.05, 'POST', 'https://auth.example/api/oauth/OAUTH-55021/verify', 200, 410, {
      req: '{"code":"[REDACTED]"}',
      res: '{"requestId":"OAUTH-55021","result":"VERIFIED","redirectUrl":"/login/complete?token=[REDACTED]"}',
    }),
    route(7.6, '/login/complete?ref=oauth'),
    state(
      7.65,
      snap('로그인 완료 처리 중', '/login/complete', {
        '인증 상태': '인증 완료 (서버)',
        '로그인 처리': '확인 중...',
        '진행 상태': '세션 생성 대기',
      }),
    ),
    net(7.8, 'GET', 'https://auth.example/api/login/session?requestId=OAUTH-55021', 202, 260, {
      res: '{"state":"PENDING","message":"로그인 처리 대기 중"}',
    }),
    log(8.1, 'warn', '[auth] 세션 대기 중 — 1.5초 후 다시 확인'),
    net(9.6, 'GET', 'https://auth.example/api/login/session?requestId=OAUTH-55021', 202, 280, {
      res: '{"state":"PENDING","message":"로그인 처리 대기 중"}',
    }),
    net(11.4, 'GET', 'https://auth.example/api/login/session?requestId=OAUTH-55021', 202, 310, {
      res: '{"state":"PENDING","message":"로그인 처리 대기 중"}',
    }),
    net(13.2, 'GET', 'https://auth.example/api/login/session?requestId=OAUTH-55021', 504, 3300, {
      res: '{"error":"GATEWAY_TIMEOUT","message":"로그인 처리 서버 응답 시간 초과"}',
    }),
    state(
      16.6,
      snap(
        '로그인 완료 처리 중',
        '/login/complete',
        { '인증 상태': '인증 완료 (서버)', '로그인 처리': '확인 중... (지연)', '진행 상태': '세션 생성 대기' },
        ['toast: 일시적인 오류가 발생했습니다. 다시 시도해 주세요.'],
      ),
    ),
    click(17.4, '인증 다시 시도', 'button[data-track="retry-oauth"]'),
    net(17.45, 'POST', 'https://auth.example/api/oauth/session', 200, 300, {
      req: '{"provider":"[REDACTED]","purpose":"login"}',
      res: '{"requestId":"OAUTH-55022","expiresIn":180}',
    }),
    state(17.9, snap('OAuth 로그인', '/login/callback', { '로그인 수단': '소셜 계정 (외부 IdP)', '인증 상태': '외부 인증 페이지 이동 (재요청 2회차)', '진행 상태': '인증 대기' })),
    click(18.2, '인증 다시 시도', 'button[data-track="retry-oauth"]'),
    net(18.25, 'POST', 'https://auth.example/api/oauth/session', 200, 310, {
      req: '{"provider":"[REDACTED]","purpose":"login"}',
      res: '{"requestId":"OAUTH-55023","expiresIn":180}',
    }),
    state(18.9, snap('OAuth 로그인', '/login/callback', { '로그인 수단': '소셜 계정 (외부 IdP)', '인증 상태': '외부 인증 페이지 이동 (재요청 3회차)', '진행 상태': '인증 대기' })),
    click(19.4, '인증 다시 시도', 'button[data-track="retry-oauth"]'),
    net(19.45, 'POST', 'https://auth.example/api/oauth/session', 200, 320, {
      req: '{"provider":"[REDACTED]","purpose":"login"}',
      res: '{"requestId":"OAUTH-55024","expiresIn":180}',
    }),
    state(
      19.95,
      snap(
        'OAuth 로그인',
        '/login/callback',
        { '로그인 수단': '소셜 계정 (외부 IdP)', '인증 상태': '외부 인증 페이지 이동 (마지막 요청 OAUTH-55024)', '진행 상태': '인증 대기' },
        ['banner: 이전 요청은 만료되었습니다'],
      ),
    ),
    err(
      20.5,
      'unhandledrejection',
      "TypeError: Cannot read properties of undefined (reading 'requestId')",
      "TypeError: Cannot read properties of undefined (reading 'requestId')\n    at pollLoginSession (src/features/auth/oauth.ts:71:33)",
    ),
  ],
});

export const prerecordedSessions: Session[] = [
  checkoutSession,
  multitabAdminSession,
  cartSession,
  subscriptionSession,
  oauthCallbackSession,
];

export function getPrerecordedSession(id: string): Session | undefined {
  return prerecordedSessions.find((session) => session.id === id);
}
