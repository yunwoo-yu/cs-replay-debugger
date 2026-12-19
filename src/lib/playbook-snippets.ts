// 이 파일은 시나리오별 수정 전/후 코드와 회귀 테스트 스니펫을 문자열로 보관한다.
// DONATION/MULTITAB/CART 의 BEFORE 코드는 src/sandbox/SandboxRuntime.tsx 의 실제 핸들러 코드를 그대로 옮긴 것이며,
// src/lib/__tests__/scenario-playbooks.test.ts 가 원본 파일에 같은 코드가 남아 있는지 검증한다.

export const CART_AFTER = `export type ConfirmPaymentResult =
  | { ok: true; totalAmount: number }
  | { ok: false; status: number; message: string };

// 수정: 응답 ok 여부를 먼저 확인하고, 실패 응답(409/504)에는 order 가 없다고 가정해 방어적으로 읽는다.
export async function confirmPaymentRequest(
  quoteId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ConfirmPaymentResult> {
  const res = await fetchImpl(\`\${CART_BASE}/api/payments/confirm\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': quoteId },
    body: JSON.stringify({ quoteId, amount: 18400, method: 'card' }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    order?: { totalAmount?: number };
    message?: string;
  };
  if (!res.ok) {
    return { ok: false, status: res.status, message: data.message ?? \`confirm \${res.status}\` };
  }
  return { ok: true, totalAmount: data.order?.totalAmount ?? 18400 };
}

const confirmPayment = async (quoteId: string) => {
  const result = await confirmPaymentRequest(quoteId);
  if (!result.ok) {
    // 수정: 실패(409 재고 부족·504 타임아웃)면 완료 화면으로 넘어가지 않고 실패 상태를 보여준다.
    console.error('[checkout] 결제 승인 실패', result.status);
    setScreen('cart');
    setStatusText('결제 실패');
    setToast(
      result.status === 409
        ? '재고가 부족해 결제를 완료하지 못했습니다'
        : result.status === 504
          ? '결제 대행사 응답이 지연됐습니다. 잠시 후 다시 시도해 주세요'
          : \`결제에 실패했습니다 (\${result.status})\`,
    );
    return;
  }
  setScreen('done');
  setStatusText('결제 완료');
  setReceipt(\`영수증 · \${result.totalAmount.toLocaleString('ko-KR')}원\`);
  setToast('결제가 완료되었습니다');
};

const paymentInFlightRef = useRef(false);

const retryPayment = async () => {
  // 수정: in-flight 잠금으로 승인 대기 중 중복 요청(연타)을 막는다.
  if (paymentInFlightRef.current) return;
  paymentInFlightRef.current = true;
  try {
    setStatusText('결제 승인 요청 중...');
    const result = await confirmPaymentRequest(quoteNumber);
    if (!result.ok) {
      setStatusText('결제 실패');
      setToast(result.status === 409 ? '재고가 부족해 결제를 완료하지 못했습니다' : '결제에 실패했습니다');
      return;
    }
    setScreen('done');
    setStatusText('결제 완료');
  } finally {
    paymentInFlightRef.current = false;
  }
};`;

export const CART_BEFORE = `  const confirmPayment = async (quoteId: string) => {
    const res = await fetch(\`\${CART_BASE}/api/payments/confirm\`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId, amount: 18400, method: 'card' }),
    });
    // (재현용 버그) 응답 성공 여부와 무관하게 완료 화면으로 전환한다.
    setScreen('done');
    setStatusText('결제 완료');
    setReceipt('영수증을 확인하세요');
    setToast('결제가 완료되었습니다');
    if (!res.ok) console.error('[checkout] 결제 승인 실패', res.status);
    const data = (await res.json()) as { order?: { totalAmount: number } };
    // (재현용 버그) 실패 응답(409)에는 order 가 없어 여기서 TypeError → unhandled rejection
    const totalAmount = (data as { order: { totalAmount: number } }).order.totalAmount;
    setReceipt(\`영수증 · \${Number(totalAmount).toLocaleString('ko-KR')}원\`);
  };

  const pay = async () => {
    setScreen('paying');
    setStatusText('주문서 재발급 중...');
    setBanner(null);
    const first = await fetch(\`\${CART_BASE}/api/checkout/session\`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: 'Q-LIVE-041' }),
    });
    if (first.status === 410) {
      console.warn('[checkout] 주문서 만료(410) — 자동 재발급을 시도합니다');
      setQuoteValid('10분 (재발급됨)');
      setQuoteNumber('Q-LIVE-041-R1');
      const renewed = await fetch(\`\${CART_BASE}/api/checkout/session\`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ quoteId: 'Q-LIVE-041', renew: true }),
      });
      if (renewed.ok) {
        await renewed.json();
        setStatusText('결제 승인 요청 중...');
        await confirmPayment('Q-LIVE-041-R1');
      }
    }
  };

  const retryPayment = async () => {
    setStatusText('결제 승인 요청 중...');
    const res = await fetch(\`\${CART_BASE}/api/payments/confirm\`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: 'Q-LIVE-041-R1', amount: 18400, method: 'card' }),
    });
    if (!res.ok) console.error('[checkout] 재시도 실패', res.status);
  };`;

export const CART_TEST = `import { describe, expect, it, vi } from 'vitest';
import { confirmPaymentRequest } from '../SandboxRuntime';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('미리주문 마켓 결제 승인 회귀 테스트', () => {
  it('409 재고 부족 응답은 성공으로 처리하지 않고 상태와 메시지를 반환한다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(409, {
        error: 'OUT_OF_STOCK',
        message: '재고가 부족합니다',
        items: [{ name: '새송이버섯', available: 0 }],
      }),
    ) as unknown as typeof fetch;

    const result = await confirmPaymentRequest('Q-LIVE-041-R1', fetchImpl);

    expect(result).toEqual({ ok: false, status: 409, message: '재고가 부족합니다' });
  });

  it('200 응답에 order 가 없어도 TypeError 없이 기본 금액으로 처리한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {})) as unknown as typeof fetch;
    await expect(confirmPaymentRequest('Q-LIVE-041-R1', fetchImpl)).resolves.toEqual({ ok: true, totalAmount: 18400 });
  });

  it('승인 요청에 Idempotency-Key(quoteId)를 붙여 중복 승인을 막는다', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)['idempotency-key']).toBe('Q-LIVE-041-R1');
      return jsonResponse(200, { order: { totalAmount: 18400 } });
    }) as unknown as typeof fetch;

    await confirmPaymentRequest('Q-LIVE-041-R1', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});`;

export const DONATION_AFTER = `export interface DonationReturnResult {
  paid: boolean;
  statusText: string;
  memo: string;
}

// 수정: 401이면 토큰을 한 번 갱신하고 재조회 결과(PAID)를 화면 상태로 반환한다.
export async function confirmDonationAfterReturn(
  orderId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DonationReturnResult> {
  const confirm = await fetchImpl(\`\${DONATION_BASE}/api/donations/\${orderId}/confirm\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId }),
  });
  if (confirm.ok) return { paid: true, statusText: '납부 완료', memo: '반영됨' };
  if (confirm.status !== 401) return { paid: false, statusText: '완료 확인 중...', memo: '미반영' };

  await fetchImpl(\`\${DONATION_BASE}/api/auth/refresh\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: 'rt_live_9f3a2c' }),
  });
  const retry = await fetchImpl(\`\${DONATION_BASE}/api/donations/\${orderId}/status\`);
  const data = retry.ok ? ((await retry.json()) as { status?: string }) : null;
  if (data?.status === 'PAID') return { paid: true, statusText: '납부 완료', memo: '반영됨' };
  return { paid: false, statusText: '완료 확인 중...', memo: '미반영' };
}

// 수정: 응답 대기 중 연타·재시도가 겹치지 않도록 in-flight 잠금을 제공한다.
export function createDonationRetryGuard() {
  let inFlight = false;
  return {
    get locked() {
      return inFlight;
    },
    async run(task: () => Promise<void>): Promise<boolean> {
      if (inFlight) return false;
      inFlight = true;
      try {
        await task();
        return true;
      } finally {
        inFlight = false;
      }
    },
  };
}

// 수정: 500 응답에 order 객체가 없어도 예외 없이 실패를 반환한다.
export async function submitDonationRetry(
  payload: { amount: number; region: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; orderId: string | null }> {
  const res = await fetchImpl(\`\${DONATION_BASE}/api/donations\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': \`donation-\${payload.amount}-\${payload.region}\` },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { orderId?: string; amount?: number; message?: string };
  if (!res.ok || !data.orderId) {
    console.error('[donate] 재시도 실패', { status: res.status, message: data.message });
    return { ok: false, orderId: null };
  }
  return { ok: true, orderId: data.orderId };
}

const retryGuardRef = useRef(createDonationRetryGuard());

const handleReturn = async () => {
  const id = orderId;
  if (!id) return;
  setScreen('complete');
  setStatusText('완료 확인 중...');
  setMemo('미반영');
  setToast(null);
  const result = await confirmDonationAfterReturn(id);
  setStatusText(result.statusText);
  setMemo(result.memo);
  if (result.paid) setToast('납부가 완료되었습니다');
};

const handleRetry = async () => {
  await retryGuardRef.current.run(async () => {
    setStatusText('결제 진행 중...');
    setToast(null);
    const result = await submitDonationRetry({ amount, region });
    if (!result.ok || !result.orderId) {
      setToast('납부 요청에 실패했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    setOrderIds((prev) => [...prev, result.orderId as string]);
    setTotalAmount((prev) => prev + amount);
    setOrderId(result.orderId);
    setStatusText('납부 완료');
    setMemo('반영됨');
    setToast('납부가 완료되었습니다');
    setScreen('done');
  });
};`;

export const DONATION_BEFORE = `  const handleReturn = async () => {
    const id = orderId;
    if (!id) return;
    setScreen('complete');
    setStatusText('완료 확인 중...');
    setMemo('미반영');
    setToast(null);
    try {
      const confirm = await fetch(\`\${DONATION_BASE}/api/donations/\${id}/confirm\`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: id }),
      });
      if (!confirm.ok) throw new Error(\`confirm \${confirm.status}\`);
      setStatusText('납부 완료');
      setMemo('반영됨');
    } catch {
      console.error('[donate] 확인 요청 실패', { status: 401, code: 'TOKEN_EXPIRED' });
      setToast('인증이 만료되었습니다. 자동으로 다시 인증합니다...');
      await fetch(\`\${DONATION_BASE}/api/auth/refresh\`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'rt_live_9f3a2c' }),
      });
      const retry = await fetch(\`\${DONATION_BASE}/api/donations/\${id}/status\`);
      const data = (await retry.json()) as Record<string, unknown>;
      // (재현용 버그) 재시도 성공(200 PAID) 데이터를 받았지만 화면 상태(statusText/memo)를 갱신하지 않아
      // '완료 확인 중...' / '미반영'이 그대로 남는다.
      setLastSync(data);
    }
  };

  const handleRetry = async () => {
    // (재현용 버그) in-flight 잠금이 없어 버튼을 연달아 누르면 요청이 그대로 중복 전송된다.
    setStatusText('결제 진행 중...');
    setToast(null);
    const res = await fetch(\`\${DONATION_BASE}/api/donations\`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, region }),
    });
    const data = (await res.json()) as { orderId?: string; amount?: number };
    if (!res.ok) {
      // (재현용 버그) 500 응답에는 order 객체가 없는데 방어 없이 접근 → TypeError 가 unhandled rejection 으로 전파된다.
      const failedOrderId = (data as unknown as { order: { orderId: string } }).order.orderId;
      void failedOrderId;
      return;
    }
    setOrderIds((prev) => [...prev, data.orderId ?? 'UNKNOWN']);
    setTotalAmount((prev) => prev + (data.amount ?? 0));
    setOrderId(data.orderId ?? orderId);
    setStatusText('납부 완료');
    setMemo('반영됨');
    setToast('납부가 완료되었습니다');
    setScreen('done');
  };`;

export const DONATION_TEST = `import { describe, expect, it, vi } from 'vitest';
import { confirmDonationAfterReturn, createDonationRetryGuard, submitDonationRetry } from '../SandboxRuntime';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('고향사랑기부 외부 결제 복귀 회귀 테스트', () => {
  it('복귀 확인이 401이면 토큰을 한 번 갱신하고 재조회 PAID 응답을 화면 상태에 반영한다', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/confirm')) return jsonResponse(401, { error: 'TOKEN_EXPIRED' });
      if (url.endsWith('/api/auth/refresh')) return jsonResponse(200, { accessToken: 'renewed' });
      if (url.endsWith('/status')) return jsonResponse(200, { status: 'PAID', amount: 100000 });
      return jsonResponse(404, { error: 'NOT_FOUND' });
    }) as unknown as typeof fetch;

    const result = await confirmDonationAfterReturn('DN-20261218-7781', fetchImpl);

    expect(result).toEqual({ paid: true, statusText: '납부 완료', memo: '반영됨' });
    expect(calls.filter((url) => url.endsWith('/api/auth/refresh'))).toHaveLength(1);
    expect(calls.filter((url) => url.endsWith('/status'))).toHaveLength(1);
  });

  it('응답을 기다리는 동안 "납부 다시 시도"를 두 번 눌러도 요청은 한 번만 실행된다', async () => {
    const guard = createDonationRetryGuard();
    let release: () => void = () => {};
    const task = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));

    const first = guard.run(task);
    const second = guard.run(task);
    expect(guard.locked).toBe(true);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([true, false]);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('500 응답에 order 객체가 없어도 예외 없이 실패 상태로 반환한다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(500, { error: 'DB_UNIQUE_VIOLATION', message: '중복 납부 등록 제약 위반' }),
    ) as unknown as typeof fetch;
    await expect(submitDonationRetry({ amount: 100000, region: '경남 하동군' }, fetchImpl)).resolves.toEqual({
      ok: false,
      orderId: null,
    });
  });
});`;

export const GEN_4XX_AFTER = `export type CheckoutOutcome =
  | { ok: true; totalAmount: number }
  | { ok: false; status: number; message: string; retryAfterRenewal: boolean };

// 수정: 응답 ok 여부를 먼저 확인하고 상태코드별로 분기한다. (__STATUS__ 거절은 완료로 표시하지 않는다)
export async function submitCheckout(fetchImpl: typeof fetch = fetch): Promise<CheckoutOutcome> {
  const res = await fetchImpl("__ENDPOINT__", { method: "__METHOD__" });
  const data = (await res.json().catch(() => ({}))) as {
    order?: { totalAmount?: number };
    message?: string;
  };
  if (res.status === 410) return { ok: false, status: 410, message: data.message ?? "만료됨", retryAfterRenewal: true };
  if (!res.ok) return { ok: false, status: res.status, message: data.message ?? \`failed: \${res.status}\`, retryAfterRenewal: false };
  return { ok: true, totalAmount: data.order?.totalAmount ?? 0 };
}`;

export const GEN_4XX_BEFORE = `// 증상: 4xx 거절 응답(만료·재고 부족)인데도 완료 상태로 화면을 바꾸고 응답 본문을 그대로 사용한다.
export async function submitCheckout(fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl("__ENDPOINT__", { method: "__METHOD__" });
  setStatus("완료");
  const data = await res.json();
  return data.order.totalAmount;
}`;

export const GEN_4XX_TEST = `import { describe, expect, it, vi } from "vitest";
import { submitCheckout } from "../request-result";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("4xx 거절 응답 회귀 테스트 — __ENDPOINT__", () => {
  it("__STATUS__ 거절 응답은 완료로 처리하지 않고 실패 상태와 메시지를 반환한다", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(__STATUS__, { error: "REJECTED", message: "업무 규칙으로 거절되었습니다" }),
    );
    const result = await submitCheckout(fetchImpl as unknown as typeof fetch);
    expect(result).toMatchObject({ ok: false, status: __STATUS__ });
  });

  it("200 응답에 order 가 없어도 TypeError 없이 처리한다", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    await expect(submitCheckout(fetchImpl as unknown as typeof fetch)).resolves.toEqual({ ok: true, totalAmount: 0 });
  });
});`;

export const GEN_5XX_AFTER = `const MAX_ATTEMPTS = 3;

export async function postJson(
  path: string,
  body: unknown,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<unknown> {
  // 수정: 재시도 전체에 같은 Idempotency-Key 를 붙여 서버가 중복 처리를 거절하게 한다.
  const idempotencyKey = crypto.randomUUID();
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const res = await fetchImpl(path, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    lastStatus = res.status;
    // 수정: 5xx·429 만 지수 백오프로 재시도하고 4xx 는 즉시 중단한다.
    if (res.status < 500 && res.status !== 429) break;
    await sleep(150 * 2 ** attempt);
  }
  throw new Error(\`request failed: \${lastStatus}\`);
}`;

export const GEN_5XX_BEFORE = `// 증상: 5xx 응답에도 같은 쓰기 요청을 키 없이 반복 전송한다.
export async function postJson(path: string, body: unknown) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
  }
  throw new Error("request failed");
}`;

export const GEN_5XX_TEST = `import { describe, expect, it, vi } from "vitest";
import { postJson } from "../retry-fetch";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("5xx 재시도 회귀 테스트", () => {
  it("500·503 후 200 이 오면 같은 Idempotency-Key 로 재시도하고 성공한다", async () => {
    const keys: string[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      keys.push(String((init?.headers as Record<string, string>)["idempotency-key"] ?? ""));
      const call = fetchImpl.mock.calls.length;
      if (call === 1) return jsonResponse(500, { error: "PG_INTERNAL_ERROR" });
      if (call === 2) return jsonResponse(503, { error: "SERVICE_UNAVAILABLE" });
      return jsonResponse(200, { ok: true });
    });
    const result = await postJson("__ENDPOINT__", { id: "SUB-88213" }, fetchImpl as unknown as typeof fetch, async () => {});
    expect(result).toEqual({ ok: true });
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });

  it("4xx 응답은 재시도하지 않고 바로 실패한다", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(400, { error: "BAD_REQUEST" }));
    await expect(
      postJson("__ENDPOINT__", {}, fetchImpl as unknown as typeof fetch, async () => {}),
    ).rejects.toThrow("400");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});`;

export const GEN_AUTH_AFTER = `let refreshing: Promise<void> | null = null;

async function refreshAccessToken(): Promise<void> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "include" }).then(() => undefined);
  try {
    await refreshing;
  } finally {
    refreshing = null;
  }
}

// 수정: 401을 받으면 토큰 갱신을 한 번만 수행하고 같은 요청을 1회 재시도한다.
export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res = await fetch(path, { ...init, credentials: "include" });
  if (res.status === 401 || res.status === 403) {
    await refreshAccessToken();
    res = await fetch(path, { ...init, credentials: "include" });
  }
  if (!res.ok) throw new Error("request failed: " + res.status);
  return (await res.json()) as T;
}`;

export const GEN_AUTH_BEFORE = `// 증상: 로그인(토큰)이 만료된 상태에서도 업무 요청을 먼저 보낸다.
export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error("request failed: " + res.status);
  return (await res.json()) as T;
}`;

export const GEN_AUTH_TEST = `import { describe, expect, it, vi } from "vitest";
import { requestJson } from "../http-client";

describe("401 만료 후 재시도 회귀 테스트", () => {
  it("401이면 토큰 갱신을 한 번만 하고 같은 요청을 재시도해 성공한다", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/api/auth/refresh")) return new Response("{}", { status: 200 });
      const sameUrlCount = calls.filter((item) => item === url).length;
      if (sameUrlCount === 1) return new Response("{}", { status: 401 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchImpl);
    await expect(requestJson("__ENDPOINT__")).resolves.toEqual({ ok: true });
    expect(calls.filter((url) => url.endsWith("/api/auth/refresh"))).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});`;

export const GEN_DELAY_AFTER = `// 수정: 타임아웃을 두고 초과 시 요청을 중단해 사용자가 무한 로딩에 갇히지 않게 한다.
export async function fetchStatus(
  path: string,
  timeoutMs = 8000,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(path, { signal: controller.signal });
    if (!res.ok) throw new Error(\`request failed: \${res.status}\`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}`;

export const GEN_DELAY_BEFORE = `// 증상: 응답 시간 제한이 없어 2초 넘게 걸리는 요청에도 화면은 그대로 대기하고 버튼은 계속 눌린다.
export async function fetchStatus(path: string) {
  const res = await fetch(path);
  return res.json();
}`;

export const GEN_DELAY_TEST = `import { describe, expect, it, vi } from "vitest";
import { fetchStatus } from "../fetch-with-timeout";

describe("응답 지연 타임아웃 회귀 테스트", () => {
  it("지정한 시간 안에 응답이 오지 않으면 요청을 중단하고 오류로 끝낸다", async () => {
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
    );
    await expect(fetchStatus("__ENDPOINT__", 10, fetchImpl as unknown as typeof fetch)).rejects.toThrow();
  });

  it("제한 시간 안에 성공하면 본문을 반환한다", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status: "PAID" }), { status: 200 }));
    await expect(fetchStatus("__ENDPOINT__", 500, fetchImpl as unknown as typeof fetch)).resolves.toEqual({ status: "PAID" });
  });
});`;

export const GEN_DUP_AFTER = `const inFlight = new Set<string>();

// 수정: 같은 요청이 응답을 기다리는 동안 다시 호출되면 null 을 돌려주고 전송하지 않는다.
export async function submitOnce<T>(key: string, task: () => Promise<T>): Promise<T | null> {
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  try {
    return await task();
  } finally {
    inFlight.delete(key);
  }
}

export async function submitOrder(
  payload: { amount: number },
  fetchImpl: typeof fetch = fetch,
): Promise<unknown | null> {
  const key = "__METHOD__ __ENDPOINT__ " + JSON.stringify(payload);
  return submitOnce(key, async () => {
    const res = await fetchImpl("__ENDPOINT__", {
      method: "__METHOD__",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(\`request failed: \${res.status}\`);
    return res.json();
  });
}`;

export const GEN_DUP_BEFORE = `// 증상: 제출 버튼에 in-flight 잠금이 없어 응답 대기 중 연타하면 같은 요청이 그대로 중복 전송된다.
export async function submitOrder(payload: { amount: number }) {
  const res = await fetch("__ENDPOINT__", {
    method: "__METHOD__",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}`;

export const GEN_DUP_TEST = `import { describe, expect, it, vi } from "vitest";
import { submitOrder } from "../submit-guard";

describe("중복 요청 회귀 테스트 — __ENDPOINT__", () => {
  it("응답을 기다리는 동안 같은 제출을 두 번 호출해도 서버 요청은 한 번만 나간다", async () => {
    let release: (res: Response) => void = () => {};
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    const first = submitOrder({ amount: 100000 }, fetchImpl as unknown as typeof fetch);
    const second = submitOrder({ amount: 100000 }, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    release(new Response(JSON.stringify({ orderId: "ORD-1" }), { status: 200 }));
    await expect(Promise.all([first, second])).resolves.toEqual([{ orderId: "ORD-1" }, null]);
  });
});`;

export const GEN_ERROR_AFTER = `// 수정: 본문 파싱 실패와 누락 필드를 옵셔널 체이닝·검증으로 방어하고 호출자가 실패를 처리하게 한다.
export async function readOrderId(res: Response): Promise<string | null> {
  const data = (await res.json().catch(() => null)) as { order?: { orderId?: string } } | null;
  const orderId = data?.order?.orderId;
  return typeof orderId === "string" && orderId.length > 0 ? orderId : null;
}`;

export const GEN_ERROR_BEFORE = `// 증상: 실패 응답에 없는 중첩 필드를 방어 없이 읽어 TypeError 가 전파된다.
export async function readOrderId(res: Response): Promise<string> {
  const data = (await res.json()) as { order: { orderId: string } };
  return data.order.orderId;
}`;

export const GEN_ERROR_TEST = `import { describe, expect, it } from "vitest";
import { readOrderId } from "../safe-response";

describe("실패 응답 필드 방어 회귀 테스트 — __ENDPOINT__", () => {
  it("오류 응답에 order 객체가 없어도 예외 없이 null 을 반환한다", async () => {
    const res = new Response(JSON.stringify({ error: "DB_UNIQUE_VIOLATION" }), { status: 500 });
    await expect(readOrderId(res)).resolves.toBeNull();
  });

  it("정상 응답에서는 orderId 를 반환한다", async () => {
    const res = new Response(JSON.stringify({ order: { orderId: "DN-1" } }), { status: 200 });
    await expect(readOrderId(res)).resolves.toBe("DN-1");
  });
});`;

export const GEN_QUIET_AFTER = `// 수정: 실패한 사용자 행동을 onError 로 남겨, 다음 재현부터 원인을 추적할 근거를 확보한다.
export async function runUserAction(
  action: () => Promise<void>,
  onError?: (error: unknown) => void,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    onError?.(error);
    throw error;
  }
}`;

export const GEN_QUIET_BEFORE = `// 증상: 규칙 엔진이 감지할 오류·상태 기록 없이 사용자 행동이 실행되어 재현 근거가 남지 않는다.
export async function runUserAction(action: () => Promise<void>): Promise<void> {
  await action();
}`;

export const GEN_QUIET_TEST = `import { describe, expect, it, vi } from "vitest";
import { runUserAction } from "../instrumented-action";

describe("사용자 행동 오류 계측 회귀 테스트", () => {
  it("행동이 실패하면 오류를 기록하고 원래 예외를 다시 던진다", async () => {
    const onError = vi.fn();
    const failure = new Error("network down");
    await expect(runUserAction(async () => { throw failure; }, onError)).rejects.toThrow("network down");
    expect(onError).toHaveBeenCalledWith(failure);
  });
});`;

export const GEN_STATE_AFTER = `export type ScreenStatus = "완료" | "확인 중" | "실패";

// 수정: 화면 상태는 서버 응답(상태코드 + 본문 status)만으로 결정한다.
export function nextScreenStatus(status: number, data: { status?: string }): ScreenStatus {
  if (status >= 400) return "실패";
  const value = (data.status ?? "").toUpperCase();
  return value === "PAID" || value === "COMPLETED" || value === "APPROVED" || value === "ACTIVE" ? "완료" : "확인 중";
}

let latestRequest = 0;

export async function loadAndApplyStatus(fetchImpl: typeof fetch = fetch) {
  const seq = ++latestRequest;
  const res = await fetchImpl("__ENDPOINT__", { method: "__METHOD__" });
  const data = (await res.json().catch(() => ({}))) as { status?: string };
  // 수정: 뒤늦게 도착한 이전 요청의 응답은 무시해 최신 상태를 덮어쓰지 못하게 한다.
  if (seq !== latestRequest) return null;
  const next = nextScreenStatus(res.status, data);
  setStatus(next);
  return { next, data };
}`;

export const GEN_STATE_BEFORE = `// 증상: 서버 응답을 확인하기 전에 화면을 "완료"로 바꾸고, 실패 응답이 와도 되돌리지 않는다.
export async function loadAndApplyStatus(fetchImpl: typeof fetch = fetch) {
  setStatus("완료");
  const res = await fetchImpl("__ENDPOINT__", { method: "__METHOD__" });
  return res.json();
}`;

export const GEN_STATE_TEST = `import { describe, expect, it } from "vitest";
import { nextScreenStatus } from "../apply-server-state";

describe("서버 응답-화면 상태 불일치 회귀 테스트 — __ENDPOINT__", () => {
  it("실패 응답(4xx·5xx)은 완료가 아니라 실패로 분류한다", () => {
    expect(nextScreenStatus(409, { status: "PAID" })).toBe("실패");
    expect(nextScreenStatus(500, {})).toBe("실패");
  });

  it("성공 응답은 본문 상태값(PAID·ACTIVE 등)이 있을 때만 완료로 분류한다", () => {
    expect(nextScreenStatus(200, { status: "PAID" })).toBe("완료");
    expect(nextScreenStatus(200, { status: "ACTIVE" })).toBe("완료");
    expect(nextScreenStatus(200, { status: "PENDING" })).toBe("확인 중");
    expect(nextScreenStatus(200, {})).toBe("확인 중");
  });
});`;

export const IDENTITY_AFTER = `const POLL_INTERVAL_MS = 1500;
const MAX_POLL_ATTEMPTS = 3;

export interface PollDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export async function pollSignupSession(
  requestId: string,
  onState: (state: string) => void,
  deps: PollDeps = {},
): Promise<{ requestId: string; state: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    const res = await fetchImpl(\`https://signup.example/api/signup/session?requestId=\${encodeURIComponent(requestId)}\`);
    if (res.status === 504 || res.status === 408) {
      // 수정: 게이트웨이 타임아웃은 무한 대기·폴링 대신 즉시 사용자 안내와 수동 재확인으로 전환한다.
      onState('확인 지연 — 잠시 후 다시 확인해 주세요');
      throw new Error('signup session timeout');
    }
    const payload = (await res.json().catch(() => ({}))) as {
      state?: string;
      result?: { requestId?: string };
    };
    // 수정: 응답 shape 이 달라도 옵셔널 체이닝과 기본값으로 방어해 TypeError 를 없앤다.
    const nextRequestId = payload.result?.requestId ?? requestId;
    const state = payload.state ?? 'PENDING';
    if (res.ok && state === 'ACTIVE') {
      onState('가입 완료');
      return { requestId: nextRequestId, state };
    }
    if (attempt < MAX_POLL_ATTEMPTS - 1) await sleep(POLL_INTERVAL_MS);
  }
  onState('가입 처리 지연 — 고객센터에 문의해 주세요');
  throw new Error('signup session pending');
}

export async function requestIdentityCode(
  phone: string,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const res = await fetchImpl('https://signup.example/api/identity/requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, purpose: 'signup' }),
  });
  if (!res.ok) throw new Error(\`identity request failed: \${res.status}\`);
  const data = (await res.json().catch(() => ({}))) as { requestId?: string };
  if (!data.requestId) throw new Error('invalid identity response: requestId missing');
  return data.requestId;
}`;

export const IDENTITY_BEFORE = `// 본인인증 클라이언트 — 사전 세션 ⑤에서 관찰된 흐름을 옮긴 참고 핸들러
export async function pollSignupSession(requestId: string, onState: (state: string) => void) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(\`https://signup.example/api/signup/session?requestId=\${requestId}\`);
    const data = (await res.json()) as { state?: string; result?: { requestId: string } };
    // (재현용 버그) 202 PENDING·504 오류를 구분하지 않고 같은 간격으로 계속 폴링한다.
    if (data.state === 'PENDING') {
      await sleep(1500);
      continue;
    }
    // (재현용 버그) 응답에 result 가 없으면(504·오류 본문) 방어 없이 읽어 TypeError → Unhandled Rejection.
    const activeRequestId = data.result!.requestId;
    onState('가입 완료');
    return activeRequestId;
  }
  throw new Error('signup session pending');
}

export async function requestIdentityCode(phone: string) {
  // (재현용 버그) '인증 다시 시도'를 누를 때마다 새 요청을 만들고 응답에 requestId 가 없어도 그대로 돌려준다.
  const res = await fetch('https://signup.example/api/identity/requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, purpose: 'signup' }),
  });
  const data = (await res.json()) as { requestId?: string };
  return data.requestId as string;
}`;

export const IDENTITY_TEST = `import { describe, expect, it, vi } from 'vitest';
import { pollSignupSession, requestIdentityCode } from '../session';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const noDelay = async () => {};

describe('본인인증 폴링·콜백 누락 회귀 테스트', () => {
  it('가입 세션 확인이 504를 반환하면 무한 폴링하지 않고 즉시 타임아웃 오류로 전환한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(504, { error: 'GATEWAY_TIMEOUT' })) as unknown as typeof fetch;
    const states: string[] = [];
    await expect(
      pollSignupSession('IDV-55021', (state) => states.push(state), { fetchImpl, sleep: noDelay }),
    ).rejects.toThrow('timeout');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toContain('다시 확인');
  });

  it('202 PENDING 이 계속되면 최대 3회까지만 확인하고 사용자 안내와 함께 끝낸다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(202, { state: 'PENDING' })) as unknown as typeof fetch;
    await expect(
      pollSignupSession('IDV-55021', () => {}, { fetchImpl, sleep: noDelay }),
    ).rejects.toThrow('pending');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('응답에 state·result 가 없어도 TypeError 없이 PENDING 으로 처리한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {})) as unknown as typeof fetch;
    await expect(
      pollSignupSession('IDV-55021', () => {}, { fetchImpl, sleep: noDelay }),
    ).rejects.toThrow('pending');
  });

  it('인증 요청 응답에 requestId 가 없으면 명확한 오류를 던진다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { expiresIn: 180 })) as unknown as typeof fetch;
    await expect(requestIdentityCode('010-0000-0000', { fetchImpl })).rejects.toThrow('requestId');
  });
});`;

export const MULTITAB_AFTER = `export type ApproveResult = { ok: true } | { ok: false; status: number; message: string };

// 수정: 승인 실패를 성공으로 표시하지 않도록 응답 상태를 그대로 돌려준다.
export async function approveCampaign(campaignId: string, fetchImpl: typeof fetch = fetch): Promise<ApproveResult> {
  const res = await fetchImpl(\`\${ADMIN_BASE}/api/campaigns/\${campaignId}/approve\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ campaignId, action: 'APPROVE' }),
  });
  if (res.ok) return { ok: true };
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  return { ok: false, status: res.status, message: body.message ?? \`approve \${res.status}\` };
}

// 수정: 401 본문에 user 가 없어도 예외가 나지 않게 옵셔널 체이닝으로 읽는다.
export function readUserRole(payload: unknown): string | null {
  const user = (payload as { user?: { role?: string } } | null)?.user;
  return typeof user?.role === 'string' ? user.role : null;
}

// 수정: 다른 탭의 로그인으로 세션이 바뀐 사실을 같은 브라우저의 모든 탭에 알린다.
export function notifySessionInvalid(): void {
  try {
    localStorage.setItem('wello:session-invalid', String(Date.now()));
  } catch {
    /* 저장소가 막힌 환경 */
  }
}

const approve = async () => {
  if (approving) return;
  setApproving(true);
  try {
    const result = await approveCampaign('1042');
    if (!result.ok) {
      // 수정: 실패 경로에서는 절대 '승인 완료'로 바꾸지 않고 실패 상태를 표시한다.
      setProcessed('승인 실패');
      setToast(
        result.status === 401
          ? '다른 탭에서 로그인이 갱신되어 승인이 처리되지 않았습니다. 다시 로그인해 주세요.'
          : \`승인에 실패했습니다 (\${result.status}): \${result.message}\`,
      );
      if (result.status === 401) notifySessionInvalid();
      return;
    }
    // 수정: 세션 확인은 한 번만 호출하고 응답에 user 가 없어도 예외를 내지 않는다.
    const me = await fetch(\`\${ADMIN_BASE}/api/me\`);
    const role = readUserRole(await me.json().catch(() => null));
    if (role !== 'wellobiz_admin') {
      setProcessed('승인 실패');
      setBizAccount('알 수 없음 (세션 만료)');
      return;
    }
    setProcessed('승인 완료');
  } finally {
    setApproving(false);
  }
};`;

export const MULTITAB_BEFORE = `  const approve = async () => {
    if (approving) return;
    setApproving(true);
    try {
      const res = await fetch(\`\${ADMIN_BASE}/api/campaigns/1042/approve\`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ campaignId: '1042', action: 'APPROVE' }),
      });
      if (!res.ok) throw new Error(\`approve \${res.status}\`);
      setProcessed('승인 완료');
    } catch {
      console.error('[approve] 실패: 401 SESSION_INVALID');
      // (재현용 버그) 실패 경로에서도 finally 처럼 완료 상태를 화면에 기록한다.
      setProcessed('승인 완료');
      setBizAccount('김비즈 (세션 만료)');
      setToast('세션이 만료되었습니다. 다시 로그인해 주세요.');
      // 세션 확인을 두 번 연달아 호출하고, 401 응답의 user.role 을 방어 없이 읽는다
      await fetch(\`\${ADMIN_BASE}/api/me\`);
      const me = await fetch(\`\${ADMIN_BASE}/api/me\`);
      const data = (await me.json()) as { user?: { role?: string } };
      const role = (data.user as { role: string }).role; // TypeError → unhandled rejection
      setProcessed(role === 'wellobiz_admin' ? '승인 완료' : '승인 실패');
    } finally {
      setApproving(false);
    }
  };`;

export const MULTITAB_TEST = `import { describe, expect, it, vi } from 'vitest';
import { approveCampaign, readUserRole } from '../SandboxRuntime';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('멀티탭 어드민 승인 회귀 테스트', () => {
  it('승인이 401로 거절되면 ok:false 와 서버 메시지를 반환해 화면이 "승인 완료"로 바뀌지 않는다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(401, {
        error: 'SESSION_INVALID',
        message: '다른 탭에서 로그인이 갱신되어 현재 세션이 만료되었습니다',
      }),
    ) as unknown as typeof fetch;

    const result = await approveCampaign('1042', fetchImpl);

    expect(result).toMatchObject({ ok: false, status: 401 });
    if (!result.ok) expect(result.message).toContain('다른 탭');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('승인이 200이면 성공으로 처리한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { campaignId: '1042', status: 'APPROVED' })) as unknown as typeof fetch;
    await expect(approveCampaign('1042', fetchImpl)).resolves.toEqual({ ok: true });
  });

  it('401 본문에 user 객체가 없어도 role 을 읽다가 TypeError 가 나지 않는다', () => {
    expect(readUserRole({ error: 'SESSION_INVALID' })).toBeNull();
    expect(readUserRole({ user: { role: 'wellobiz_admin' } })).toBe('wellobiz_admin');
  });
});`;

export const SUBSCRIPTION_AFTER = `const RENEW_DELAYS_MS = [150, 250, 900];

export interface RenewDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface RenewResult {
  subscriptionId: string;
  status: string;
  chargedAmount: number;
  receiptId: string;
}

let renewInFlight: Promise<RenewResult> | null = null;

export function renewSubscription(subscriptionId: string, deps: RenewDeps = {}): Promise<RenewResult> {
  // 수정: 중복 클릭·중복 호출이 겹쳐도 진행 중인 요청 하나만 서버로 보낸다.
  if (renewInFlight) return renewInFlight;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  renewInFlight = doRenew(subscriptionId, fetchImpl, sleep).finally(() => {
    renewInFlight = null;
  });
  return renewInFlight;
}

async function doRenew(
  subscriptionId: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
): Promise<RenewResult> {
  // 수정: 재시도 전체가 같은 Idempotency-Key 를 공유하게 해 서버가 중복 청구를 거절하도록 한다.
  const idempotencyKey = \`renew-\${subscriptionId}-\${Date.now()}\`;
  let lastStatus = 0;
  for (let attempt = 0; attempt <= RENEW_DELAYS_MS.length; attempt += 1) {
    const res = await fetchImpl('https://billing.example/api/subscriptions/renew', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ subscriptionId, plan: 'pro-monthly' }),
    });
    if (res.ok) {
      const data = (await res.json()) as RenewResult;
      // 수정: 성공 응답을 받은 호출이 즉시 return 하므로, 뒤늦게 도착한 이전 실패 응답이 화면을 덮어쓰지 않는다.
      setStatus('결제 완료');
      return data;
    }
    lastStatus = res.status;
    // 수정: 5xx·429 만 지수 백오프로 제한 재시도하고 4xx 는 즉시 중단한다.
    if (res.status < 500 && res.status !== 429) break;
    await sleep(RENEW_DELAYS_MS[attempt] ?? 900);
  }
  setStatus(\`결제 실패 (\${lastStatus}) — 잠시 후 다시 시도하거나 고객센터에 문의해 주세요\`);
  throw new Error(\`subscription renew failed: \${lastStatus}\`);
}`;

export const SUBSCRIPTION_BEFORE = `// 구독 갱신 클라이언트 — 사전 세션 ④에서 관찰된 흐름을 옮긴 참고 핸들러
const RENEW_DELAYS_MS = [150, 250, 900];

export async function renewSubscription(subscriptionId: string) {
  for (let attempt = 0; attempt <= RENEW_DELAYS_MS.length; attempt += 1) {
    try {
      const res = await fetch('https://billing.example/api/subscriptions/renew', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subscriptionId, plan: 'pro-monthly' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { status: string; chargedAmount: number; receiptId: string };
        setStatus('결제 완료');
        return data;
      }
      // (재현용 버그 1) 5xx 에도 Idempotency-Key 없이 같은 갱신 요청을 최대 4번 재전송한다.
      // (재현용 버그 2) 먼저 보낸 실패 응답의 후속 처리가 성공(ACTIVE) 화면을 '결제 실패'로 덮어쓴다.
      console.error(\`[billing] renew \${res.status} — 재시도 \${attempt + 1}/3\`);
      setStatus('결제 실패 — 카드를 확인해 주세요');
    } catch (error) {
      console.error('[billing] renew 네트워크 오류', error);
    }
    await sleep(RENEW_DELAYS_MS[attempt] ?? 900);
  }
  throw new Error('subscription renew failed');
}`;

export const SUBSCRIPTION_TEST = `import { describe, expect, it, vi } from 'vitest';
import { renewSubscription } from '../renew-subscription';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const noDelay = async () => {};

describe('구독 갱신 재시도·중복 청구 회귀 테스트', () => {
  it('500·503 후 200 ACTIVE 가 오면 같은 Idempotency-Key 로 재시도하고 성공 응답을 반환한다', async () => {
    const keys: string[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      keys.push(String((init?.headers as Record<string, string>)['idempotency-key'] ?? ''));
      const call = fetchImpl.mock.calls.length;
      if (call === 1) return jsonResponse(500, { error: 'PG_INTERNAL_ERROR' });
      if (call === 2) return jsonResponse(503, { error: 'SERVICE_UNAVAILABLE' });
      return jsonResponse(200, {
        subscriptionId: 'SUB-88213',
        status: 'ACTIVE',
        chargedAmount: 19900,
        receiptId: 'RCPT-77120',
        attempt: 3,
      });
    }) as unknown as typeof fetch;

    const result = await renewSubscription('SUB-88213', { fetchImpl, sleep: noDelay });

    expect(result.status).toBe('ACTIVE');
    expect(keys).toHaveLength(3);
    expect(keys[0]).not.toBe('');
    expect(new Set(keys).size).toBe(1);
  });

  it('4xx 응답은 재시도하지 않고 즉시 실패로 끝낸다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(400, { error: 'INVALID_PLAN' })) as unknown as typeof fetch;
    await expect(renewSubscription('SUB-88213', { fetchImpl, sleep: noDelay })).rejects.toThrow('400');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('갱신을 동시에 두 번 호출해도 서버 요청은 한 번만 나간다', async () => {
    let resolveFirst: (res: Response) => void = () => {};
    const fetchImpl = vi.fn(
      () => new Promise<Response>((resolve) => { resolveFirst = resolve; }),
    ) as unknown as typeof fetch;

    const first = renewSubscription('SUB-CONCURRENT', { fetchImpl, sleep: noDelay });
    const second = renewSubscription('SUB-CONCURRENT', { fetchImpl, sleep: noDelay });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    resolveFirst(jsonResponse(200, { subscriptionId: 'SUB-CONCURRENT', status: 'ACTIVE', chargedAmount: 19900, receiptId: 'RCPT-1' }));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});`;
