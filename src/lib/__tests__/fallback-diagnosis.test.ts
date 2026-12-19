import { describe, expect, it } from 'vitest';
import { detectFindings } from '../detector.ts';
import {
  buildFallbackDiagnosis,
  buildReproductionSteps,
  compactEndpoint,
  particleFor,
  pickPrimaryFinding,
} from '../fallback-diagnosis.ts';
import {
  DEFAULT_GITHUB_REPO_URL,
  GITHUB_ISSUE_URL_MAX_LENGTH,
  buildCsSummaryText,
  buildDiagnosisExport,
  buildGitHubIssueUrl,
  buildGitHubIssueUrlDetailed,
  buildIssueDraftText,
  buildMarkdownReport,
  buildSessionExport,
  parseGitHubRepo,
  sourceLabel,
} from '../diagnosis-format.ts';
import { diagnosisCoreSchema, diagnosisExportSchema } from '../types.ts';
import { prerecordedSessions } from '../../data/sessions.ts';
import type { Session } from '../types.ts';

const [checkout, multitab, cart, subscription, oauth] = prerecordedSessions as [
  Session,
  Session,
  Session,
  Session,
  Session,
];

describe('결정론적 폴백 진단기', () => {
  it('5개 세션 모두 스키마를 통과하는 구조화 진단을 만든다', () => {
    for (const session of prerecordedSessions) {
      const findings = detectFindings(session);
      const diagnosis = buildFallbackDiagnosis(session, findings);
      const parsed = diagnosisCoreSchema.safeParse(diagnosis);
      expect(parsed.success, `${session.id}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`).toBe(true);
      expect(diagnosis.csSummary).toHaveLength(3);
      expect(diagnosis.developer.reproductionSteps.length).toBeGreaterThan(2);
      expect(diagnosis.developer.suspectedCauses.length).toBeGreaterThan(0);
      expect(diagnosis.recommendedActions.length).toBeGreaterThan(0);
      expect(diagnosis.recommendedActions[0]?.priority).toBe('P0');
      expect(diagnosis.timelineHighlights.length).toBe(findings.length);
      // 모든 하이라이트·원인은 실제 이벤트를 가리킨다
      const ids = new Set(session.events.map((event) => event.id));
      expect(ids.has(diagnosis.rootCause.primaryEventId)).toBe(true);
      for (const highlight of diagnosis.timelineHighlights) expect(ids.has(highlight.eventId)).toBe(true);
      for (const cause of diagnosis.developer.suspectedCauses) {
        for (const id of cause.relatedEventIds) expect(ids.has(id)).toBe(true);
      }
      expect(diagnosis.rootCause.confidence).toBeGreaterThan(0.5);
      expect(diagnosis.rootCause.confidence).toBeLessThanOrEqual(0.92);
    }
  });

  it('Checkout Payment Gateway 세션: 401 토큰 만료를 근본 원인으로 잡고 중복 결제를 안내한다', () => {
    const findings = detectFindings(checkout);
    const diagnosis = buildFallbackDiagnosis(checkout, findings);
    const primary = pickPrimaryFinding(checkout, findings);
    expect(primary?.rule).toBe('auth_failure');
    expect(primary?.title).toContain('401');
    expect(diagnosis.headline).toContain('만료');
    expect(diagnosis.headline).toContain('중복');
    expect(diagnosis.csSummary[0]).toContain('결제 완료"를 누른 뒤');
    expect(diagnosis.csSummary[0]).toContain('401');
    expect(diagnosis.csSummary.join(' ')).toContain('화면이 그 응답을 반영하지 못하고');
    expect(diagnosis.csSummary[2]).toContain('취소·환불');
    expect(diagnosis.developer.suspectedCauses.map((c) => c.title).join(' ')).toContain('토큰');
    expect(diagnosis.developer.reproductionSteps.join('\n')).toContain('결제하기');
    expect(diagnosis.developer.reproductionSteps.join('\n')).toContain('401');
    expect(diagnosis.recommendedActions.some((a) => a.audience === 'cs')).toBe(true);
    expect(diagnosis.recommendedActions.some((a) => a.audience === 'dev' && a.priority === 'P0')).toBe(true);
    expect(diagnosis.severity).toBe('critical');
  });

  it('멀티탭 어드민 세션: 실패 직후 "승인 완료" 표시를 원인으로 연결한다', () => {
    const findings = detectFindings(multitab);
    const diagnosis = buildFallbackDiagnosis(multitab, findings);
    expect(diagnosis.rootCause.title).toContain('401');
    expect(diagnosis.csSummary[1]).toContain('요청이 실패했는데도 화면은 완료 상태로 바뀌었습니다');
    expect(diagnosis.csSummary[0]).toContain('승인하기');
    expect(diagnosis.csSummary[2]).toContain('실제');
  });

  it('장바구니 세션: 409 재고 부족을 원인으로 잡고 504·상태 불일치·Uncaught 를 함께 설명한다', () => {
    const findings = detectFindings(cart);
    const diagnosis = buildFallbackDiagnosis(cart, findings);
    expect(diagnosis.rootCause.title).toContain('409');
    expect(diagnosis.rootCause.title).toContain('재고가 부족합니다');
    expect(diagnosis.csSummary[1]).toContain('요청이 실패했는데도 화면은 완료 상태로');
    const steps = diagnosis.developer.reproductionSteps.join('\n');
    expect(steps).toContain('410');
    expect(steps).toContain('504');
    expect(steps).toContain('totalAmount');
    expect(steps.length).toBeLessThan(2000);
    expect(diagnosis.recommendedActions.filter((a) => a.priority === 'P0').length).toBeGreaterThanOrEqual(2);
  });

  it('구독 갱신 세션: 5xx 재시도 폭주와 성공 후 "결제 실패" 표시를 진단한다', () => {
    const findings = detectFindings(subscription);
    const diagnosis = buildFallbackDiagnosis(subscription, findings);
    expect(diagnosis.rootCause.title).toContain('500');
    expect(diagnosis.csSummary[1]).toContain('서버는 성공으로 응답했는데');
    expect(diagnosis.headline).toContain('서버 오류');
    expect(diagnosis.developer.suspectedCauses.map((c) => c.title).join(' ')).toContain('Idempotency');
    expect(diagnosis.recommendedActions[0]?.action).toContain('Idempotency-Key');
  });

  it('OAuth 콜백 세션: 504 타임아웃과 재요청 3연타를 잡는다', () => {
    const findings = detectFindings(oauth);
    const diagnosis = buildFallbackDiagnosis(oauth, findings);
    expect(diagnosis.rootCause.title).toContain('504');
    expect(diagnosis.headline).toContain('서버 오류(504)');
    expect(diagnosis.headline).toContain('중복 전송');
    expect(diagnosis.csSummary[0]).toContain('인증 확인');
    expect(diagnosis.csSummary[0]).toContain('504');
  });

  it('신호가 없는 세션도 억지로 원인을 만들지 않고 유효한 진단을 반환한다', () => {
    const quiet: Session = {
      ...checkout,
      id: 'quiet',
      events: checkout.events.filter((event) => event.type === 'route' || event.type === 'click').slice(0, 2),
    };
    const findings = detectFindings(quiet);
    expect(findings).toEqual([]);
    const diagnosis = buildFallbackDiagnosis(quiet, findings);
    expect(diagnosisCoreSchema.safeParse(diagnosis).success).toBe(true);
    expect(diagnosis.severity).toBe('low');
    expect(diagnosis.headline).toContain('뚜렷한 장애 신호가 발견되지 않았습니다');
    expect(diagnosis.rootCause.confidence).toBeLessThan(0.5);
    expect(diagnosis.csSummary).toHaveLength(3);
    expect(diagnosis.recommendedActions).toHaveLength(1);
  });

  it('세션 이벤트가 아예 없어도 재현 스텝을 반환한다', () => {
    const empty: Session = { ...checkout, id: 'empty', events: [] };
    expect(buildReproductionSteps(empty, [], new Map())).toEqual(['세션에 기록된 클릭·요청 이벤트가 없어 재현 절차를 구성하지 못했습니다.']);
    expect(buildFallbackDiagnosis(empty, []).csSummary).toHaveLength(3);
  });

  it('같은 세션은 항상 같은 진단을 만든다 (결정론적)', () => {
    expect(buildFallbackDiagnosis(checkout)).toEqual(buildFallbackDiagnosis(checkout));
  });

  it('보조 함수: 엔드포인트 축약과 조사 선택', () => {
    expect(compactEndpoint('https://checkout.example/api/orders/ORD-20261218-7781/confirm')).toBe('/api/orders/:id/confirm');
    expect(compactEndpoint('https://admin.console.example/api/orders/1042/approve')).toBe('/api/orders/:id/approve');
    expect(compactEndpoint('https://signup.example/api/oauth/IDV-55021/verify')).toBe('/api/oauth/:id/verify');
    expect(particleFor('완료')).toBe('를');
    expect(particleFor('승인')).toBe('을');
    expect(particleFor('하기')).toBe('를');
  });
});

describe('리포트 내보내기', () => {
  const findings = detectFindings(checkout);
  const diagnosis = buildFallbackDiagnosis(checkout, findings);
  const meta = { generatedAt: '2026-12-20T01:00:00.000Z', source: 'fallback' as const, model: null };

  it('Markdown 리포트에 모든 섹션이 들어간다', () => {
    const markdown = buildMarkdownReport(checkout, findings, diagnosis, meta);
    for (const heading of [
      '# 장애 진단 리포트',
      '## 세션 정보',
      '## 한 줄 요약',
      '## CS·운영팀용 3줄 요약',
      '## 근본 원인 (추정)',
      '## 개발자용 분석',
      '### 재현 스텝',
      '### 추정 원인',
      '## 수정 패치 제안',
      '### Unified Diff',
      '### Before',
      '### After',
      '## 회귀 테스트 초안',
      '## GitHub Issue 초안',
      '## CS 고객 안내 문안',
      '## 권장 대응 액션',
      '## 규칙 엔진 탐지 신호',
      '## 타임라인 하이라이트',
    ]) {
      expect(markdown).toContain(heading);
    }
    expect(markdown).toContain(checkout.title);
    expect(markdown).toContain('결정론적 폴백 (규칙 엔진)');
    expect(markdown).toContain('| P0 |');
    expect(markdown).toContain('401');
    // 실무 산출물이 Markdown 에 함께 내보내진다
    expect(markdown).toContain(diagnosis.fixPatch.title);
    expect(markdown).toContain(diagnosis.fixPatch.filePath);
    expect(markdown).toContain('--- a/src/sandbox/SandboxRuntime.tsx');
    expect(markdown).toContain('confirmOrderAfterReturn');
    expect(markdown).toContain(diagnosis.regressionTest.title);
    expect(markdown).toContain('describe(');
    expect(markdown).toContain(diagnosis.issueDraft.title);
    expect(markdown).toContain('## 요약');
    expect(markdown).toContain(diagnosis.csReply.subject);
    expect(markdown).toContain('안녕하세요, 고객님.');
  });

  it('JSON 내보내기에 수정 패치·테스트·이슈·CS 산출물이 포함된다', () => {
    const exported = buildDiagnosisExport(checkout, findings, diagnosis, meta);
    expect(exported.diagnosis.fixPatch.filePath).toBe('src/sandbox/SandboxRuntime.tsx');
    expect(exported.diagnosis.fixPatch.diff).toContain('@@');
    expect(exported.diagnosis.regressionTest.code).toContain('expect(');
    expect(exported.diagnosis.issueDraft.body).toContain('## 요약');
    expect(exported.diagnosis.csReply.body).toContain('고객님');
    expect(JSON.parse(JSON.stringify(exported)).diagnosis.fixPatch.title).toBe(diagnosis.fixPatch.title);
  });

  it('GitHub Issue URL 생성·저장소 입력 해석', () => {
    expect(parseGitHubRepo('https://github.com/acme/web-app')).toEqual({ owner: 'acme', repo: 'web-app' });
    expect(parseGitHubRepo('github.com/acme/web-app/')).toEqual({ owner: 'acme', repo: 'web-app' });
    expect(parseGitHubRepo('acme/web-app.git')).toEqual({ owner: 'acme', repo: 'web-app' });
    expect(parseGitHubRepo('https://gitlab.com/acme/web-app')).toBeNull();
    expect(parseGitHubRepo('not-a-repo')).toBeNull();
    expect(parseGitHubRepo('')).toBeNull();

    // 긴 이슈 본문은 URL 길이 한도(6KB) 안으로 안전 절단하고 truncated:true 로 알린다
    const detailed = buildGitHubIssueUrlDetailed('https://github.com/acme/web-app', diagnosis.issueDraft);
    expect(detailed.truncated).toBe(true);
    expect(detailed.url).not.toBeNull();
    expect(detailed.url!.length).toBeLessThanOrEqual(GITHUB_ISSUE_URL_MAX_LENGTH);
    expect(detailed.url).toContain('https://github.com/acme/web-app/issues/new?');
    expect(detailed.url).not.toContain('+');
    const params = new URLSearchParams((detailed.url ?? '').split('?')[1]);
    expect(params.get('title')).toBe(diagnosis.issueDraft.title);
    expect(params.get('labels')).toBe('bug,payment,auth');
    const truncatedBody = params.get('body') ?? '';
    expect(diagnosis.issueDraft.body.startsWith(truncatedBody.slice(0, 60))).toBe(true);
    expect(truncatedBody).toContain('이슈 초안을 복사해');
    expect(buildGitHubIssueUrl('https://github.com/acme/web-app', diagnosis.issueDraft)).toBe(detailed.url);

    // 짧은 본문은 그대로 URL 에 담긴다
    const edited = buildGitHubIssueUrl('https://github.com/acme/web-app', { ...diagnosis.issueDraft, title: '수정한 제목', body: '수정한 본문' });
    const editedParams = new URLSearchParams((edited ?? '').split('?')[1]);
    expect(editedParams.get('title')).toBe('수정한 제목');
    expect(editedParams.get('body')).toBe('수정한 본문');
    expect(buildGitHubIssueUrlDetailed('https://github.com/acme/web-app', { ...diagnosis.issueDraft, title: '수정한 제목', body: '수정한 본문' }).truncated).toBe(false);
    expect(buildGitHubIssueUrl('invalid', diagnosis.issueDraft)).toBeNull();
    expect(buildGitHubIssueUrl(DEFAULT_GITHUB_REPO_URL, diagnosis.issueDraft)).toContain('https://github.com/yunwoo-yu/cs-replay-debugger/issues/new?');
    expect(buildIssueDraftText({ title: 'T', body: 'B' })).toBe('T\n\nB');
  });

  it('CS 3줄 요약 텍스트와 JSON 내보내기가 스키마를 통과한다', () => {
    expect(buildCsSummaryText(diagnosis).split('\n')).toHaveLength(3);
    const exported = buildDiagnosisExport(checkout, findings, diagnosis, meta);
    expect(diagnosisExportSchema.safeParse(exported).success).toBe(true);
    expect(exported.findings).toHaveLength(findings.length);
    expect(sourceLabel('gemini', 'gemini-2.5-flash')).toBe('Gemini · gemini-2.5-flash');
  });

  it('세션 내보내기 래퍼 형식', () => {
    const exported = buildSessionExport(checkout, '2026-12-20T01:00:00.000Z');
    expect(exported.format).toBe('cs-replay-session');
    expect(exported.version).toBe(1);
    expect(exported.session.id).toBe(checkout.id);
  });
});
