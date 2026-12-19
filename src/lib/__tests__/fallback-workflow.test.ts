import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prerecordedSessions } from '../../data/sessions.ts';
import { detectFindings } from '../detector.ts';
import { buildFallbackDiagnosis, pickPrimaryFinding } from '../fallback-diagnosis.ts';
import { buildFallbackWorkflow, customerFriendlyText, groundRelatedEventIds, resolveEndpointInfo } from '../fallback-workflow.ts';
import { importSessionFromJson } from '../log-import.ts';
import { SCENARIO_PLAYBOOKS } from '../scenario-playbooks.ts';
import { createUnifiedDiff } from '../unified-diff.ts';
import { diagnosisCoreSchema, diagnosisWorkflowSchema } from '../types.ts';
import type { Session } from '../types.ts';

const [checkout, multitab, cart, subscription, oauth] = prerecordedSessions as [
  Session,
  Session,
  Session,
  Session,
  Session,
];

const sampleLogText = readFileSync(resolve(__dirname, '../../../public/samples/generic-service-log.json'), 'utf8');

function stripHosts(session: Session): Session {
  return {
    ...session,
    id: 'imported-log-test',
    title: '외부 로그 — external-service.json',
    appName: '외부 서비스 로그',
    scenario: '업로드한 외부 로그 파일을 타임라인으로 변환했습니다.',
    tags: ['imported', 'external-log'],
    env: { url: '/', source: 'imported' },
    events: session.events.map((event) =>
      event.type === 'network' ? { ...event, url: new URL(event.url).pathname } : event,
    ),
  };
}

describe('결정론적 실무 산출물 — 시나리오 5종', () => {
  it('5개 세션 모두 fixPatch·regressionTest·issueDraft·csReply 를 스키마에 맞게 생성한다', () => {
    for (const session of prerecordedSessions) {
      const findings = detectFindings(session);
      const diagnosis = buildFallbackDiagnosis(session, findings);
      expect(diagnosisCoreSchema.safeParse(diagnosis).success, session.id).toBe(true);
      const workflow = diagnosisWorkflowSchema.safeParse({
        fixPatch: diagnosis.fixPatch,
        regressionTest: diagnosis.regressionTest,
        issueDraft: diagnosis.issueDraft,
        csReply: diagnosis.csReply,
      });
      expect(workflow.success, session.id).toBe(true);

      const ids = new Set(session.events.map((event) => event.id));
      for (const eventId of diagnosis.fixPatch.relatedEventIds) expect(ids.has(eventId)).toBe(true);
      for (const eventId of diagnosis.regressionTest.relatedEventIds) expect(ids.has(eventId)).toBe(true);
      expect(diagnosis.fixPatch.relatedEventIds.length).toBeGreaterThan(0);

      // diff 는 before/after 에서 계산된 Unified Diff 와 같고 헤더·변경 줄을 갖는다
      const expectedDiff = createUnifiedDiff(diagnosis.fixPatch.filePath, diagnosis.fixPatch.before, diagnosis.fixPatch.after);
      expect(diagnosis.fixPatch.diff).toBe(expectedDiff);
      expect(diagnosis.fixPatch.diff).toContain('--- a/');
      expect(diagnosis.fixPatch.diff).toContain('+++ b/');
      expect(diagnosis.fixPatch.diff).toContain('@@');

      // 회귀 테스트는 실행 가능한 Vitest 스니펫
      expect(diagnosis.regressionTest.framework).toBe('vitest');
      expect(diagnosis.regressionTest.code).toContain("from 'vitest'");
      expect(diagnosis.regressionTest.code).toContain('expect(');
      expect(diagnosis.regressionTest.filePath).toContain('__tests__');

      // 이슈 초안
      expect(diagnosis.issueDraft.title.length).toBeGreaterThan(10);
      expect(diagnosis.issueDraft.title.startsWith('[')).toBe(true);
      expect(diagnosis.issueDraft.body).toContain('## 요약');
      expect(diagnosis.issueDraft.body).toContain('## 재현 절차');
      expect(diagnosis.issueDraft.body).toContain(session.scenario);
      expect(diagnosis.issueDraft.body).toContain('## 규칙 엔진 탐지 신호');
      expect(diagnosis.issueDraft.labels).toContain('bug');

      // CS 회신 문안: 고객에게 바로 보낼 수 있는 문장, 내부 ID·경로 없음
      expect(diagnosis.csReply.subject).toContain(session.appName);
      expect(diagnosis.csReply.body).toContain('안녕하세요, 고객님.');
      expect(diagnosis.csReply.body).toContain('감사합니다.');
      expect(diagnosis.csReply.body).not.toContain('ev-');
      expect(diagnosis.csReply.body).not.toContain('src/');
      expect(diagnosis.csReply.body).not.toContain('/api/');
      expect(diagnosis.csReply.body).not.toMatch(/\b(?:GET|POST|PUT|PATCH|DELETE)\b/);
      expect(diagnosis.csReply.body).not.toMatch(/\(\d{3}\)/);
    }
  });

  it('Checkout Payment Gateway: 실제 샌드박스 핸들러를 기준으로 토큰 갱신·재조회 반영·in-flight 잠금 패치를 제안한다', () => {
    const findings = detectFindings(checkout);
    const diagnosis = buildFallbackDiagnosis(checkout, findings);
    const playbook = SCENARIO_PLAYBOOKS['checkout-payment'];
    expect(diagnosis.fixPatch.filePath).toBe('src/sandbox/SandboxRuntime.tsx');
    expect(diagnosis.fixPatch.before).toBe(playbook.before);
    expect(diagnosis.fixPatch.after).toBe(playbook.after);
    expect(diagnosis.fixPatch.after).toContain('confirmOrderAfterReturn');
    expect(diagnosis.fixPatch.after).toContain('createCheckoutRetryGuard');
    expect(diagnosis.fixPatch.after).toContain('idempotency-key');
    expect(diagnosis.fixPatch.after).toContain("status === 'PAID'");
    expect(diagnosis.fixPatch.reason).toContain('세션 근거:');
    expect(diagnosis.fixPatch.reason).toMatch(/F-\d+/);
    expect(diagnosis.regressionTest.title).toContain('Checkout');
    expect(diagnosis.regressionTest.code).toContain('confirmOrderAfterReturn');
    expect(diagnosis.regressionTest.code).toContain('createCheckoutRetryGuard');
    expect(diagnosis.issueDraft.title.startsWith('[결제·PG]')).toBe(true);
    expect(diagnosis.issueDraft.title).toContain('만료');
  });

  it('멀티탭 어드민: 실패 경로 완료 표시 제거·user.role 방어 패치를 제안한다', () => {
    const diagnosis = buildFallbackDiagnosis(multitab, detectFindings(multitab));
    expect(diagnosis.fixPatch.filePath).toBe('src/sandbox/SandboxRuntime.tsx');
    expect(diagnosis.fixPatch.after).toContain('approveOrder');
    expect(diagnosis.fixPatch.after).toContain('readUserRole');
    expect(diagnosis.fixPatch.after).toContain("setProcessed('승인 실패')");
    expect(diagnosis.fixPatch.after).not.toContain("// (재현용 버그)");
    expect(diagnosis.regressionTest.code).toContain('readUserRole');
    expect(diagnosis.issueDraft.title.startsWith('[인증·세션]')).toBe(true);
    expect(diagnosis.csReply.body).toContain('다시 로그인');
  });

  it('Cart & Inventory: 409 재고 부족·504 타임아웃을 실패로 분기하는 패치를 제안한다', () => {
    const diagnosis = buildFallbackDiagnosis(cart, detectFindings(cart));
    expect(diagnosis.fixPatch.after).toContain('confirmPaymentRequest');
    expect(diagnosis.fixPatch.after).toContain('result.status === 409');
    expect(diagnosis.fixPatch.after).toContain('result.status === 504');
    expect(diagnosis.fixPatch.after).toContain('paymentInFlightRef');
    expect(diagnosis.fixPatch.diff).toContain("+    setScreen('cart');");
    expect(diagnosis.regressionTest.code).toContain('confirmPaymentRequest');
    expect(diagnosis.issueDraft.title.startsWith('[재고·주문]')).toBe(true);
  });

  it('구독 갱신: Idempotency-Key 공유·4xx 즉시 중단·in-flight 공유 패치를 제안한다', () => {
    const diagnosis = buildFallbackDiagnosis(subscription, detectFindings(subscription));
    expect(diagnosis.fixPatch.filePath).toBe('src/features/billing/renew-subscription.ts');
    expect(diagnosis.fixPatch.after).toContain('idempotency-key');
    expect(diagnosis.fixPatch.after).toContain('renewInFlight');
    expect(diagnosis.fixPatch.after).toContain("res.status < 500 && res.status !== 429");
    expect(diagnosis.regressionTest.code).toContain('new Set(keys).size');
    expect(diagnosis.issueDraft.title.startsWith('[결제·빌링]')).toBe(true);
    expect(diagnosis.csReply.body).toContain('취소·환불');
  });

  it('OAuth 콜백: 504 즉시 중단·PENDING 3회 상한·응답 방어 패치를 제안한다', () => {
    const diagnosis = buildFallbackDiagnosis(oauth, detectFindings(oauth));
    expect(diagnosis.fixPatch.filePath).toBe('src/features/auth/oauth.ts');
    expect(diagnosis.fixPatch.after).toContain('res.status === 504');
    expect(diagnosis.fixPatch.after).toContain('MAX_POLL_ATTEMPTS = 3');
    expect(diagnosis.fixPatch.after).toContain('payload.result?.requestId');
    expect(diagnosis.regressionTest.code).toContain('toHaveBeenCalledTimes(3)');
    expect(diagnosis.issueDraft.title.startsWith('[로그인·인증]')).toBe(true);
  });
});

describe('결정론적 실무 산출물 — 규칙 기반 범용 템플릿', () => {
  it('시나리오가 없는 세션은 근본 원인 규칙 템플릿에 실제 엔드포인트·상태코드를 채운다', () => {
    const genericCart = stripHosts(cart);
    const findings = detectFindings(genericCart);
    const diagnosis = buildFallbackDiagnosis(genericCart, findings);
    expect(diagnosis.fixPatch.filePath).toBe('src/lib/request-result.ts');
    expect(diagnosis.fixPatch.after).toContain('/api/payments/confirm');
    expect(diagnosis.fixPatch.after).toContain('409');
    expect(diagnosis.regressionTest.code).toContain('/api/payments/confirm');
    expect(diagnosis.regressionTest.code).toContain('jsonResponse(409');
    expect(diagnosis.issueDraft.title.startsWith('[')).toBe(false);
    expect(diagnosis.issueDraft.body).toContain('/api/payments/confirm');
  });

  it('외부 로그 예시(JSON)를 임포트해도 모든 산출물이 스키마를 통과한다', () => {
    const imported = importSessionFromJson(sampleLogText, 'generic-service-log.json');
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    const findings = detectFindings(imported.session);
    const diagnosis = buildFallbackDiagnosis(imported.session, findings);
    expect(diagnosisCoreSchema.safeParse(diagnosis).success).toBe(true);
    expect(diagnosis.fixPatch.filePath.startsWith('src/lib/')).toBe(true);
    expect(diagnosis.fixPatch.diff).toContain('@@');
    expect(diagnosis.regressionTest.code).toContain('vitest');
    expect(diagnosis.issueDraft.body).toContain('## 환경');
    expect(diagnosis.csReply.body).toContain('고객님');
  });

  it('신호가 없는 세션은 억지 수정 대신 계측 보강 패치와 안내 문안을 만든다', () => {
    const quiet: Session = {
      ...checkout,
      id: 'quiet',
      events: checkout.events.filter((event) => event.type === 'route' || event.type === 'click').slice(0, 2),
    };
    const findings = detectFindings(quiet);
    expect(findings).toEqual([]);
    const diagnosis = buildFallbackDiagnosis(quiet, findings);
    expect(diagnosisCoreSchema.safeParse(diagnosis).success).toBe(true);
    expect(diagnosis.fixPatch.filePath).toBe('src/lib/instrumented-action.ts');
    expect(diagnosis.issueDraft.title).toContain('뚜렷한 장애 신호가 발견되지 않았습니다');
    expect(diagnosis.csReply.body).toContain('뚜렷한 오류가 확인되지 않았습니다');
    expect(diagnosis.fixPatch.relatedEventIds).toEqual([]);
  });
});

describe('산출물 보조 함수', () => {
  it('groundRelatedEventIds 는 세션에 없는 eventId 를 제거하고 중복을 합친다', () => {
    const filtered = groundRelatedEventIds(checkout, ['ev-14', 'ev-999', 'ev-14', 'ev-18', 'nope']);
    expect(filtered).toEqual(['ev-14', 'ev-18']);
  });

  it('resolveEndpointInfo 는 근본 원인과 연결된 네트워크의 method·path·status 를 찾는다', () => {
    const findings = detectFindings(checkout);
    const info = resolveEndpointInfo(checkout, findings, pickPrimaryFinding(checkout, findings));
    expect(info.method).toBe('POST');
    expect(info.path).toBe('/api/orders/ORD-20261218-7781/confirm');
    expect(info.status).toBe(401);
  });

  it('customerFriendlyText 는 API 경로·상태코드·이벤트 ID 를 고객 언어로 바꾼다', () => {
    expect(customerFriendlyText('"결제 완료"를 누른 뒤 POST /api/orders/ORD-1/confirm 처리에서 로그인이 만료(401)되어 멈췄습니다.')).toBe(
      '"결제 완료"를 누른 뒤 요청 처리 중 로그인이 만료되어 멈췄습니다.',
    );
    expect(customerFriendlyText('GET /api/status 요청이 거절(409)됐습니다.')).toBe('요청이 거절됐습니다.');
    expect(customerFriendlyText('ev-14 시점 확인')).toBe('시점 확인');
  });

  it('buildFallbackWorkflow 를 직접 호출해도 같은 결과를 만든다 (결정론적)', () => {
    const findings = detectFindings(checkout);
    const baseDiagnosis = buildFallbackDiagnosis(checkout, findings);
    const { fixPatch, regressionTest, issueDraft, csReply, ...core } = baseDiagnosis;
    void fixPatch;
    void regressionTest;
    void issueDraft;
    void csReply;
    const workflow = buildFallbackWorkflow(checkout, findings, core, pickPrimaryFinding(checkout, findings));
    expect(workflow.fixPatch).toEqual(baseDiagnosis.fixPatch);
    expect(workflow.regressionTest).toEqual(baseDiagnosis.regressionTest);
    expect(workflow.issueDraft).toEqual(baseDiagnosis.issueDraft);
    expect(workflow.csReply).toEqual(baseDiagnosis.csReply);
  });
});
