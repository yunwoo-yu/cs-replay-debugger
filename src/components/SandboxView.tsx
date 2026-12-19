import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../lib/format.ts';
import type { Session } from '../lib/types.ts';
import { createSessionRecorder, type RecorderHandle } from '@replay-lens/sdk';
import { runAutoScript } from '../sandbox/auto-script.ts';
import { SandboxRuntime } from '../sandbox/SandboxRuntime.tsx';
import { SANDBOX_SCENARIOS, createSandboxTransport, type SandboxScenarioId } from '../sandbox/transport.ts';
import { IconAlert, IconBolt, IconCheck, IconRecord, IconStop } from './icons.tsx';

interface SandboxViewProps {
  onComplete: (session: Session) => void;
}

export function SandboxView({ onComplete }: SandboxViewProps) {
  const [scenarioId, setScenarioId] = useState<SandboxScenarioId>('donation');
  const [phase, setPhase] = useState<'idle' | 'recording'>('idle');
  const [recorder, setRecorder] = useState<RecorderHandle | null>(null);
  const [runId, setRunId] = useState(0);
  const [liveCount, setLiveCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);

  const appRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<RecorderHandle | null>(null);
  const cancelRef = useRef(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const scenario = SANDBOX_SCENARIOS.find((item) => item.id === scenarioId) ?? SANDBOX_SCENARIOS[0]!;

  // 언마운트 시 진행 중인 녹화 정리
  useEffect(() => {
    return () => {
      cancelRef.current = true;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      if (recorderRef.current?.isRecording()) recorderRef.current.stop();
      recorderRef.current = null;
    };
  }, []);

  // 녹화 중 타임 표시용 틱
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => {
      const rec = recorderRef.current;
      if (rec) setElapsed(rec.snapshot().durationMs);
    }, 100);
    return () => clearInterval(timer);
  }, [phase]);

  // 샌드박스에서 의도적으로 발생시키는 unhandled rejection 이 브라우저 콘솔을 오염시키지 않도록 기본 처리만 막는다.
  // (리코더 SDK의 window unhandledrejection 리스너는 그대로 이벤트를 수집한다)
  useEffect(() => {
    if (phase !== 'recording') return;
    const waiver = (event: PromiseRejectionEvent) => {
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', waiver);
    return () => window.removeEventListener('unhandledrejection', waiver);
  }, [phase]);

  const startRecording = () => {
    if (!appRef.current || phase === 'recording') return;
    cancelRef.current = false;
    setAutoError(null);
    setAutoRunning(false);
    const rec = createSessionRecorder({
      appName: scenario.appName,
      title: `${scenario.title} — 라이브 녹화`,
      scenario: `${scenario.description}`,
      category: '라이브 녹화',
      tags: ['live-recording', scenario.id],
      transport: createSandboxTransport(scenario.id),
      root: appRef.current,
      envUrl: scenario.envUrl,
      device: '데스크톱 브라우저 · 라이브 샌드박스',
      // 샌드박스 앱이 의도적으로 호출하는 console.error/warn 은 세션에 기록하되 브라우저 콘솔로는 출력하지 않는다
      mirrorConsole: false,
    });
    rec.start();
    recorderRef.current = rec;
    unsubscribeRef.current = rec.subscribe((live) => {
      setLiveCount(live.events.length);
      setElapsed(live.durationMs);
    });
    setRecorder(rec);
    setRunId((value) => value + 1);
    setLiveCount(0);
    setElapsed(0);
    setPhase('recording');
  };

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    cancelRef.current = true;
    setAutoRunning(false);
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    const session = rec.stop();
    recorderRef.current = null;
    setRecorder(null);
    setPhase('idle');
    setRunId((value) => value + 1);
    if (session.events.length === 0) {
      setAutoError('기록된 이벤트가 없습니다. 녹화를 시작한 뒤 미니 앱을 조작해 주세요.');
      return;
    }
    onComplete(session);
  };

  const startAuto = async () => {
    if (phase !== 'recording' || !appRef.current || autoRunning) return;
    setAutoRunning(true);
    setAutoError(null);
    try {
      await runAutoScript(scenarioId, appRef.current, () => !cancelRef.current && recorderRef.current?.isRecording() === true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== 'cancelled') setAutoError(`자동 재현 중 문제가 있었습니다: ${message}`);
    } finally {
      setAutoRunning(false);
    }
  };

  const selectScenario = (id: SandboxScenarioId) => {
    if (phase === 'recording') return;
    setScenarioId(id);
    setAutoError(null);
    setRunId((value) => value + 1);
  };

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-4 px-4 py-5 lg:grid-cols-[380px_minmax(0,1fr)]">
        {/* 왼쪽: 안내·제어 */}
        <aside className="flex flex-col gap-3">
          <div className="rounded-xl border border-line bg-panel p-4">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/30 bg-rose-400/10 px-2.5 py-1 text-[11px] font-semibold text-rose-300">
              <IconRecord size={11} /> 직접 장애 내보기 (라이브 녹화)
            </p>
            <h1 className="mt-2 text-[19px] font-bold leading-snug text-ink">미니 앱을 직접 눌러 장애를 일으키면, 리코더 SDK가 실시간으로 세션을 녹화합니다</h1>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              가짜 로그를 심지 않습니다. 이 페이지의 미니 앱은 실제 <code className="rounded bg-canvas px-1 font-mono text-[11px]">fetch()</code>·클릭·입력·상태 스냅샷을 사용하고,
              ReplayLens 리코더 SDK가 <strong className="text-ink">네트워크 · 콘솔 · 클릭/입력(민감값 자동 마스킹) · 라우트 · 상태 Diff · Uncaught 오류</strong>를 그대로 수집합니다.
            </p>
          </div>

          <div className="rounded-xl border border-line bg-panel p-3">
            <p className="mb-2 text-[11.5px] font-semibold text-ink">1. 시나리오 선택</p>
            <div className="flex flex-col gap-1.5">
              {SANDBOX_SCENARIOS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectScenario(item.id)}
                  disabled={phase === 'recording'}
                  aria-pressed={scenarioId === item.id}
                  className={`rounded-lg border px-3 py-2 text-left transition disabled:opacity-50 ${
                    scenarioId === item.id ? 'border-sky-400/60 bg-sky-400/10' : 'border-line-2 bg-panel-2 hover:border-line-2 hover:bg-panel-3'
                  }`}
                >
                  <span className="block text-[12.5px] font-semibold text-ink">{item.name}</span>
                  <span className="mt-0.5 block text-[10.5px] leading-snug text-muted">{item.title}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-line bg-panel p-3">
            <p className="mb-1.5 text-[11.5px] font-semibold text-ink">2. 녹화 시작 → 장애 발생</p>
            <ol className="mb-3 space-y-1.5">
              {scenario.steps.map((step, index) => (
                <li key={index} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-panel-3 text-[9.5px] font-bold text-sky-300">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>

            <div className="flex flex-col gap-2">
              {phase === 'idle' ? (
                <button
                  type="button"
                  data-testid="sandbox-start"
                  onClick={startRecording}
                  className="flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-rose-500 to-orange-500 px-3 py-2.5 text-[13px] font-bold text-white shadow-lg shadow-rose-500/20 transition hover:brightness-110"
                >
                  <IconRecord size={12} /> 녹화 시작
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="sandbox-stop"
                  onClick={stopRecording}
                  className="flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-sky-500 to-indigo-500 px-3 py-2.5 text-[13px] font-bold text-white shadow-lg shadow-sky-500/20 transition hover:brightness-110"
                >
                  <IconStop size={12} /> 녹화 중지 & 리플레이 열기
                </button>
              )}
              <button
                type="button"
                data-testid="sandbox-auto"
                onClick={startAuto}
                disabled={phase !== 'recording' || autoRunning}
                className="flex items-center justify-center gap-2 rounded-lg border border-line-2 bg-panel-2 px-3 py-2 text-[12px] font-medium text-ink transition hover:border-accent/50 disabled:opacity-40"
              >
                <IconBolt size={13} className="text-amber-300" />
                {autoRunning ? '자동 재현 실행 중…' : scenario.autoLabel}
              </button>
            </div>

            {autoError && (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-400/30 bg-rose-950/30 px-2.5 py-2 text-[11px] text-rose-200">
                <IconAlert size={13} className="mt-0.5 shrink-0" /> {autoError}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-line bg-panel p-3 text-[11px] leading-relaxed text-muted">
            <p className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
              <IconCheck size={13} className="text-emerald-400" /> SDK가 기록하는 것
            </p>
            <ul className="space-y-0.5">
              <li>· fetch/XHR 요청·응답·상태코드·지연 시간(본문은 JSON 단위로 마스킹)</li>
              <li>· 비밀번호·토큰·전화번호 등 민감 입력은 <code className="rounded bg-canvas px-1 font-mono text-[10px]">[REDACTED]</code></li>
              <li>· console.error/warn · Uncaught Error · Unhandled Rejection</li>
              <li>· 클릭·입력·SPA 라우트 이동 · 화면 상태 Diff</li>
            </ul>
          </div>
        </aside>

        {/* 오른쪽: 미니 앱 */}
        <section className="flex min-h-[520px] flex-col overflow-hidden rounded-xl border border-line bg-panel">
          <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
            </div>
            <span className="ml-2 min-w-0 flex-1 truncate rounded bg-canvas px-2.5 py-1 font-mono text-[11px] text-muted">{scenario.envUrl}</span>
            {phase === 'recording' ? (
              <span className="flex items-center gap-2 rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                REC {formatClock(elapsed)} · 이벤트 {liveCount}개
              </span>
            ) : (
              <span className="rounded-full border border-line-2 bg-panel-2 px-2.5 py-1 text-[11px] text-dim">대기 중</span>
            )}
          </header>

          <div ref={appRef} className="relative min-h-0 flex-1" data-testid="sandbox-app">
            <div className="absolute inset-0">
              <SandboxRuntime key={`${scenarioId}-${runId}`} scenarioId={scenarioId} recorder={recorder} />
            </div>
            {phase === 'idle' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-canvas/80 px-6 text-center backdrop-blur-sm">
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-400/40 bg-rose-500/15 text-rose-300">
                  <IconRecord size={16} />
                </span>
                <p className="text-[13px] font-semibold text-ink">녹화 시작을 누르면 미니 앱을 직접 조작할 수 있습니다</p>
                <p className="max-w-sm text-[11.5px] leading-relaxed text-muted">
                  녹화가 켜진 동안의 클릭·입력·fetch 요청·콘솔 오류가 리코더 SDK를 통해 실제로 기록됩니다. 왼쪽의 “자동으로 재현하기”로 같은 흐름을 한 번에 돌려도 됩니다.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
