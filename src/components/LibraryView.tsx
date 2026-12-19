import { useMemo } from 'react';
import { detectFindings, summarizeFindings } from '../lib/detector.ts';
import { RULE_COLORS, formatClock } from '../lib/format.ts';
import type { FindingRule, Session } from '../lib/types.ts';
import { IconAlert, IconArrowLeft, IconBolt, IconRecord, IconSpark, IconTerminal, IconUpload } from './icons.tsx';

interface LibraryViewProps {
  sessions: Session[];
  onOpen: (session: Session) => void;
  onStartSandbox: () => void;
  onUploadClick: () => void;
  onLoadSampleLog: () => void;
  loadingSample?: boolean;
}

const RULE_SHORT: Record<FindingRule, string> = {
  auth_failure: '401 인증 실패',
  server_error: '5xx 서버 오류',
  client_error: '4xx 요청 거절',
  duplicate_request: '중복 요청',
  network_delay: '응답 지연',
  state_mismatch: '상태 불일치',
  unhandled_error: 'Unhandled Error',
};

function formatStarted(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function LibraryView({ sessions, onOpen, onStartSandbox, onUploadClick, onLoadSampleLog, loadingSample }: LibraryViewProps) {
  const cards = useMemo(
    () =>
      sessions.map((session, index) => {
        const findings = detectFindings(session);
        const counts = summarizeFindings(findings);
        const critical = findings.filter((finding) => finding.severity === 'critical').length;
        return { session, findings, counts, critical, index };
      }),
    [sessions],
  );

  return (
    <div className="scroll-thin mx-auto h-full w-full max-w-[1320px] overflow-y-auto px-4 py-6 md:px-6">
      {/* 히어로 */}
      <section className="relative mb-7 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-panel via-panel to-[#0b1526] p-5 md:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="relative">
          <p className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300">
            <IconSpark size={12} /> 세션 리코더 SDK · 규칙 엔진 · AI 진단
          </p>
          <h1 className="max-w-3xl text-[22px] font-bold leading-snug tracking-tight text-ink md:text-[28px]">
            “결제 버튼 눌렀는데 안 돼요” —
            <br className="hidden sm:block" /> 그 순간의 화면·네트워크·상태를 되감아 원인을 짚어냅니다
          </h1>
          <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted">
            브라우저 리코더 SDK가 클릭·입력(민감정보 자동 마스킹)·API 요청/응답·콘솔 오류·화면 상태 Diff를 타임라인으로 기록합니다.
            규칙 엔진이 <strong className="text-ink">401 인증 실패·5xx·중복 요청·2초 이상 지연·상태 불일치·Unhandled Error</strong>를 먼저 확정하고,
            AI가 CS·운영팀용 3줄 요약과 개발자용 재현 스텝·권장 액션을 만듭니다.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onStartSandbox}
              className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-sky-500 to-indigo-500 px-3.5 py-2 text-[13px] font-semibold text-white shadow-lg shadow-sky-500/20 transition hover:brightness-110"
            >
              <IconRecord size={12} />
              라이브 샌드박스에서 장애 내보기
              <IconArrowLeft size={14} className="rotate-180" />
            </button>
            <button
              type="button"
              onClick={onUploadClick}
              className="flex items-center gap-2 rounded-lg border border-line-2 bg-panel-2 px-3.5 py-2 text-[13px] font-medium text-ink transition hover:border-accent/50 hover:bg-panel-3"
            >
              <IconUpload size={14} />
              JSON 로그·세션 파일 열기
            </button>
            <span className="text-[11px] text-dim">또는 JSON 파일을 화면 아무 곳에나 드래그&amp;드롭</span>
          </div>
          <div className="mt-5 grid max-w-xl grid-cols-3 gap-2">
            {[
              { k: '사전 녹화 세션', v: `${sessions.length}종`, icon: <IconTerminal size={13} /> },
              { k: '탐지 규칙', v: '7종', icon: <IconBolt size={13} /> },
              { k: '진단 출력', v: 'CS 3줄 + 개발 3종', icon: <IconSpark size={13} /> },
            ].map((item) => (
              <div key={item.k} className="rounded-lg border border-line bg-canvas/50 px-3 py-2">
                <div className="flex items-center gap-1 text-[10.5px] text-dim">{item.icon}{item.k}</div>
                <div className="mt-0.5 text-[13px] font-semibold text-ink">{item.v}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 세션 카드 */}
      <div className="mb-3 flex items-end justify-between">
        <div>
          <h2 className="text-[15px] font-bold text-ink">바로 열어보는 실무 장애 세션</h2>
          <p className="text-[12px] text-muted">카드를 누르면 타임라인 리플레이와 AI 진단이 바로 시작됩니다.</p>
        </div>
        <span className="hidden text-[11px] text-dim md:block">모든 업체명·계정·주문번호는 허구 · 민감값 [REDACTED] 마스킹</span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map(({ session, findings, counts, critical }) => {
          const ruleEntries = Object.entries(counts) as Array<[FindingRule, number]>;
          return (
            <button
              key={session.id}
              type="button"
              onClick={() => onOpen(session)}
              aria-label={`세션 열기: ${session.title}`}
              className="group flex h-full flex-col rounded-xl border border-line bg-panel p-4 text-left transition hover:-translate-y-0.5 hover:border-accent/50 hover:bg-panel-2 hover:shadow-xl hover:shadow-sky-950/40"
            >
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded-full border border-line-2 bg-panel-2 px-2 py-0.5 text-[10.5px] font-medium text-sky-300">{session.category}</span>
                <span className="rounded-full bg-canvas px-2 py-0.5 text-[10.5px] text-dim">사전 녹화</span>
                <span
                  className={`ml-auto flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                    critical > 0 ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <IconAlert size={11} />
                  탐지 {findings.length}건 · 치명 {critical}
                </span>
              </div>
              <p className="text-[11px] font-medium text-dim">{session.appName}</p>
              <h3 className="mt-1 text-[14px] font-semibold leading-snug text-ink group-hover:text-white">{session.title}</h3>
              <p className="mt-2 line-clamp-2 rounded-lg border border-line/70 bg-canvas/60 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted">
                “{session.scenario}”
              </p>
              <div className="mt-3 flex flex-wrap gap-1">
                {ruleEntries.map(([rule, count]) => (
                  <span
                    key={rule}
                    className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium"
                    style={{ borderColor: `${RULE_COLORS[rule]}55`, color: RULE_COLORS[rule], backgroundColor: `${RULE_COLORS[rule]}14` }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: RULE_COLORS[rule] }} />
                    {RULE_SHORT[rule]} {count}
                  </span>
                ))}
              </div>
              <div className="mt-4 flex items-center gap-2 border-t border-line pt-3 text-[11px] text-dim">
                <span className="font-mono">{formatClock(session.durationMs)}</span>
                <span>·</span>
                <span>이벤트 {session.events.length}개</span>
                <span>·</span>
                <span>{formatStarted(session.startedAt)}</span>
                <span className="ml-auto font-medium text-sky-300 opacity-80 transition group-hover:opacity-100">리플레이 열기 →</span>
              </div>
            </button>
          );
        })}

        {/* 업로드 / 샘플 카드 */}
        <div className="flex h-full flex-col rounded-xl border border-dashed border-line-2 bg-panel/50 p-4">
          <div className="mb-2 flex items-center gap-2">
            <span className="rounded-full border border-violet-400/30 bg-violet-400/10 px-2 py-0.5 text-[10.5px] font-medium text-violet-300">외부 파일</span>
          </div>
          <h3 className="text-[14px] font-semibold text-ink">내 로그로 진단해 보기</h3>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
            ReplayLens 세션 JSON뿐 아니라 <code className="rounded bg-canvas px-1 font-mono text-[10.5px]">[{'{'}timestamp, level, message{'}'}]</code> 형태의
            일반 서비스 로그 배열도 타임라인 세션으로 변환해 같은 규칙 엔진·AI 진단을 적용합니다.
          </p>
          <div className="mt-auto flex flex-wrap gap-2 pt-4">
            <button
              type="button"
              onClick={onUploadClick}
              className="flex items-center gap-1.5 rounded-lg border border-line-2 bg-panel-2 px-2.5 py-1.5 text-[12px] font-medium text-ink transition hover:border-accent/50"
            >
              <IconUpload size={13} /> 파일 선택
            </button>
            <button
              type="button"
              onClick={onLoadSampleLog}
              disabled={loadingSample}
              className="flex items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-400/10 px-2.5 py-1.5 text-[12px] font-medium text-violet-200 transition hover:bg-violet-400/20 disabled:opacity-50"
            >
              <IconTerminal size={13} /> {loadingSample ? '불러오는 중…' : '외부 로그 예시 열기'}
            </button>
          </div>
        </div>
      </div>

      <p className="mt-6 text-center text-[11px] text-dim">
        운영 비용 0원 구조 — Cloudflare Pages(정적 + Functions) + Gemini 2.5 Flash 무료 티어 · API 키가 없어도 결정론적 폴백 진단으로 동작합니다.
      </p>
    </div>
  );
}
