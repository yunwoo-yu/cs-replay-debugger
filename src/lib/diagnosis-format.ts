import { buildSessionExport } from '@replay-lens/sdk';
import { actorLabel, formatClock, formatDuration, RULE_LABELS } from './format.ts';
import type {
  DiagnosisCore,
  DiagnosisExport,
  DiagnosisSource,
  Finding,
  IssueDraft,
  Session,
} from './types.ts';

export { buildSessionExport };

/** GitHub Issue 새 창으로 열기 입력값의 기본 저장소 (다른 저장소 URL 로 바꿀 수 있음) */
export const DEFAULT_GITHUB_REPO_URL = 'https://github.com/yunwoo-yu/cs-replay-debugger';

export interface ReportMeta {
  generatedAt: string;
  source: DiagnosisSource;
  model: string | null;
  warning?: string;
}

export function sourceLabel(source: DiagnosisSource, model: string | null): string {
  if (source === 'gemini') return `Gemini · ${model ?? 'gemini-2.5-flash'}`;
  return '결정론적 폴백 (규칙 엔진)';
}

export function buildCsSummaryText(diagnosis: DiagnosisCore): string {
  return diagnosis.csSummary.map((line, index) => `${index + 1}. ${line}`).join('\n');
}

/** 이슈 초안 복사용 텍스트 (제목 + 본문) */
export function buildIssueDraftText(draft: Pick<IssueDraft, 'title' | 'body'>): string {
  return `${draft.title}\n\n${draft.body}`;
}

/**
 * GitHub 저장소 입력을 owner/repo 로 해석한다.
 * - https://github.com/owner/repo, github.com/owner/repo, owner/repo 모두 허용
 * - 다른 호스트 URL 이거나 형식이 맞지 않으면 null
 */
export function parseGitHubRepo(repoInput: string): { owner: string; repo: string } | null {
  const trimmed = repoInput.trim();
  if (trimmed === '') return null;
  let path = trimmed;
  const urlMatch = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(trimmed);
  if (urlMatch) {
    path = urlMatch[1] ?? '';
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return null;
  }
  path = path.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = path.split('/').filter((part) => part.length > 0);
  if (parts.length < 2) return null;
  const owner = parts[0] as string;
  const repo = parts[1] as string;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return { owner, repo };
}

/** GitHub Issue 새 창으로 열기 URL (title·body·labels 쿼리를 URL 인코딩해 만든다) */
export function buildGitHubIssueUrl(repoInput: string, draft: Pick<IssueDraft, 'title' | 'body' | 'labels'>): string | null {
  const parsed = parseGitHubRepo(repoInput);
  if (!parsed) return null;
  const params = new URLSearchParams();
  params.set('title', draft.title);
  params.set('body', draft.body);
  if (draft.labels.length > 0) params.set('labels', draft.labels.join(','));
  return `https://github.com/${parsed.owner}/${parsed.repo}/issues/new?${params.toString().replace(/\+/g, '%20')}`;
}

/** 본문에 코드 펜스가 있어도 깨지지 않도록 더 긴 백틱 펜스로 감싼다 */
function fenceBlock(text: string, language: string): string {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 2);
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

export function buildDiagnosisExport(
  session: Session,
  findings: Finding[],
  diagnosis: DiagnosisCore,
  meta: ReportMeta,
): DiagnosisExport {
  return {
    format: 'cs-replay-diagnosis',
    version: 1,
    exportedAt: meta.generatedAt,
    session: {
      id: session.id,
      title: session.title,
      appName: session.appName,
      startedAt: session.startedAt,
      durationMs: session.durationMs,
      scenario: session.scenario,
    },
    diagnosis,
    findings,
    source: meta.source,
    model: meta.model,
  };
}

export function buildMarkdownReport(
  session: Session,
  findings: Finding[],
  diagnosis: DiagnosisCore,
  meta: ReportMeta,
): string {
  const lines: string[] = [];
  const severityLabel: Record<DiagnosisCore['severity'], string> = {
    critical: '치명적 (critical)',
    high: '높음 (high)',
    medium: '보통 (medium)',
    low: '낮음 (low)',
  };

  lines.push(`# 장애 진단 리포트 — ${session.title}`);
  lines.push('');
  lines.push('## 세션 정보');
  lines.push('');
  lines.push(`- **앱**: ${session.appName}`);
  lines.push(`- **세션 ID**: \`${session.id}\``);
  lines.push(`- **일시**: ${session.startedAt}`);
  lines.push(`- **길이**: ${formatDuration(session.durationMs)} · 이벤트 ${session.events.length}개 · 탐지 신호 ${findings.length}건`);
  lines.push(`- **환경**: ${[session.env.device, session.env.browser, session.env.appVersion].filter(Boolean).join(' / ') || '—'}`);
  lines.push(`- **고객 제보**: "${session.scenario}"`);
  lines.push(`- **진단 방식**: ${sourceLabel(meta.source, meta.model)}`);
  lines.push(`- **생성 시각**: ${meta.generatedAt}`);
  if (meta.warning) lines.push(`- **참고**: ${meta.warning}`);
  lines.push('');

  lines.push(`## 한 줄 요약`);
  lines.push('');
  lines.push(`**${diagnosis.headline}**`);
  lines.push('');
  lines.push(`- 심각도: ${severityLabel[diagnosis.severity]}`);
  lines.push(`- 추정 신뢰도: ${Math.round(diagnosis.rootCause.confidence * 100)}%`);
  lines.push('');

  lines.push('## CS·운영팀용 3줄 요약');
  lines.push('');
  diagnosis.csSummary.forEach((line, index) => {
    lines.push(`${index + 1}. ${line}`);
  });
  lines.push('');

  lines.push('## 근본 원인 (추정)');
  lines.push('');
  lines.push(`**${diagnosis.rootCause.title}**`);
  lines.push('');
  lines.push(diagnosis.rootCause.explanation);
  lines.push('');

  lines.push('## 개발자용 분석');
  lines.push('');
  lines.push('### 재현 스텝');
  lines.push('');
  diagnosis.developer.reproductionSteps.forEach((step) => {
    lines.push(step.startsWith('-') || /^\d+\./.test(step) ? step : `- ${step}`);
  });
  lines.push('');
  lines.push('### 추정 원인');
  lines.push('');
  if (diagnosis.developer.suspectedCauses.length === 0) {
    lines.push('- 규칙 엔진이 감지한 뚜렷한 원인 후보가 없습니다.');
  }
  for (const cause of diagnosis.developer.suspectedCauses) {
    const likelihood = cause.likelihood === 'high' ? '높음' : cause.likelihood === 'medium' ? '중간' : '낮음';
    lines.push(`- **${cause.title}** (가능성: ${likelihood})`);
    lines.push(`  - 근거: ${cause.evidence}`);
  }
  lines.push('');

  lines.push('## 수정 패치 제안');
  lines.push('');
  lines.push(`**${diagnosis.fixPatch.title}** — \`${diagnosis.fixPatch.filePath}\``);
  lines.push('');
  lines.push(`- 수정 이유: ${diagnosis.fixPatch.reason}`);
  if (diagnosis.fixPatch.relatedEventIds.length > 0) {
    lines.push(`- 관련 이벤트: ${diagnosis.fixPatch.relatedEventIds.map((id) => `\`${id}\``).join(', ')}`);
  }
  lines.push('');
  lines.push('### Unified Diff');
  lines.push('');
  lines.push('```diff');
  lines.push(diagnosis.fixPatch.diff);
  lines.push('```');
  lines.push('');
  lines.push('### Before');
  lines.push('');
  lines.push(fenceBlock(diagnosis.fixPatch.before, 'ts'));
  lines.push('');
  lines.push('### After');
  lines.push('');
  lines.push(fenceBlock(diagnosis.fixPatch.after, 'ts'));
  lines.push('');

  lines.push('## 회귀 테스트 초안');
  lines.push('');
  lines.push(`**${diagnosis.regressionTest.title}** — \`${diagnosis.regressionTest.filePath}\` (${diagnosis.regressionTest.framework})`);
  lines.push('');
  if (diagnosis.regressionTest.summary) {
    lines.push(diagnosis.regressionTest.summary);
    lines.push('');
  }
  lines.push(fenceBlock(diagnosis.regressionTest.code, 'ts'));
  lines.push('');

  lines.push('## GitHub Issue 초안');
  lines.push('');
  lines.push(`- 제목: ${diagnosis.issueDraft.title}`);
  if (diagnosis.issueDraft.labels.length > 0) lines.push(`- 라벨: ${diagnosis.issueDraft.labels.join(', ')}`);
  lines.push('');
  lines.push(fenceBlock(diagnosis.issueDraft.body, 'markdown'));
  lines.push('');

  lines.push('## CS 고객 안내 문안');
  lines.push('');
  lines.push(`- 제목: ${diagnosis.csReply.subject}`);
  lines.push('');
  lines.push(fenceBlock(diagnosis.csReply.body, 'text'));
  lines.push('');

  lines.push('## 권장 대응 액션');
  lines.push('');
  lines.push('| 우선순위 | 대상 | 액션 | 근거 |');
  lines.push('| --- | --- | --- | --- |');
  for (const action of diagnosis.recommendedActions) {
    const rationale = action.rationale.replace(/\|/g, '\\|');
    lines.push(`| ${action.priority} | ${actorLabel(action.audience)} | ${action.action.replace(/\|/g, '\\|')} | ${rationale} |`);
  }
  lines.push('');

  lines.push('## 규칙 엔진 탐지 신호');
  lines.push('');
  if (findings.length === 0) {
    lines.push('- 탐지된 신호가 없습니다.');
  }
  for (const finding of findings) {
    lines.push(`- **[${finding.severity}] ${formatClock(finding.t)} · ${RULE_LABELS[finding.rule]}** — ${finding.title}`);
    lines.push(`  - ${finding.summary}`);
    for (const evidence of finding.evidence) lines.push(`  - 증거: ${evidence}`);
  }
  lines.push('');

  lines.push('## 타임라인 하이라이트');
  lines.push('');
  if (diagnosis.timelineHighlights.length === 0) {
    lines.push('- 기록된 하이라이트가 없습니다.');
  }
  for (const highlight of diagnosis.timelineHighlights) {
    lines.push(`- \`${formatClock(highlight.t)}\` ${highlight.label} — ${highlight.why}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('ReplayLens — AI 장애·CS 리플레이 진단기');
  lines.push('');
  return lines.join('\n');
}
