import type { FetchLike } from '@replay-lens/sdk';

/**
 * 라이브 샌드박스용 가상 네트워크(transport).
 *
 * 리코더 SDK는 window.fetch 를 감싸 실제 호출을 기록하는데, 샌드박스에서는 그 아래
 * 실제 서버 대신 이 transport 가 Response 를 돌려준다. 앱 코드는 진짜 fetch() 를 호출하고
 * 실제 지연(setTimeout)과 상태코드·본문을 받으므로, SDK의 네트워크 수집 경로가
 * 가짜 로그가 아니라 실제로 동작한다.
 */

export type SandboxScenarioId = 'checkout' | 'multitab' | 'cart';

export interface SandboxScenarioInfo {
  id: SandboxScenarioId;
  name: string;
  appName: string;
  envUrl: string;
  title: string;
  description: string;
  steps: string[];
  autoLabel: string;
}

export const SANDBOX_SCENARIOS: SandboxScenarioInfo[] = [
  {
    id: 'checkout',
    name: 'Checkout 결제 플로우',
    appName: 'Checkout Payment Gateway (라이브 샌드박스)',
    envUrl: 'https://checkout.example/pay',
    title: '외부 PG 복귀 후 401 토큰 만료 → 완료 미반영 → 중복 결제',
    description: '금액을 입력하고 결제하기 → 외부 PG에서 돌아오면 토큰이 만료돼 401이 나고, 화면은 "완료 확인 중"에 멈춥니다. 다시 시도 버튼을 연달아 누르면 중복 요청과 Unhandled Error가 발생합니다.',
    steps: [
      '결제 금액(예: 49000)을 입력하고 배송지를 고른 뒤 주문 내용을 확인합니다.',
      '“결제하기”를 누르면 외부 결제창(가상 PG)으로 이동합니다.',
      '0.5초 이상 기다렸다가 “결제 완료하고 돌아오기”를 누릅니다 → 복귀 직후 401 인증 실패와 상태 미반영이 발생합니다.',
      '“완료 확인 중”이 3초 넘게 유지되면 “결제 다시 시도”를 0.4초 안에 두 번 누릅니다 → 중복 요청·서버 오류·Unhandled Rejection이 기록됩니다.',
      '녹화 중지를 누르면 방금 세션으로 바로 리플레이·AI 진단이 열립니다.',
    ],
    autoLabel: '자동으로 이 장애를 재현하기',
  },
  {
    id: 'multitab',
    name: '멀티탭 어드민',
    appName: 'Multi-Tab Admin Console (라이브 샌드박스)',
    envUrl: 'https://admin.console.example/orders/1042',
    title: '다른 탭 로그인으로 쿠키 덮어쓰기 → 승인 401 → 화면엔 "승인 완료"',
    description: '탭 B(정산 어드민)로 전환해 다른 계정으로 로그인하면 공유 쿠키가 덮어써집니다. 탭 A(주문 어드민)로 돌아와 승인하면 401이 나지만 화면에는 "승인 완료"가 표시되고 세션 확인 요청이 연달아 401로 실패합니다.',
    steps: [
      '“새 탭에서 정산 어드민 열기”를 누릅니다 → 다른 계정(운영자 B)으로 로그인되며 공유 세션이 바뀝니다.',
      '“주문 어드민 탭으로 돌아가기”를 누릅니다.',
      '“승인하기”를 누릅니다 → 승인 요청 401, 화면은 “승인 완료” 표시, /api/me 401 2연타, Unhandled Rejection이 기록됩니다.',
      '녹화 중지를 누르면 리플레이·AI 진단으로 이동합니다.',
    ],
    autoLabel: '자동으로 이 장애를 재현하기',
  },
  {
    id: 'cart',
    name: '장바구니 주문',
    appName: 'Cart & Inventory (라이브 샌드박스)',
    envUrl: 'https://cart.example/cart',
    title: '주문서 만료(410) → 재발급 → 재고 부족(409) → 화면엔 "결제 완료"',
    description: '결제하기를 누르면 만료된 주문서(410)를 자동 재발급한 뒤 결제 승인을 시도합니다. 승인은 재고 부족(409)으로 2.4초 만에 실패하지만 화면은 완료 스텝으로 넘어가고 예외가 발생합니다. 대기 중 “결제 다시 시도”를 누르면 중복 요청과 504가 겹칩니다.',
    steps: [
      '“결제하기”를 누릅니다 → 410 후 자동 재발급, 이어서 결제 승인 요청이 2.4초간 대기합니다.',
      '“결제 승인 요청 중”이 표시되면 0.25초 안에 “결제 다시 시도”를 누릅니다 → 같은 승인 요청이 중복 전송됩니다.',
      '409 응답 후 화면이 “결제 완료”로 바뀌고 Uncaught TypeError가 기록되며, 두 번째 요청은 504로 끝납니다.',
      '녹화 중지를 누르면 리플레이·AI 진단으로 이동합니다.',
    ],
    autoLabel: '자동으로 이 장애를 재현하기',
  },
];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function parseBody(init?: RequestInit): Record<string, unknown> {
  if (!init || typeof init.body !== 'string' || init.body.trim() === '') return {};
  try {
    const parsed = JSON.parse(init.body) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function requestOf(input: RequestInfo | URL, init?: RequestInit): { method: string; path: string; body: Record<string, unknown> } {
  const rawUrl =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : typeof Request !== 'undefined' && input instanceof Request ? input.url : String(input);
  const url = new URL(rawUrl, 'https://sandbox.local');
  const method = (init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')).toUpperCase();
  return { method, path: url.pathname, body: parseBody(init) };
}

export function createSandboxTransport(scenarioId: SandboxScenarioId): FetchLike {
  if (scenarioId === 'checkout') return createCheckoutTransport();
  if (scenarioId === 'multitab') return createMultitabTransport();
  return createCartTransport();
}

// ---------------------------------------------------------------------------
// Checkout Payment Gateway
// ---------------------------------------------------------------------------
function createCheckoutTransport(): FetchLike {
  let tokenExpiresAt = Number.POSITIVE_INFINITY;
  let creationTicket = 0;
  let sequence = 1001;
  const orders = new Map<string, { amount: number; destination: string; createdAt: number; paid: boolean }>();

  const tokenValid = () => Date.now() < tokenExpiresAt;

  return async (input, init) => {
    const { method, path, body } = requestOf(input, init);

    if (method === 'POST' && path === '/api/orders') {
      const ticket = ++creationTicket;
      const amount = typeof body.amount === 'number' ? body.amount : Number(body.amount ?? 0);
      const destination = typeof body.destination === 'string' ? body.destination : '서울 강남구';

      if (ticket === 1) {
        await sleep(320);
        const orderId = `ORD-LIVE-${sequence++}`;
        orders.set(orderId, { amount, destination, createdAt: Date.now(), paid: false });
        // 외부 PG에 머무는 동안 토큰이 만료되도록 0.5초 뒤 만료 시각을 잡아 둔다
        tokenExpiresAt = Date.now() + 500;
        return jsonResponse(200, { orderId, amount, destination, status: 'CREATED' });
      }
      if (ticket === 2) {
        await sleep(2100);
        if (!tokenValid()) return jsonResponse(401, { error: 'TOKEN_EXPIRED', message: '액세스 토큰이 만료되었습니다' });
        const orderId = `ORD-LIVE-${sequence++}`;
        orders.set(orderId, { amount, destination, createdAt: Date.now(), paid: false });
        return jsonResponse(200, { orderId, amount, destination, status: 'CREATED' });
      }
      // 세 번째 요청부터는 서버 중복 등록 제약에 걸린 것처럼 500 (연타로 들어온 중복 요청)
      await sleep(950);
      return jsonResponse(500, {
        error: 'DB_UNIQUE_VIOLATION',
        message: '중복 주문 등록 제약 위반: 동일 금액의 주문이 이미 접수되었습니다',
      });
    }

    if (method === 'POST' && path === '/api/auth/refresh') {
      await sleep(150);
      tokenExpiresAt = Date.now() + 3_600_000;
      return jsonResponse(200, { accessToken: 'eyJhbGciOiJIUzI1NiJ9.live-sandbox-signature', expiresIn: 3600 });
    }

    const statusMatch = /^\/api\/orders\/([^/]+)\/status$/.exec(path);
    if (method === 'GET' && statusMatch) {
      if (!tokenValid()) {
        await sleep(110);
        return jsonResponse(401, { error: 'TOKEN_EXPIRED', message: '액세스 토큰이 만료되었습니다' });
      }
      // 상태 조회 API가 평소보다 느린 상황 (2.1초 > 2초 지연 기준)
      await sleep(2100);
      const orderId = statusMatch[1] as string;
      const order = orders.get(orderId);
      if (!order) return jsonResponse(404, { error: 'NOT_FOUND', message: '주문 건을 찾을 수 없습니다' });
      const paid = order.paid || Date.now() - order.createdAt >= 600;
      order.paid = paid;
      return jsonResponse(200, {
        orderId,
        status: paid ? 'PAID' : 'CREATED',
        amount: order.amount,
        paidAt: new Date().toISOString(),
      });
    }

    const confirmMatch = /^\/api\/orders\/([^/]+)\/confirm$/.exec(path);
    if (method === 'POST' && confirmMatch) {
      if (!tokenValid()) {
        await sleep(130);
        return jsonResponse(401, { error: 'TOKEN_EXPIRED', message: '액세스 토큰이 만료되었습니다' });
      }
      await sleep(200);
      const orderId = confirmMatch[1] as string;
      const order = orders.get(orderId);
      if (order) order.paid = true;
      return jsonResponse(200, { orderId, status: 'PAID' });
    }

    await sleep(60);
    return jsonResponse(404, { error: 'NOT_FOUND', message: `${method} ${path} 경로가 없습니다` });
  };
}

// ---------------------------------------------------------------------------
// Multi-Tab Admin Console
// ---------------------------------------------------------------------------
function createMultitabTransport(): FetchLike {
  let cookieOwner: 'order_admin' | 'operator' = 'order_admin';
  let meCount = 0;

  return async (input, init) => {
    const { method, path, body } = requestOf(input, init);

    if (method === 'POST' && path === '/api/auth/login') {
      await sleep(240);
      const email = typeof body.email === 'string' ? body.email : '';
      const isOperator = email.startsWith('operator');
      if (isOperator) cookieOwner = 'operator';
      return jsonResponse(200, {
        user: { name: isOperator ? '운영자 B' : '운영자 A', role: isOperator ? 'operator' : 'order_admin' },
        expiresIn: 3600,
      });
    }

    if (method === 'GET' && path === '/api/settlements') {
      await sleep(300);
      return jsonResponse(200, {
        items: [{ id: 'ST-LIVE-9931', amount: 1280000, status: 'READY' }],
        total: 1280000,
      });
    }

    if (method === 'POST' && /^\/api\/orders\/[^/]+\/approve$/.test(path)) {
      await sleep(220);
      if (cookieOwner !== 'order_admin') {
        return jsonResponse(401, {
          error: 'SESSION_INVALID',
          message: '다른 탭에서 로그인이 갱신되어 현재 세션이 만료되었습니다',
        });
      }
      return jsonResponse(200, { orderId: '1042', status: 'APPROVED' });
    }

    if (method === 'GET' && path === '/api/me') {
      meCount += 1;
      await sleep(meCount === 1 ? 90 : 85);
      if (cookieOwner === 'operator') {
        return jsonResponse(401, { error: 'SESSION_INVALID', message: '탭의 세션이 다른 로그인으로 대체되었습니다' });
      }
      return jsonResponse(200, { user: { name: '운영자 A', role: 'order_admin' } });
    }

    await sleep(60);
    return jsonResponse(404, { error: 'NOT_FOUND', message: `${method} ${path} 경로가 없습니다` });
  };
}

// ---------------------------------------------------------------------------
// Cart & Inventory — 주문서 만료 · 재고 부족
// ---------------------------------------------------------------------------
function createCartTransport(): FetchLike {
  let confirmCount = 0;

  return async (input, init) => {
    const { method, path, body } = requestOf(input, init);

    if (method === 'POST' && path === '/api/checkout/session') {
      if (body.renew === true) {
        await sleep(280);
        return jsonResponse(200, {
          quoteId: 'Q-LIVE-041-R1',
          totalAmount: 39000,
          expiresIn: 600,
          items: [
            { name: '노트북 파우치', qty: 2, unitPrice: 12000 },
            { name: 'USB-C 허브', qty: 1, unitPrice: 15000 },
          ],
        });
      }
      await sleep(320);
      return jsonResponse(410, {
        error: 'QUOTE_EXPIRED',
        message: '주문서가 만료되었습니다. 새 주문서를 발급받아 주세요.',
      });
    }

    if (method === 'POST' && path === '/api/payments/confirm') {
      confirmCount += 1;
      if (confirmCount === 1) {
        // 결제 승인 게이트웨이가 오래 걸린 뒤 재고 부족으로 거절 (2.4초)
        await sleep(2400);
        return jsonResponse(409, {
          error: 'OUT_OF_STOCK',
          message: '재고가 부족합니다',
          items: [{ name: '노트북 파우치', available: 0 }],
        });
      }
      if (confirmCount === 2) {
        await sleep(2900);
        return jsonResponse(504, { error: 'GATEWAY_TIMEOUT', message: '결제 대행사 응답 시간 초과' });
      }
      await sleep(300);
      return jsonResponse(409, { error: 'ALREADY_PROCESSING', message: '이미 처리 중인 결제 요청입니다' });
    }

    if (method === 'POST' && path === '/api/cart/revalidate') {
      await sleep(350);
      return jsonResponse(200, {
        items: [
          { name: '노트북 파우치', qty: 0, available: 0 },
          { name: 'USB-C 허브', qty: 1, available: 12 },
        ],
        totalAmount: 15000,
      });
    }

    await sleep(60);
    return jsonResponse(404, { error: 'NOT_FOUND', message: `${method} ${path} 경로가 없습니다` });
  };
}
