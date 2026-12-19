import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiagnosisState } from './components/DiagnosisPanel.tsx';
import { Header, type AppView } from './components/Header.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { ReplayWorkspace } from './components/ReplayWorkspace.tsx';
import { SandboxView } from './components/SandboxView.tsx';
import { SdkModal } from './components/SdkModal.tsx';
import { IconAlert, IconCheck, IconUpload } from './components/icons.tsx';
import { prerecordedSessions } from './data/sessions.ts';
import { fetchDiagnoseStatus, requestDiagnosis } from './lib/diagnose-client.ts';
import { detectFindings } from './lib/detector.ts';
import { exportSessionJson } from '@replay-lens/sdk';
import { buildDiagnosisExport, buildMarkdownReport } from './lib/diagnosis-format.ts';
import { downloadOutcomeMessage, downloadTextFile, slugifyForFilename, type DownloadOutcome } from './lib/download.ts';
import { importSessionFromJson } from './lib/log-import.ts';
import { fetchReceivedSessions, type ReceivedSessionItem } from './lib/sessions-client.ts';
import type { DiagnoseStatus, Session } from './lib/types.ts';

type SessionOrigin = 'prerecorded' | 'live' | 'imported';

interface Notice {
  tone: 'ok' | 'error' | 'info';
  text: string;
}

export default function App() {
  const [view, setView] = useState<AppView>('library');
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [origin, setOrigin] = useState<SessionOrigin>('prerecorded');
  const [sessionKey, setSessionKey] = useState(0);
  const [diagnosisState, setDiagnosisState] = useState<DiagnosisState>({ status: 'idle' });
  const [apiStatus, setApiStatus] = useState<DiagnoseStatus | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [sdkOpen, setSdkOpen] = useState(false);
  const [receivedSessions, setReceivedSessions] = useState<ReceivedSessionItem[]>([]);
  const [refreshingReceived, setRefreshingReceived] = useState(false);

  const diagnosisToken = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void fetchDiagnoseStatus().then((status) => {
      if (alive && status) setApiStatus(status);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const refreshReceivedSessions = useCallback(async () => {
    setRefreshingReceived(true);
    try {
      const items = await fetchReceivedSessions();
      setReceivedSessions(items);
    } finally {
      setRefreshingReceived(false);
    }
  }, []);

  // 라이브러리 화면을 열 때마다 SDK autoReport 로 수신된 세션 목록을 새로 확인한다
  useEffect(() => {
    if (view !== 'library') return;
    let alive = true;
    void fetchReceivedSessions().then((items) => {
      if (alive) setReceivedSessions(items);
    });
    return () => {
      alive = false;
    };
  }, [view]);

  const runDiagnosis = useCallback(async (session: Session) => {
    const token = ++diagnosisToken.current;
    setDiagnosisState({ status: 'loading' });
    try {
      const outcome = await requestDiagnosis(session);
      if (diagnosisToken.current !== token) return;
      setDiagnosisState({ status: 'ready', result: outcome });
    } catch (error) {
      if (diagnosisToken.current !== token) return;
      setDiagnosisState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  const openSession = useCallback(
    (session: Session, sessionOrigin: SessionOrigin) => {
      setActiveSession(session);
      setOrigin(sessionOrigin);
      setSessionKey((value) => value + 1);
      setView('replay');
      void runDiagnosis(session);
    },
    [runDiagnosis],
  );

  const handleImportedText = useCallback(
    (text: string, fileName: string) => {
      try {
        const result = importSessionFromJson(text, fileName);
        if (!result.ok) {
          setNotice({ tone: 'error', text: result.error });
          return;
        }
        setNotice({ tone: 'ok', text: result.summary });
        openSession(result.session, result.kind === 'native' ? 'prerecorded' : 'imported');
      } catch (error) {
        setNotice({
          tone: 'error',
          text: `로그를 불러오는 중 오류가 발생했습니다${error instanceof Error ? ` (${error.message})` : ''}.`,
        });
      }
    },
    [openSession],
  );

  const handleFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        handleImportedText(text, file.name);
      } catch {
        setNotice({ tone: 'error', text: '파일을 읽지 못했습니다. 다시 시도해 주세요.' });
      }
    },
    [handleImportedText],
  );

  // 드래그 & 드롭 (창 전체)
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleFile]);

  const loadSampleLog = useCallback(async () => {
    setLoadingSample(true);
    try {
      const response = await fetch('/samples/generic-service-log.json');
      if (!response.ok) throw new Error('sample fetch failed');
      const text = await response.text();
      handleImportedText(text, 'generic-service-log.json');
    } catch {
      setNotice({ tone: 'error', text: '외부 로그 예시 파일을 불러오지 못했습니다.' });
    } finally {
      setLoadingSample(false);
    }
  }, [handleImportedText]);

  const onLiveRecorded = useCallback(
    (session: Session) => {
      const findings = detectFindings(session);
      const autoCaptured = session.tags.includes('auto-capture');
      setNotice({
        tone: 'ok',
        text: autoCaptured
          ? `자동 캡처된 세션을 열었습니다 — 이벤트 ${session.events.length}개, 규칙 엔진 탐지 ${findings.length}건.`
          : `라이브 세션을 녹화했습니다 — 이벤트 ${session.events.length}개, 규칙 엔진 탐지 ${findings.length}건.`,
      });
      openSession(session, 'live');
    },
    [openSession],
  );

  const requireReadyDiagnosis = () => {
    if (!activeSession || diagnosisState.status !== 'ready' || !diagnosisState.result) return null;
    const findings = diagnosisState.result.findings ?? detectFindings(activeSession);
    return { session: activeSession, result: diagnosisState.result, findings };
  };

  const notifyDownloadOutcome = useCallback(async (download: Promise<DownloadOutcome>) => {
    const outcome = await download;
    const message = downloadOutcomeMessage(outcome);
    if (message) setNotice(message);
  }, []);

  const exportMarkdown = () => {
    const ready = requireReadyDiagnosis();
    if (!ready) return;
    const markdown = buildMarkdownReport(ready.session, ready.findings, ready.result.diagnosis, {
      generatedAt: new Date().toISOString(),
      source: ready.result.source,
      model: ready.result.model,
      warning: ready.result.warning,
    });
    void notifyDownloadOutcome(
      downloadTextFile(`replaylens-report-${slugifyForFilename(ready.session.appName)}.md`, markdown, 'text/markdown;charset=utf-8'),
    );
  };

  const exportJson = () => {
    const ready = requireReadyDiagnosis();
    if (!ready) return;
    const exported = buildDiagnosisExport(ready.session, ready.findings, ready.result.diagnosis, {
      generatedAt: new Date().toISOString(),
      source: ready.result.source,
      model: ready.result.model,
      warning: ready.result.warning,
    });
    void notifyDownloadOutcome(
      downloadTextFile(
        `replaylens-report-${slugifyForFilename(ready.session.appName)}.json`,
        JSON.stringify(exported, null, 2),
        'application/json;charset=utf-8',
      ),
    );
  };

  const exportSession = () => {
    if (!activeSession) return;
    void notifyDownloadOutcome(
      downloadTextFile(
        `replaylens-session-${slugifyForFilename(activeSession.appName)}.json`,
        exportSessionJson(activeSession, new Date().toISOString()),
        'application/json;charset=utf-8',
      ),
    );
  };

  return (
    <div className="flex h-full min-h-screen flex-col bg-canvas">
      <Header
        view={view}
        status={apiStatus}
        onNavigate={(next) => setView(next)}
        onUploadClick={() => fileInputRef.current?.click()}
        onSdkClick={() => setSdkOpen(true)}
      />

      <SdkModal
        open={sdkOpen}
        onClose={() => setSdkOpen(false)}
        onUploadClick={() => {
          setSdkOpen(false);
          fileInputRef.current?.click();
        }}
      />

      <main className="relative min-h-0 flex-1">
        {view === 'library' && (
          <LibraryView
            sessions={prerecordedSessions}
            onOpen={(session) => openSession(session, 'prerecorded')}
            onStartSandbox={() => setView('sandbox')}
            onUploadClick={() => fileInputRef.current?.click()}
            onLoadSampleLog={() => void loadSampleLog()}
            loadingSample={loadingSample}
            receivedSessions={receivedSessions}
            onOpenReceived={(session) => openSession(session, session.env.source === 'live' ? 'live' : 'imported')}
            onRefreshReceived={() => void refreshReceivedSessions()}
            refreshingReceived={refreshingReceived}
          />
        )}

        {view === 'sandbox' && <SandboxView onComplete={onLiveRecorded} />}

        {view === 'replay' && activeSession && (
          <ReplayWorkspace
            key={sessionKey}
            session={activeSession}
            origin={origin}
            diagnosis={diagnosisState}
            onRerunDiagnosis={() => void runDiagnosis(activeSession)}
            onBack={() => setView('library')}
            onExportMarkdown={exportMarkdown}
            onExportJson={exportJson}
            onExportSession={exportSession}
          />
        )}
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        data-testid="file-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = '';
        }}
      />

      {notice && (
        <div
          role="status"
          className={`fixed right-4 top-14 z-50 flex max-w-sm items-start gap-2 rounded-md border bg-panel px-3.5 py-2.5 text-[12px] text-ink shadow-lg ${
            notice.tone === 'error' ? 'border-danger-line' : notice.tone === 'ok' ? 'border-ok-line' : 'border-line-2'
          }`}
        >
          {notice.tone === 'error' ? (
            <IconAlert size={14} className="mt-0.5 shrink-0 text-danger" />
          ) : (
            <IconCheck size={14} className="mt-0.5 shrink-0 text-ok" />
          )}
          <span className="leading-relaxed">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-1 shrink-0 text-[11px] text-dim hover:text-ink" aria-label="알림 닫기">
            ✕
          </button>
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-panel/80 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-2 border-2 border-dashed border-line-2 bg-panel px-10 py-8 text-center">
            <IconUpload size={24} className="text-muted" />
            <p className="text-[14px] font-semibold text-ink">JSON 파일을 놓아서 세션을 여세요</p>
            <p className="text-[11.5px] text-muted">ReplayLens 세션 파일 또는 일반 서비스 로그 배열([{'{'}timestamp, level, message{'}'}])</p>
          </div>
        </div>
      )}
    </div>
  );
}
