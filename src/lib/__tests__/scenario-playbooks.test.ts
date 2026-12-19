import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prerecordedSessions } from '../../data/sessions.ts';
import {
  SCENARIO_PLAYBOOKS,
  detectScenarioKey,
  formatCodeContextForPrompt,
  getPlaybook,
  resolveCodeContext,
} from '../scenario-playbooks.ts';
import { CART_BEFORE, CHECKOUT_BEFORE, MULTITAB_BEFORE } from '../playbook-snippets.ts';
import type { Session } from '../types.ts';

const sandboxSource = readFileSync(resolve(__dirname, '../../sandbox/SandboxRuntime.tsx'), 'utf8');

const [checkout, multitab, cart, subscription, oauth] = prerecordedSessions as [Session, Session, Session, Session, Session];

describe('시나리오 플레이북 — 실제 코드 컨텍스트', () => {
  it('사전 세션 5종을 각 시나리오로 판별한다', () => {
    expect([checkout, multitab, cart, subscription, oauth].map(detectScenarioKey)).toEqual([
      'checkout-payment',
      'multitab-admin',
      'cart-inventory',
      'subscription-billing',
      'oauth-callback',
    ]);
  });

  it('라이브 샌드박스에서 녹화된 세션(제목·태그만 다름)도 호스트로 같은 시나리오를 판별한다', () => {
    const liveLike: Session = {
      ...checkout,
      id: 'live-abc',
      title: '외부 PG 복귀 후 401 토큰 만료 → 완료 미반영 → 중복 결제 — 라이브 녹화',
      appName: 'Checkout Payment Gateway (라이브 샌드박스)',
      tags: ['live-recording', 'checkout'],
    };
    expect(detectScenarioKey(liveLike)).toBe('checkout-payment');
    const liveCart: Session = { ...cart, id: 'live-xyz', appName: 'Cart & Inventory (라이브 샌드박스)', tags: ['live-recording', 'cart'] };
    expect(detectScenarioKey(liveCart)).toBe('cart-inventory');
  });

  it('M-7: 일반 텍스트(장바구니·Checkout 등)만으로는 샌드박스 시나리오를 판별하지 않고 외부 세션은 generic 으로 둔다', () => {
    const external: Session = {
      ...checkout,
      id: 'external-shop',
      appName: '우리동네 장바구니',
      title: 'Checkout Payment Gateway 결제 문의',
      scenario: '장바구니에서 결제했는데 완료가 안 떠요. 구독 갱신 OAuth 멀티탭',
      tags: ['imported'],
      env: { url: 'https://shop.example.com/', source: 'imported' },
      events: checkout.events.map((event) =>
        event.type === 'network' ? { ...event, url: `/api${new URL(event.url).pathname}` } : event,
      ),
    };
    expect(detectScenarioKey(external)).toBe('generic');
    expect(resolveCodeContext(external)).toEqual([]);

    // 명시 태그(sandbox:...)만으로는 판별한다
    const tagged: Session = { ...external, env: { url: 'https://shop.example.com/' }, tags: ['live-recording', 'sandbox:checkout-payment'] };
    expect(detectScenarioKey(tagged)).toBe('checkout-payment');
    const taggedShort: Session = { ...external, env: { url: 'https://shop.example.com/' }, tags: ['sandbox:cart'] };
    expect(detectScenarioKey(taggedShort)).toBe('cart-inventory');
  });

  it('외부 로그 임포트(상대 경로 URL·앱 이름 없음)는 generic 으로 두어 엉뚱한 코드 컨텍스트를 붙이지 않는다', () => {
    const imported: Session = {
      ...checkout,
      id: 'imported-log',
      title: '외부 로그 — checkout.log.json',
      appName: '외부 서비스 로그',
      scenario: '업로드한 외부 로그 파일을 타임라인으로 변환했습니다.',
      tags: ['imported', 'external-log'],
      env: { url: '/', source: 'imported' },
      events: checkout.events.map((event) =>
        event.type === 'network' ? { ...event, url: new URL(event.url).pathname } : event,
      ),
    };
    expect(detectScenarioKey(imported)).toBe('generic');
    expect(resolveCodeContext(imported)).toEqual([]);
    expect(getPlaybook('generic')).toBeNull();
  });

  it('①②③ 샌드박스 BEFORE 코드는 SandboxRuntime.tsx 원본에 그대로 존재한다', () => {
    expect(SCENARIO_PLAYBOOKS['checkout-payment'].before).toBe(CHECKOUT_BEFORE);
    expect(SCENARIO_PLAYBOOKS['multitab-admin'].before).toBe(MULTITAB_BEFORE);
    expect(SCENARIO_PLAYBOOKS['cart-inventory'].before).toBe(CART_BEFORE);
    expect(sandboxSource).toContain(CHECKOUT_BEFORE);
    expect(sandboxSource).toContain(MULTITAB_BEFORE);
    expect(sandboxSource).toContain(CART_BEFORE);
    expect(SCENARIO_PLAYBOOKS['checkout-payment'].filePath).toBe('src/sandbox/SandboxRuntime.tsx');
  });

  it('모든 플레이북이 before/after/test 코드와 파일 경로를 갖추고 서로 다르다', () => {
    for (const playbook of Object.values(SCENARIO_PLAYBOOKS)) {
      expect(playbook.filePath.length).toBeGreaterThan(3);
      expect(playbook.before.length).toBeGreaterThan(100);
      expect(playbook.after.length).toBeGreaterThan(100);
      expect(playbook.before).not.toBe(playbook.after);
      expect(playbook.after).toContain('수정');
      expect(playbook.testCode).toContain('describe(');
      expect(playbook.testCode).toContain('expect(');
      expect(playbook.testCode).toContain("from 'vitest'");
      expect(playbook.testFilePath).toContain('__tests__');
      expect(playbook.context.filePath).toBe(playbook.filePath);
      expect(playbook.context.code).toBe(playbook.before);
    }
  });

  it('코드 컨텍스트를 Gemini 프롬프트 블록으로 포맷한다', () => {
    const snippets = resolveCodeContext(checkout);
    expect(snippets).toHaveLength(1);
    expect(snippets[0]?.filePath).toBe('src/sandbox/SandboxRuntime.tsx');
    const block = formatCodeContextForPrompt(snippets);
    expect(block).toContain('src/sandbox/SandboxRuntime.tsx');
    expect(block).toContain('handleReturn');
    expect(block).toContain('```tsx');
    expect(formatCodeContextForPrompt([])).toBe('');
  });
});
