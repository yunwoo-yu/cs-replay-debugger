import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { RecorderHandle } from '@replay-lens/sdk';
import type { UiSnapshot } from '../lib/types.ts';
import type { SandboxScenarioId } from './transport.ts';

/**
 * 라이브 샌드박스 미니 앱 3종.
 * 각 앱은 실제 fetch() · 실제 클릭/입력 이벤트 · 실제 상태 스냅샷을 사용하고,
 * 리코더 SDK(recorder)가 그대로 수집한다. 버그 코드는 주석으로 "(재현용 버그)" 표시.
 */

const formatWon = (value: number) => value.toLocaleString('ko-KR');

function useLiveRecording(recorder: RecorderHandle | null, snapshot: UiSnapshot): void {
  const serialized = JSON.stringify(snapshot);
  const path = snapshot.path ?? '';
  useEffect(() => {
    if (!recorder) return;
    recorder.captureState(snapshot);
    // snapshot 객체는 매 렌더 새로 만들지 않으므로 직렬화 문자열로 변경을 감지한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder, serialized]);
  useEffect(() => {
    if (!recorder || path === '') return;
    recorder.navigate(path);
  }, [recorder, path]);
}

export function SandboxRuntime({ scenarioId, recorder }: { scenarioId: SandboxScenarioId; recorder: RecorderHandle | null }) {
  if (scenarioId === 'checkout') return <CheckoutSandbox recorder={recorder} />;
  if (scenarioId === 'multitab') return <MultitabSandbox recorder={recorder} />;
  return <CartSandbox recorder={recorder} />;
}

// ---------------------------------------------------------------------------
// ① Checkout Payment Gateway
// ---------------------------------------------------------------------------
const CHECKOUT_BASE = 'https://checkout.example';
const DESTINATION_OPTIONS = ['서울 강남구', '경기 성남시', '부산 해운대구'];

function CheckoutSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [screen, setScreen] = useState<'form' | 'pg' | 'complete' | 'done'>('form');
  const [amountInput, setAmountInput] = useState('');
  const [destination, setDestination] = useState('');
  const [agree, setAgree] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderIds, setOrderIds] = useState<string[]>([]);
  const [amount, setAmount] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [statusText, setStatusText] = useState('입력 중');
  const [memo, setMemo] = useState('미반영');
  const [toast, setToast] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [, setLastSync] = useState<Record<string, unknown> | null>(null);

  const snapshot = useMemo<UiSnapshot>((): UiSnapshot => {
    if (screen === 'form') {
      const numeric = Number(amountInput);
      return {
        screen: '주문 결제',
        path: '/pay',
        fields: {
          '결제 금액': amountInput !== '' && numeric > 0 ? `${formatWon(numeric)}원` : '0원',
          '배송지': destination || '선택 안 함',
          '진행 상태': statusText,
        },
        flags: [],
      };
    }
    if (screen === 'pg') {
      return {
        screen: '외부 결제창 (가상 PG)',
        path: `/pay/external?orderId=${orderId ?? ''}`,
        fields: { '주문번호': orderId ?? '—', '결제 금액': `${formatWon(amount)}원`, '진행 상태': '결제 대기' },
        flags: ['PG: 외부 결제 페이지(시뮬레이션)'],
      };
    }
    if (screen === 'complete') {
      return {
        screen: '결제 결과 확인',
        path: `/pay/complete?orderId=${orderId ?? ''}`,
        fields: { '주문번호': orderId ?? '—', '진행 상태': statusText, '결제 내역': memo },
        flags: toast ? [`toast: ${toast}`] : [],
      };
    }
    return {
      screen: '결제 완료',
      path: `/pay/complete?orderId=${orderId ?? ''}`,
      fields: {
        '진행 상태': statusText,
        '접수 주문': `${orderIds.length}건 · ${orderIds.join(', ')}`,
        '누적 결제액': `${formatWon(totalAmount)}원`,
      },
      flags: toast ? [`toast: ${toast}`] : [],
    };
  }, [screen, amountInput, destination, orderId, orderIds, amount, totalAmount, statusText, memo, toast]);

  useLiveRecording(recorder, snapshot);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const numeric = Number(amountInput);
    if (!numeric || numeric <= 0 || destination === '' || !agree) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${CHECKOUT_BASE}/api/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: numeric, destination }),
      });
      const data = (await res.json()) as { orderId?: string; amount?: number };
      if (!res.ok || !data.orderId) throw new Error(`order ${res.status}`);
      setAmount(numeric);
      setOrderId(data.orderId);
      setOrderIds([data.orderId]);
      setTotalAmount(numeric);
      setStatusText('결제 대기');
      setToast(null);
      setScreen('pg');
    } catch (error) {
      console.error('[checkout] 결제 요청 실패', error);
      setToast('결제 요청에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturn = async () => {
    const id = orderId;
    if (!id) return;
    setScreen('complete');
    setStatusText('완료 확인 중...');
    setMemo('미반영');
    setToast(null);
    try {
      const confirm = await fetch(`${CHECKOUT_BASE}/api/orders/${id}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: id }),
      });
      if (!confirm.ok) throw new Error(`confirm ${confirm.status}`);
      setStatusText('결제 완료');
      setMemo('반영됨');
    } catch {
      console.error('[checkout] 확인 요청 실패', { status: 401, code: 'TOKEN_EXPIRED' });
      setToast('인증이 만료되었습니다. 자동으로 다시 인증합니다...');
      await fetch(`${CHECKOUT_BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'rt_live_9f3a2c' }),
      });
      const retry = await fetch(`${CHECKOUT_BASE}/api/orders/${id}/status`);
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
    const res = await fetch(`${CHECKOUT_BASE}/api/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, destination }),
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
    setStatusText('결제 완료');
    setMemo('반영됨');
    setToast('결제가 완료되었습니다');
    setScreen('done');
  };

  return (
    <div data-sandbox-screen={screen} className="scroll-thin h-full overflow-y-auto bg-panel p-4 text-ink">
      {screen === 'form' && (
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-[420px] flex-col gap-4">
          <div className="border-b border-line pb-3">
            <p className="text-[11px] font-medium text-muted">Checkout Payment Gateway</p>
            <h3 className="mt-0.5 text-[17px] font-semibold text-ink">주문 결제</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">결제 금액을 입력하고 배송지를 선택하면 외부 PG 결제창으로 이동합니다.</p>
          </div>
          <div className="flex flex-col gap-3">
            <label className="block text-[12px] font-medium text-ink" htmlFor="checkout-amount">
              결제 금액
              <div className="mt-1 flex items-center overflow-hidden rounded-md border border-line-2 bg-panel focus-within:border-ink">
                <input
                  id="checkout-amount"
                  data-testid="checkout-amount"
                  name="amount"
                  data-label="결제 금액"
                  inputMode="numeric"
                  value={amountInput}
                  onChange={(event) => setAmountInput(event.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 49000"
                  className="w-full px-3 py-2 text-right text-[15px] font-medium text-ink outline-none"
                />
                <span className="px-3 text-[12px] text-muted">원</span>
              </div>
            </label>
            <label className="block text-[12px] font-medium text-ink" htmlFor="checkout-destination">
              배송지
              <select
                id="checkout-destination"
                data-testid="checkout-destination"
                name="destination"
                data-label="배송지"
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
                className="mt-1 w-full rounded-md border border-line-2 bg-panel px-3 py-2 text-[13px] outline-none focus:border-ink"
              >
                <option value="">지역을 선택하세요</option>
                {DESTINATION_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <input
                type="checkbox"
                data-testid="checkout-confirm"
                aria-label="주문 내용 확인"
                data-label="주문 내용 확인"
                name="agree"
                checked={agree}
                onChange={(event) => setAgree(event.target.checked)}
                className="h-4 w-4 accent-zinc-900"
              />
              주문 내용과 결제 금액을 확인했습니다 (필수)
            </label>
          </div>
          {toast && <p className="border-l-2 border-danger bg-danger-soft px-3 py-2 text-[11.5px] text-danger">{toast}</p>}
          <button
            type="submit"
            data-testid="checkout-submit"
            data-track="결제하기"
            disabled={submitting || amountInput === '' || destination === '' || !agree}
            className="rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2 disabled:bg-panel-3 disabled:text-dim"
          >
            {submitting ? '요청 중…' : '결제하기'}
          </button>
        </form>
      )}

      {screen === 'pg' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-4">
          <div className="border-b border-line pb-3">
            <p className="text-[11px] font-medium text-muted">가상 PG · 외부 결제 페이지 (시뮬레이션)</p>
            <h3 className="mt-0.5 text-[17px] font-semibold text-ink">카드 결제를 진행해 주세요</h3>
          </div>
          <div className="divide-y divide-line border-y border-line text-[12.5px]">
            <div className="flex justify-between py-2">
              <span className="text-muted">주문번호</span>
              <span className="font-mono font-medium">{orderId}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-muted">결제 금액</span>
              <span className="font-medium">{formatWon(amount)}원</span>
            </div>
          </div>
          <div className="border-l-2 border-warn bg-warn-soft px-3 py-2 text-[11px] leading-relaxed text-warn">
            이 페이지에서 결제를 마치는 동안(0.5초 이상) 로그인 토큰이 만료됩니다. 실제 서비스에서 외부 결제창에 머무는 시간과 같은 상황입니다.
          </div>
          <button
            type="button"
            data-testid="pg-return"
            data-track="결제 완료하고 돌아오기"
            onClick={handleReturn}
            className="rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2"
          >
            결제 완료하고 돌아오기
          </button>
        </div>
      )}

      {screen === 'complete' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-4">
          <div>
            <p className="text-[11px] font-medium text-muted">Checkout · 결제 결과 확인</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-2 border-t-ink" />
              <h3 className="text-[16px] font-semibold text-ink">{statusText}</h3>
            </div>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12.5px]">
              <div className="flex justify-between py-2">
                <span className="text-muted">주문번호</span>
                <span className="font-mono font-medium">{orderId}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">결제 내역</span>
                <span className="font-medium text-danger">{memo}</span>
              </div>
            </div>
            {toast && <p className="mt-3 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[11.5px] text-warn">{toast}</p>}
          </div>
          <div className="rounded-md border border-line bg-panel-2 px-3 py-2 text-[11px] leading-relaxed text-muted">
            화면이 “완료 확인 중”에서 넘어가지 않아 고객이 다시 시도하는 상황입니다. 아래 버튼을 0.4초 안에 두 번 누르면 중복 요청이 발생합니다.
          </div>
          <button
            type="button"
            data-testid="checkout-retry"
            data-track="결제 다시 시도"
            onClick={handleRetry}
            className="rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2"
          >
            결제 다시 시도
          </button>
        </div>
      )}

      {screen === 'done' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-4">
          <div>
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-ok-line bg-ok-soft text-[18px] text-ok">✓</div>
            <h3 className="mt-2 text-center text-[16px] font-semibold text-ink">결제 완료</h3>
            <p className="mt-1 text-center text-[11.5px] text-muted">접수 주문과 누적 결제액을 확인해 주세요.</p>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12px]">
              <div className="flex justify-between gap-2 py-2">
                <span className="text-muted">접수 주문</span>
                <span className="text-right font-mono font-medium">{orderIds.join(', ')}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">누적 결제액</span>
                <span className="font-semibold text-ink">{formatWon(totalAmount)}원</span>
              </div>
            </div>
            {toast && <p className="mt-3 border border-ok-line bg-ok-soft px-3 py-2 text-[11.5px] text-ok">{toast}</p>}
          </div>
          <div className="rounded-md border border-line bg-panel-2 px-3 py-2 text-[11px] leading-relaxed text-muted">
            녹화 중지 후 리플레이에서 401 인증 실패 · 응답 지연 · 상태 불일치 · 중복 요청 · 서버 오류 · Unhandled Rejection이 실제로 탐지되는지 확인하세요.
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ② Multi-Tab Admin Console
// ---------------------------------------------------------------------------
const ADMIN_BASE = 'https://admin.console.example';

function MultitabSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [tab, setTab] = useState<'orders' | 'settlement'>('orders');
  const [processed, setProcessed] = useState('—');
  const [signedAccount, setSignedAccount] = useState('운영자 A (주문 어드민 · 탭 A)');
  const [settlementLoaded, setSettlementLoaded] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const snapshot = useMemo<UiSnapshot>((): UiSnapshot => {
    if (tab === 'settlement') {
      return {
        screen: '정산 어드민 · 정산 관리',
        path: '/settlements/2026-12',
        fields: {
          '로그인 계정': '운영자 B (정산 어드민 · 정산 담당 · 탭 B)',
          '정산 기간': '2026년 12월',
          '정산 합계': settlementLoaded ? '1,280,000원' : '조회 중...',
          '처리 상태': settlementLoaded ? '정산 목록 조회됨' : '로그인됨',
        },
        flags: ['tab: 탭 B (정산 어드민)'],
      };
    }
    return {
      screen: '주문 어드민 · 주문 상세',
      path: '/orders/1042',
      fields: {
        '로그인 계정': signedAccount,
        '주문': '주문 #1042',
        '주문 상태': '승인 대기',
        '처리 상태': processed,
      },
      flags: toast ? [`toast: ${toast}`] : ['tab: 탭 A (주문 어드민)'],
    };
  }, [tab, processed, signedAccount, settlementLoaded, toast]);

  useLiveRecording(recorder, snapshot);

  const openSettlement = async () => {
    setTab('settlement');
    setSettlementLoaded(false);
    try {
      const login = await fetch(`${ADMIN_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'operator@console.example', password: 'console-pw-1234' }),
      });
      if (!login.ok) return;
      await login.json();
      const list = await fetch(`${ADMIN_BASE}/api/settlements?month=2026-12`);
      if (list.ok) {
        await list.json();
        setSettlementLoaded(true);
      }
    } catch (error) {
      console.error('[console] 정산 목록 조회 실패', error);
    }
  };

  const backToOrders = () => {
    setTab('orders');
  };

  const approve = async () => {
    if (approving) return;
    setApproving(true);
    try {
      const res = await fetch(`${ADMIN_BASE}/api/orders/1042/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: '1042', action: 'APPROVE' }),
      });
      if (!res.ok) throw new Error(`approve ${res.status}`);
      setProcessed('승인 완료');
    } catch {
      console.error('[approve] 실패: 401 SESSION_INVALID');
      // (재현용 버그) 실패 경로에서도 finally 처럼 완료 상태를 화면에 기록한다.
      setProcessed('승인 완료');
      setSignedAccount('운영자 A (세션 만료)');
      setToast('세션이 만료되었습니다. 다시 로그인해 주세요.');
      // 세션 확인을 두 번 연달아 호출하고, 401 응답의 user.role 을 방어 없이 읽는다
      await fetch(`${ADMIN_BASE}/api/me`);
      const me = await fetch(`${ADMIN_BASE}/api/me`);
      const data = (await me.json()) as { user?: { role?: string } };
      const role = (data.user as { role: string }).role; // TypeError → unhandled rejection
      setProcessed(role === 'order_admin' ? '승인 완료' : '승인 실패');
    } finally {
      setApproving(false);
    }
  };

  return (
    <div data-sandbox-screen={tab} className="scroll-thin h-full overflow-y-auto bg-panel p-4 text-ink">
      {tab === 'orders' && (
        <div className="mx-auto flex max-w-[520px] flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-line pb-2 text-[11px] text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-ink" />
            <span className="font-medium text-ink">탭 A · 주문 어드민</span>
            <span className="ml-auto truncate font-mono text-dim">admin.console.example/orders/1042</span>
          </div>
          <div>
            <p className="text-[11px] font-medium text-muted">주문 어드민</p>
            <h3 className="mt-0.5 text-[17px] font-semibold text-ink">주문 상세 · 승인</h3>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12px]">
              <div className="flex justify-between gap-2 py-2">
                <span className="text-muted">로그인 계정</span>
                <span className="font-medium">{signedAccount}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">주문</span>
                <span className="font-medium">주문 #1042</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">주문 상태</span>
                <span className="font-medium">승인 대기</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">처리 상태</span>
                <span className={`font-medium ${processed === '승인 완료' ? 'text-ok' : 'text-muted'}`}>{processed}</span>
              </div>
            </div>
            <button
              type="button"
              data-testid="multitab-approve"
              data-track="승인하기"
              onClick={approve}
              className="mt-3 w-full rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2"
            >
              승인하기
            </button>
          </div>
          {toast && <p className="border-l-2 border-danger bg-danger-soft px-3 py-2 text-[11.5px] text-danger">{toast}</p>}
          <button
            type="button"
            data-testid="multitab-open-settlement"
            data-track="새 탭 · 정산 어드민 열기"
            onClick={openSettlement}
            className="rounded-md border border-line-2 bg-panel py-2.5 text-[12px] font-medium text-muted transition hover:border-ink hover:text-ink"
          >
            새 탭에서 정산 어드민 열기 (정산 관리 · 다른 계정 로그인)
          </button>
        </div>
      )}

      {tab === 'settlement' && (
        <div className="mx-auto flex max-w-[520px] flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-line pb-2 text-[11px] text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
            <span className="font-medium text-ink">탭 B · 정산 어드민</span>
            <span className="ml-auto truncate font-mono text-dim">admin.console.example/settlements/2026-12</span>
          </div>
          <div>
            <p className="text-[11px] font-medium text-muted">정산 어드민 · 정산 관리</p>
            <h3 className="mt-0.5 text-[17px] font-semibold text-ink">2026년 12월 정산</h3>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12px]">
              <div className="flex justify-between gap-2 py-2">
                <span className="text-muted">로그인 계정</span>
                <span className="font-medium">운영자 B (정산 어드민 · 정산 담당)</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">정산 합계</span>
                <span className="font-medium">{settlementLoaded ? '1,280,000원' : '조회 중...'}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">처리 상태</span>
                <span className="font-medium">{settlementLoaded ? '정산 목록 조회됨' : '로그인됨'}</span>
              </div>
            </div>
            <p className="mt-3 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[11px] leading-relaxed text-warn">
              같은 도메인의 쿠키를 이 계정(operator)으로 덮어썼습니다. 이제 탭 A로 돌아가 승인하면 기존 세션이 거절됩니다.
            </p>
          </div>
          <button
            type="button"
            data-testid="multitab-back-orders"
            data-track="주문 어드민 탭으로 돌아가기"
            onClick={backToOrders}
            className="rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2"
          >
            주문 어드민 탭으로 돌아가기
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ③ Cart & Inventory — 주문서 만료 · 재고 부족
// ---------------------------------------------------------------------------
const CART_BASE = 'https://cart.example';

function CartSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [screen, setScreen] = useState<'cart' | 'paying' | 'done'>('cart');
  const [statusText, setStatusText] = useState('결제 대기');
  const [quoteNumber, setQuoteNumber] = useState('Q-LIVE-041');
  const [quoteValid, setQuoteValid] = useState('0분 남음 (만료)');
  const [banner, setBanner] = useState<string | null>('주문서가 곧 만료됩니다');
  const [toast, setToast] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('영수증을 확인하세요');

  const snapshot = useMemo<UiSnapshot>((): UiSnapshot => {
    if (screen === 'done') {
      return {
        screen: '결제 완료',
        path: '/checkout/complete',
        fields: {
          '주문서 번호': quoteNumber,
          '결제 금액': '39,000원',
          '진행 상태': statusText,
          '영수증': receipt,
        },
        flags: toast ? [`toast: ${toast}`] : [],
      };
    }
    return {
      screen: '장바구니 · 주문서',
      path: '/cart',
      fields: {
        '주문서 번호': quoteNumber,
        '주문서 유효시간': quoteValid,
        '상품': '노트북 파우치 2개 외 1건',
        '결제 금액': '39,000원',
        '진행 상태': statusText,
      },
      flags: banner ? [`banner: ${banner}`] : [],
    };
  }, [screen, statusText, quoteNumber, quoteValid, banner, toast, receipt]);

  useLiveRecording(recorder, snapshot);

  const confirmPayment = async (quoteId: string) => {
    const res = await fetch(`${CART_BASE}/api/payments/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId, amount: 39000, method: 'card' }),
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
    setReceipt(`영수증 · ${Number(totalAmount).toLocaleString('ko-KR')}원`);
  };

  const pay = async () => {
    setScreen('paying');
    setStatusText('주문서 재발급 중...');
    setBanner(null);
    const first = await fetch(`${CART_BASE}/api/checkout/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: 'Q-LIVE-041' }),
    });
    if (first.status === 410) {
      console.warn('[checkout] 주문서 만료(410) — 자동 재발급을 시도합니다');
      setQuoteValid('10분 (재발급됨)');
      setQuoteNumber('Q-LIVE-041-R1');
      const renewed = await fetch(`${CART_BASE}/api/checkout/session`, {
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
    const res = await fetch(`${CART_BASE}/api/payments/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: 'Q-LIVE-041-R1', amount: 39000, method: 'card' }),
    });
    if (!res.ok) console.error('[checkout] 재시도 실패', res.status);
  };

  return (
    <div data-sandbox-screen={screen} className="scroll-thin h-full overflow-y-auto bg-panel p-4 text-ink">
      {screen === 'cart' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-4">
          <div className="border-b border-line pb-3">
            <p className="text-[11px] font-medium text-muted">Cart &amp; Inventory · 주문서</p>
            <h3 className="mt-0.5 text-[17px] font-semibold text-ink">장바구니</h3>
            {banner && <p className="mt-2 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[11.5px] text-warn">{banner}</p>}
          </div>
          <div className="divide-y divide-line border-y border-line text-[12px]">
            <div className="flex justify-between py-2">
              <span className="text-muted">주문서 번호</span>
              <span className="font-mono font-medium">{quoteNumber}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-muted">주문서 유효시간</span>
              <span className="font-medium text-danger">{quoteValid}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-muted">상품</span>
              <span className="font-medium">노트북 파우치 2개 외 1건</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-muted">결제 금액</span>
              <span className="font-semibold">39,000원</span>
            </div>
          </div>
          <button
            type="button"
            data-testid="cart-pay"
            data-track="결제하기"
            onClick={pay}
            className="rounded-md bg-ink py-2.5 text-[13px] font-semibold text-white transition hover:bg-accent-2"
          >
            결제하기
          </button>
        </div>
      )}

      {screen === 'paying' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-4">
          <div>
            <p className="text-[11px] font-medium text-muted">Cart &amp; Inventory · 결제 진행</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-2 border-t-ink" />
              <h3 className="text-[15px] font-semibold text-ink">{statusText}</h3>
            </div>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12px]">
              <div className="flex justify-between py-2">
                <span className="text-muted">주문서 번호</span>
                <span className="font-mono font-medium">{quoteNumber}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">주문서 유효시간</span>
                <span className="font-medium">{quoteValid}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">결제 금액</span>
                <span className="font-semibold">39,000원</span>
              </div>
            </div>
            <p className="mt-3 rounded-md border border-line bg-panel-2 px-3 py-2 text-[11px] leading-relaxed text-muted">
              결제 승인 응답을 기다리는 중입니다(약 2.4초). 이때 버튼이 그대로 눌리는 것이 중복 요청 버그입니다.
            </p>
          </div>
          <button
            type="button"
            data-testid="cart-retry"
            data-track="결제 다시 시도"
            onClick={retryPayment}
            className="rounded-md border border-line-2 bg-panel py-2.5 text-[12.5px] font-semibold text-ink transition hover:border-ink"
          >
            결제 다시 시도
          </button>
        </div>
      )}

      {screen === 'done' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-4">
          <div>
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-ok-line bg-ok-soft text-[18px] text-ok">✓</div>
            <h3 className="mt-2 text-center text-[16px] font-semibold text-ink">결제 완료</h3>
            <div className="mt-3 divide-y divide-line border-y border-line text-[12px]">
              <div className="flex justify-between py-2">
                <span className="text-muted">주문서 번호</span>
                <span className="font-mono font-medium">{quoteNumber}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">결제 금액</span>
                <span className="font-semibold">39,000원</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-muted">영수증</span>
                <span className="font-medium">{receipt}</span>
              </div>
            </div>
            {toast && <p className="mt-3 border border-ok-line bg-ok-soft px-3 py-2 text-[11.5px] text-ok">{toast}</p>}
          </div>
          <div className="rounded-md border border-line bg-panel-2 px-3 py-2 text-[11px] leading-relaxed text-muted">
            실제 응답은 409 재고 부족이었는데 화면은 “결제 완료”로 표시되고 영수증 계산에서 예외가 발생한 상황입니다. 녹화 중지 후 리플레이에서 확인하세요.
          </div>
        </div>
      )}
    </div>
  );
}
