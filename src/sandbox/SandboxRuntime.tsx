import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { RecorderHandle } from '../sdk/recorder.ts';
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
    // snapshot 객체는 매 렌더 새로 만들지므로 직렬화 문자열로 변경을 감지한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder, serialized]);
  useEffect(() => {
    if (!recorder || path === '') return;
    recorder.navigate(path);
  }, [recorder, path]);
}

export function SandboxRuntime({ scenarioId, recorder }: { scenarioId: SandboxScenarioId; recorder: RecorderHandle | null }) {
  if (scenarioId === 'donation') return <DonationSandbox recorder={recorder} />;
  if (scenarioId === 'multitab') return <MultitabSandbox recorder={recorder} />;
  return <CartSandbox recorder={recorder} />;
}

// ---------------------------------------------------------------------------
// ① 고향사랑기부
// ---------------------------------------------------------------------------
const DONATION_BASE = 'https://hometown-love.example';
const REGION_OPTIONS = ['경남 하동군', '전남 순천시', '제주 제주시'];

function DonationSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [screen, setScreen] = useState<'form' | 'pg' | 'complete' | 'done'>('form');
  const [amountInput, setAmountInput] = useState('');
  const [region, setRegion] = useState('');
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
        screen: '기부 정보 입력',
        path: '/donate',
        fields: {
          '기부 금액': amountInput !== '' && numeric > 0 ? `${formatWon(numeric)}원` : '0원',
          '기부 지역': region || '선택 안 함',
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
        screen: '납부 결과 확인',
        path: `/donate/complete?orderId=${orderId ?? ''}`,
        fields: { '주문번호': orderId ?? '—', '진행 상태': statusText, '납부 내역': memo },
        flags: toast ? [`toast: ${toast}`] : [],
      };
    }
    return {
      screen: '납부 완료',
      path: `/donate/complete?orderId=${orderId ?? ''}`,
      fields: {
        '진행 상태': statusText,
        '접수 주문': `${orderIds.length}건 · ${orderIds.join(', ')}`,
        '누적 납부액': `${formatWon(totalAmount)}원`,
      },
      flags: toast ? [`toast: ${toast}`] : [],
    };
  }, [screen, amountInput, region, orderId, orderIds, amount, totalAmount, statusText, memo, toast]);

  useLiveRecording(recorder, snapshot);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const numeric = Number(amountInput);
    if (!numeric || numeric <= 0 || region === '' || !agree) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${DONATION_BASE}/api/donations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: numeric, region }),
      });
      const data = (await res.json()) as { orderId?: string; amount?: number };
      if (!res.ok || !data.orderId) throw new Error(`donation ${res.status}`);
      setAmount(numeric);
      setOrderId(data.orderId);
      setOrderIds([data.orderId]);
      setTotalAmount(numeric);
      setStatusText('결제 대기');
      setToast(null);
      setScreen('pg');
    } catch (error) {
      console.error('[donate] 납부 요청 실패', error);
      setToast('납부 요청에 실패했습니다. 다시 시도해 주세요.');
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
      const confirm = await fetch(`${DONATION_BASE}/api/donations/${id}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: id }),
      });
      if (!confirm.ok) throw new Error(`confirm ${confirm.status}`);
      setStatusText('납부 완료');
      setMemo('반영됨');
    } catch {
      console.error('[donate] 확인 요청 실패', { status: 401, code: 'TOKEN_EXPIRED' });
      setToast('인증이 만료되었습니다. 자동으로 다시 인증합니다...');
      await fetch(`${DONATION_BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'rt_live_9f3a2c' }),
      });
      const retry = await fetch(`${DONATION_BASE}/api/donations/${id}/status`);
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
    const res = await fetch(`${DONATION_BASE}/api/donations`, {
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
  };

  return (
    <div data-sandbox-screen={screen} className="scroll-thin h-full overflow-y-auto bg-[#f5f7fb] p-3.5 text-slate-900">
      {screen === 'form' && (
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-[420px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-[11px] font-semibold text-rose-500">고향사랑기부제 · 고향사랑e음</p>
            <h3 className="mt-1 text-[17px] font-bold text-slate-900">고향에 기부하기</h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">기부 금액을 입력하고 지역을 선택하면 외부 결제창(가상 PG)으로 이동합니다.</p>
          </div>
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <label className="block text-[12px] font-semibold text-slate-700" htmlFor="donation-amount">
              기부 금액
              <div className="mt-1 flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-sky-500">
                <input
                  id="donation-amount"
                  data-testid="donation-amount"
                  name="amount"
                  data-label="기부 금액"
                  inputMode="numeric"
                  value={amountInput}
                  onChange={(event) => setAmountInput(event.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 100000"
                  className="w-full px-3 py-2 text-right text-[15px] font-semibold text-slate-900 outline-none"
                />
                <span className="px-3 text-[12px] text-slate-500">원</span>
              </div>
            </label>
            <label className="mt-3 block text-[12px] font-semibold text-slate-700" htmlFor="donation-region">
              기부 지역
              <select
                id="donation-region"
                data-testid="donation-region"
                name="region"
                data-label="기부 지역"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] outline-none focus:border-sky-500"
              >
                <option value="">지역을 선택하세요</option>
                {REGION_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-3 flex items-center gap-2 text-[12px] text-slate-600">
              <input
                type="checkbox"
                data-testid="donation-agree"
                aria-label="약관 동의"
                data-label="약관 동의"
                name="agree"
                checked={agree}
                onChange={(event) => setAgree(event.target.checked)}
                className="h-4 w-4 accent-sky-500"
              />
              기부금 모집·사용 내역 공개에 동의합니다 (필수)
            </label>
          </div>
          {toast && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11.5px] text-rose-600 ring-1 ring-rose-200">{toast}</p>}
          <button
            type="submit"
            data-testid="donation-submit"
            data-track="납부하기"
            disabled={submitting || amountInput === '' || region === '' || !agree}
            className="rounded-xl bg-sky-500 py-3 text-[14px] font-bold text-white shadow-sm transition hover:bg-sky-600 disabled:bg-slate-300 disabled:text-slate-500"
          >
            {submitting ? '요청 중…' : '납부하기'}
          </button>
        </form>
      )}

      {screen === 'pg' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-3">
          <div className="rounded-xl bg-gradient-to-br from-amber-400 to-orange-400 p-4 text-white shadow-sm">
            <p className="text-[11px] font-semibold opacity-90">가상 PG · 외부 결제 페이지 (시뮬레이션)</p>
            <h3 className="mt-1 text-[18px] font-bold">카드 결제를 진행해 주세요</h3>
          </div>
          <div className="rounded-xl bg-white p-4 text-[12.5px] shadow-sm ring-1 ring-slate-200">
            <div className="flex justify-between py-1">
              <span className="text-slate-500">주문번호</span>
              <span className="font-mono font-semibold">{orderId}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-500">결제 금액</span>
              <span className="font-semibold">{formatWon(amount)}원</span>
            </div>
            <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800 ring-1 ring-amber-200">
              이 페이지에서 결제를 마치는 동안(0.5초 이상) 로그인 토큰이 만료됩니다. 실제 서비스에서 외부 결제창에 머무는 시간과 같은 상황입니다.
            </div>
          </div>
          <button
            type="button"
            data-testid="pg-return"
            data-track="결제 완료하고 돌아오기"
            onClick={handleReturn}
            className="rounded-xl bg-slate-900 py-3 text-[14px] font-bold text-white transition hover:bg-slate-800"
          >
            결제 완료하고 돌아오기
          </button>
        </div>
      )}

      {screen === 'complete' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-[11px] font-semibold text-sky-600">고향사랑기부 · 납부 결과 확인</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
              <h3 className="text-[16px] font-bold text-slate-900">{statusText}</h3>
            </div>
            <div className="mt-3 space-y-1 text-[12.5px]">
              <div className="flex justify-between">
                <span className="text-slate-500">주문번호</span>
                <span className="font-mono font-semibold">{orderId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">납부 내역</span>
                <span className="font-semibold text-rose-600">{memo}</span>
              </div>
            </div>
            {toast && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800 ring-1 ring-amber-200">{toast}</p>}
          </div>
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
            화면이 “완료 확인 중”에서 넘어가지 않아 고객이 다시 시도하는 상황입니다. 아래 버튼을 0.4초 안에 두 번 누르면 중복 요청이 발생합니다.
          </div>
          <button
            type="button"
            data-testid="donation-retry"
            data-track="납부 다시 시도"
            onClick={handleRetry}
            className="rounded-xl bg-sky-500 py-3 text-[14px] font-bold text-white shadow-sm transition hover:bg-sky-600"
          >
            납부 다시 시도
          </button>
        </div>
      )}

      {screen === 'done' && (
        <div className="mx-auto flex max-w-[420px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-[18px] text-emerald-600">✓</div>
            <h3 className="mt-2 text-[16px] font-bold text-slate-900">납부 완료</h3>
            <p className="mt-1 text-[11.5px] text-slate-500">접수 주문과 누적 납부액을 확인해 주세요.</p>
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-left text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">접수 주문</span>
                <span className="text-right font-mono font-semibold">{orderIds.join(', ')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">누적 납부액</span>
                <span className="font-bold text-slate-900">{formatWon(totalAmount)}원</span>
              </div>
            </div>
            {toast && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-700 ring-1 ring-emerald-200">{toast}</p>}
          </div>
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
            녹화 중지 후 리플레이에서 401 인증 실패 · 응답 지연 · 상태 불일치 · 중복 요청 · 서버 오류 · Unhandled Rejection이 실제로 탐지되는지 확인하세요.
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ② 웰로 · 웰로비즈 멀티탭 어드민
// ---------------------------------------------------------------------------
const ADMIN_BASE = 'https://admin.wello.example';

function MultitabSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [tab, setTab] = useState<'wellobiz' | 'wello'>('wellobiz');
  const [processed, setProcessed] = useState('—');
  const [bizAccount, setBizAccount] = useState('김비즈 (웰로비즈 운영 · 탭 A)');
  const [welloLoaded, setWelloLoaded] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const snapshot = useMemo<UiSnapshot>((): UiSnapshot => {
    if (tab === 'wello') {
      return {
        screen: '웰로 어드민 · 정산 관리',
        path: '/wello/settlements/2026-12',
        fields: {
          '로그인 계정': '박정산 (웰로 어드민 · 정산담당 · 탭 B)',
          '정산 기간': '2026년 12월',
          '정산 합계': welloLoaded ? '1,280,000원' : '조회 중...',
          '처리 상태': welloLoaded ? '정산 목록 조회됨' : '로그인됨',
        },
        flags: ['tab: 탭 B (웰로 어드민)'],
      };
    }
    return {
      screen: '웰로비즈 어드민 · 캠페인 상세',
      path: '/wellobiz/campaigns/1042',
      fields: {
        '로그인 계정': bizAccount,
        '캠페인': '가을 정기후원 #1042',
        '캠페인 상태': '승인 대기',
        '처리 상태': processed,
      },
      flags: toast ? [`toast: ${toast}`] : ['tab: 탭 A (웰로비즈)'],
    };
  }, [tab, processed, bizAccount, welloLoaded, toast]);

  useLiveRecording(recorder, snapshot);

  const openWello = async () => {
    setTab('wello');
    setWelloLoaded(false);
    try {
      const login = await fetch(`${ADMIN_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'park@wello.example', password: 'wello-pw-1234' }),
      });
      if (!login.ok) return;
      await login.json();
      const list = await fetch(`${ADMIN_BASE}/api/settlements?month=2026-12`);
      if (list.ok) {
        await list.json();
        setWelloLoaded(true);
      }
    } catch (error) {
      console.error('[wello] 정산 목록 조회 실패', error);
    }
  };

  const backToBiz = () => {
    setTab('wellobiz');
  };

  const approve = async () => {
    if (approving) return;
    setApproving(true);
    try {
      const res = await fetch(`${ADMIN_BASE}/api/campaigns/1042/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ campaignId: '1042', action: 'APPROVE' }),
      });
      if (!res.ok) throw new Error(`approve ${res.status}`);
      setProcessed('승인 완료');
    } catch {
      console.error('[approve] 실패: 401 SESSION_INVALID');
      // (재현용 버그) 실패 경로에서도 finally 처럼 완료 상태를 화면에 기록한다.
      setProcessed('승인 완료');
      setBizAccount('김비즈 (세션 만료)');
      setToast('세션이 만료되었습니다. 다시 로그인해 주세요.');
      // 세션 확인을 두 번 연달아 호출하고, 401 응답의 user.role 을 방어 없이 읽는다
      await fetch(`${ADMIN_BASE}/api/me`);
      const me = await fetch(`${ADMIN_BASE}/api/me`);
      const data = (await me.json()) as { user?: { role?: string } };
      const role = (data.user as { role: string }).role; // TypeError → unhandled rejection
      setProcessed(role === 'wellobiz_admin' ? '승인 완료' : '승인 실패');
    } finally {
      setApproving(false);
    }
  };

  return (
    <div data-sandbox-screen={tab} className="scroll-thin h-full overflow-y-auto bg-slate-100 p-3.5 text-slate-900">
      {tab === 'wellobiz' && (
        <div className="mx-auto flex max-w-[520px] flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-[11px] shadow-sm ring-1 ring-slate-200">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <span className="font-semibold">탭 A · 웰로비즈 어드민</span>
            <span className="ml-auto font-mono text-slate-400">admin.wello.example/wellobiz/campaigns/1042</span>
          </div>
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-center gap-2">
              <p className="text-[11px] font-semibold text-indigo-600">웰로비즈 어드민</p>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">가을 정기후원 #1042</span>
            </div>
            <h3 className="mt-1 text-[17px] font-bold text-slate-900">캠페인 상세 · 승인</h3>
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">로그인 계정</span>
                <span className="font-semibold">{bizAccount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">캠페인 상태</span>
                <span className="font-semibold">승인 대기</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">처리 상태</span>
                <span className={`font-semibold ${processed === '승인 완료' ? 'text-emerald-600' : 'text-slate-500'}`}>{processed}</span>
              </div>
            </div>
            <button
              type="button"
              data-testid="multitab-approve"
              data-track="승인하기"
              onClick={approve}
              className="mt-3 w-full rounded-lg bg-indigo-500 py-2.5 text-[13px] font-bold text-white transition hover:bg-indigo-600"
            >
              승인하기
            </button>
          </div>
          {toast && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11.5px] text-rose-600 ring-1 ring-rose-200">{toast}</p>}
          <button
            type="button"
            data-testid="multitab-open-wello"
            data-track="새 탭 · 웰로 어드민 열기"
            onClick={openWello}
            className="rounded-xl border border-dashed border-slate-400 bg-white/60 py-2.5 text-[12px] font-semibold text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600"
          >
            새 탭에서 웰로 어드민 열기 (정산 관리 · 다른 계정 로그인)
          </button>
        </div>
      )}

      {tab === 'wello' && (
        <div className="mx-auto flex max-w-[520px] flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-[11px] shadow-sm ring-1 ring-slate-200">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="font-semibold">탭 B · 웰로 어드민</span>
            <span className="ml-auto font-mono text-slate-400">admin.wello.example/wello/settlements/2026-12</span>
          </div>
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-[11px] font-semibold text-emerald-600">웰로 어드민 · 정산 관리</p>
            <h3 className="mt-1 text-[17px] font-bold text-slate-900">2026년 12월 정산</h3>
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">로그인 계정</span>
                <span className="font-semibold">박정산 (웰로 어드민 · 정산담당)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">정산 합계</span>
                <span className="font-semibold">{welloLoaded ? '1,280,000원' : '조회 중...'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">처리 상태</span>
                <span className="font-semibold">{welloLoaded ? '정산 목록 조회됨' : '로그인됨'}</span>
              </div>
            </div>
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800 ring-1 ring-amber-200">
              같은 도메인의 쿠키를 이 계정(operator)으로 덮어썼습니다. 이제 탭 A로 돌아가 승인하면 기존 세션이 거절됩니다.
            </p>
          </div>
          <button
            type="button"
            data-testid="multitab-back-biz"
            data-track="웰로비즈 탭으로 돌아가기"
            onClick={backToBiz}
            className="rounded-xl bg-slate-900 py-3 text-[13px] font-bold text-white transition hover:bg-slate-800"
          >
            웰로비즈 탭으로 돌아가기
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ③ 미리주문 마켓 — 사전 주문서 만료 · 재고 부족
// ---------------------------------------------------------------------------
const CART_BASE = 'https://miri-order.example';

function CartSandbox({ recorder }: { recorder: RecorderHandle | null }) {
  const [screen, setScreen] = useState<'cart' | 'paying' | 'done'>('cart');
  const [statusText, setStatusText] = useState('결제 대기');
  const [quoteNumber, setQuoteNumber] = useState('Q-LIVE-041');
  const [quoteValid, setQuoteValid] = useState('0분 남음 (만료)');
  const [banner, setBanner] = useState<string | null>('사전 주문서가 곧 만료됩니다');
  const [toast, setToast] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('영수증을 확인하세요');

  const snapshot = useMemo<UiSnapshot>((): UiSnapshot => {
    if (screen === 'done') {
      return {
        screen: '결제 완료',
        path: '/checkout/complete',
        fields: {
          '주문서 번호': quoteNumber,
          '결제 금액': '18,400원',
          '진행 상태': statusText,
          '영수증': receipt,
        },
        flags: toast ? [`toast: ${toast}`] : [],
      };
    }
    return {
      screen: '장바구니 · 사전 주문서',
      path: '/cart',
      fields: {
        '주문서 번호': quoteNumber,
        '주문서 유효시간': quoteValid,
        '상품': '새송이버섯 2팩 외 1건',
        '결제 금액': '18,400원',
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
      body: JSON.stringify({ quoteId: 'Q-LIVE-041-R1', amount: 18400, method: 'card' }),
    });
    if (!res.ok) console.error('[checkout] 재시도 실패', res.status);
  };

  return (
    <div data-sandbox-screen={screen} className="scroll-thin h-full overflow-y-auto bg-[#f6f7f9] p-3.5 text-slate-900">
      {screen === 'cart' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-[11px] font-semibold text-orange-500">미리주문 마켓 · 사전 주문서</p>
            <h3 className="mt-1 text-[17px] font-bold text-slate-900">장바구니</h3>
            {banner && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800 ring-1 ring-amber-200">{banner}</p>}
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">주문서 번호</span>
                <span className="font-mono font-semibold">{quoteNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">주문서 유효시간</span>
                <span className="font-semibold text-rose-600">{quoteValid}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">상품</span>
                <span className="font-semibold">새송이버섯 2팩 외 1건</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">결제 금액</span>
                <span className="font-bold">18,400원</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            data-testid="cart-pay"
            data-track="결제하기"
            onClick={pay}
            className="rounded-xl bg-orange-500 py-3 text-[14px] font-bold text-white shadow-sm transition hover:bg-orange-600"
          >
            결제하기
          </button>
        </div>
      )}

      {screen === 'paying' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-[11px] font-semibold text-orange-500">미리주문 마켓 · 결제 진행</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-orange-500 border-t-transparent" />
              <h3 className="text-[15px] font-bold text-slate-900">{statusText}</h3>
            </div>
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">주문서 번호</span>
                <span className="font-mono font-semibold">{quoteNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">주문서 유효시간</span>
                <span className="font-semibold">{quoteValid}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">결제 금액</span>
                <span className="font-bold">18,400원</span>
              </div>
            </div>
            <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
              결제 승인 응답을 기다리는 중입니다(약 2.4초). 이때 버튼이 그대로 눌리는 것이 중복 요청 버그입니다.
            </p>
          </div>
          <button
            type="button"
            data-testid="cart-retry"
            data-track="결제 다시 시도"
            onClick={retryPayment}
            className="rounded-xl border border-orange-400 bg-white py-3 text-[13px] font-bold text-orange-600 transition hover:bg-orange-50"
          >
            결제 다시 시도
          </button>
        </div>
      )}

      {screen === 'done' && (
        <div className="mx-auto flex max-w-[460px] flex-col gap-3">
          <div className="rounded-xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-[18px] text-emerald-600">✓</div>
            <h3 className="mt-2 text-[16px] font-bold text-slate-900">결제 완료</h3>
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-left text-[12px] ring-1 ring-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">주문서 번호</span>
                <span className="font-mono font-semibold">{quoteNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">결제 금액</span>
                <span className="font-bold">18,400원</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">영수증</span>
                <span className="font-semibold">{receipt}</span>
              </div>
            </div>
            {toast && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-700 ring-1 ring-emerald-200">{toast}</p>}
          </div>
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
            실제 응답은 409 재고 부족이었는데 화면은 “결제 완료”로 표시되고 영수증 계산에서 예외가 발생한 상황입니다. 녹화 중지 후 리플레이에서 확인하세요.
          </div>
        </div>
      )}
    </div>
  );
}
