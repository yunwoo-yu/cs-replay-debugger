import type { SandboxScenarioId } from './transport.ts';

/**
 * 샌드박스용 자동 재현 스크립트.
 * 가짜 로그를 심는 것이 아니라, 사용자가 하듯 실제 DOM 요소를 클릭하고 입력 이벤트를 보낸다.
 * 리코더 SDK는 이 실제 클릭·input·fetch 호출을 그대로 수집한다.
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runAutoScript(scenarioId: SandboxScenarioId, root: HTMLElement, isAlive: () => boolean): Promise<void> {
  const query = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const screenName = () => query<HTMLElement>('[data-sandbox-screen]')?.getAttribute('data-sandbox-screen') ?? '';
  const pageText = () => root.textContent ?? '';

  const check = () => {
    if (!isAlive()) throw new Error('cancelled');
  };

  const waitFor = async (predicate: () => boolean, timeoutMs: number, label: string) => {
    const started = performance.now();
    while (performance.now() - started < timeoutMs) {
      check();
      if (predicate()) return;
      await sleep(40);
    }
    throw new Error(`시간 초과: ${label}`);
  };

  const click = (selector: string) => {
    check();
    const el = query<HTMLElement>(selector);
    if (!el) throw new Error(`요소를 찾지 못했습니다: ${selector}`);
    el.click();
  };

  const setNativeValue = (el: HTMLInputElement | HTMLSelectElement, value: string, eventName: 'input' | 'change') => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event(eventName, { bubbles: true }));
  };

  if (scenarioId === 'checkout') {
    check();
    const amount = query<HTMLInputElement>('[data-testid="checkout-amount"]');
    if (!amount) throw new Error('금액 입력란을 찾지 못했습니다');
    setNativeValue(amount, '49000', 'input');
    await sleep(60);
    const destination = query<HTMLSelectElement>('[data-testid="checkout-destination"]');
    if (!destination) throw new Error('배송지 선택을 찾지 못했습니다');
    setNativeValue(destination, '서울 강남구', 'change');
    await sleep(60);
    click('[data-testid="checkout-confirm"]');
    await sleep(120);
    click('[data-testid="checkout-submit"]');
    await waitFor(() => screenName() === 'pg', 3000, '외부 결제창 이동');
    // 외부 PG 체류(토큰 만료 0.5초·가상 결제 완료 0.6초 경과)를 재현
    await sleep(750);
    click('[data-testid="pg-return"]');
    await waitFor(() => screenName() === 'complete', 3000, '결제 결과 확인 화면');
    // 상태 조회(2.1초)가 PAID 로 끝난 뒤에도 화면이 2.5초 이상 "완료 확인 중"에 머물도록 기다린다
    await sleep(5200);
    click('[data-testid="checkout-retry"]');
    await sleep(380);
    click('[data-testid="checkout-retry"]');
    await waitFor(() => screenName() === 'done', 6000, '결제 완료 화면');
    await sleep(1300);
    return;
  }

  if (scenarioId === 'multitab') {
    click('[data-testid="multitab-open-settlement"]');
    await waitFor(() => screenName() === 'settlement' && pageText().includes('1,280,000원'), 3000, '정산 어드민 정산 조회');
    await sleep(150);
    click('[data-testid="multitab-back-orders"]');
    await waitFor(() => screenName() === 'orders', 2000, '주문 어드민 탭');
    await sleep(180);
    click('[data-testid="multitab-approve"]');
    await waitFor(() => pageText().includes('승인 완료'), 2500, '승인 완료 표시');
    await sleep(900);
    return;
  }

  // cart
  click('[data-testid="cart-pay"]');
  await waitFor(() => pageText().includes('결제 승인 요청 중'), 2500, '결제 승인 요청 단계');
  await sleep(250);
  click('[data-testid="cart-retry"]');
  await waitFor(() => pageText().includes('결제 완료'), 5000, '결제 완료 화면');
  await sleep(1400);
}
