"""
ReplayLens 브라우저 E2E 검증 + 스크린샷 촬영 스크립트.

전제:
  npm run build && npm run preview   # http://127.0.0.1:4173 에서 실행 중이어야 함
  pip install playwright && playwright install chromium   (또는 저장된 브라우저 경로 지정)
  python3 scripts/verify_playwright.py

검증 항목:
  1) 라이브러리에 사전 녹화 세션 5종 표시
  1-2) POST /api/sessions 수신 → 라이브러리 '서버로 수신된 세션' 새로고침·열기 → captureState 없는 외부 세션 안내(경로는 route 기준)
  2) 헤더 'SDK 연동' 모달 열림 → 3줄 연동 코드 원클릭 복사 → 닫기
  3) 세션 열기 → 리플레이 워크스페이스 + 결정론적 AI 진단 + 마커 점프
  3-2) AI 진단 탭(요약·원인 | 패치·테스트 | 이슈·CS 회신): 수정 패치 Diff·회귀 테스트·원클릭 복사 ·
       GitHub Issue 초안 복사/대상 저장소 URL 입력/새 창 링크(issues/new?title=...&body=...) · CS 회신 문안 복사
  3-3) GitHub Issue URL 6KB 이하 안전 절단 + '이슈 초안 복사' 안내
  4) 라이브 샌드박스 3종(Checkout 결제 플로우·멀티탭 어드민·장바구니 주문): 실제 클릭/입력/fetch → SDK 실시간 녹화 → 리플레이 → 규칙 엔진 마커
     + 라이브 세션도 실제 샌드박스 핸들러 코드 기준 패치·테스트 생성 + 장애 발생 시 자동 캡처(autoReport) 토글·배너·전환
  5) 외부 JSON 로그 파일 업로드(드래그&드롭과 같은 핸들러) → 세션 변환 → 진단 (민감값 SDK 마스킹 확인 포함)
  6) SDK 모달의 '세션 JSON 업로드' 버튼 → 파일 선택 → 리플레이·진단 연결
  7) 리포트 Markdown/JSON 내보내기(다운로드) 동작 — 수정 패치·회귀 테스트·이슈 초안·CS 문안 포함
  8) 전 과정에서 브라우저 콘솔 에러 0건 · pageerror 0건
"""
import json
import os
import re
import sys
import tempfile
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE", "http://127.0.0.1:4173")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "screenshots")
SAMPLE_LOG = os.path.join(ROOT, "public", "samples", "generic-service-log.json")
os.makedirs(OUT, exist_ok=True)

console_errors: list[str] = []
page_errors: list[str] = []
checks: list[tuple[str, bool, str]] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    checks.append((name, bool(condition), detail))
    mark = "PASS" if condition else "FAIL"
    print(f"[{mark}] {name}{(' — ' + detail) if detail else ''}")


def marker_labels(page):
    return [el.get_attribute("aria-label") or "" for el in page.locator("button[aria-label^='마커: ']").all()]


def wait_diagnosis(page):
    page.wait_for_selector("[data-testid='diagnosis-content']", timeout=10000)
    page.wait_for_timeout(350)


def run_sandbox_auto(page, scenario_name: str, done_selector: str, done_text: str | None = None):
    """샌드박스 시나리오를 선택하고 자동 재현을 끝까지 돌린다."""
    page.get_by_role("button", name=re.compile(scenario_name)).first.click()
    page.wait_for_timeout(120)
    page.locator("[data-testid='sandbox-start']").click()
    page.wait_for_timeout(250)
    page.locator("[data-testid='sandbox-auto']").click()
    if done_text:
        page.wait_for_function(
            "text => (document.querySelector('[data-testid=\"sandbox-app\"]')?.textContent || '').includes(text)",
            arg=done_text,
            timeout=30000,
        )
    if done_selector:
        page.wait_for_selector(done_selector, timeout=30000)
    page.wait_for_timeout(1600)  # 마지막 지연 응답·오류 이벤트가 기록될 시간


def stop_and_open_replay(page):
    page.locator("[data-testid='sandbox-stop']").click()
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)


def dismiss_notice(page):
    close = page.locator("button[aria-label='알림 닫기']")
    if close.count() > 0:
        try:
            close.first.click(timeout=1500)
        except Exception:
            pass


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(
        viewport={"width": 1440, "height": 900},
        device_scale_factor=1,
        locale="ko-KR",
        accept_downloads=True,
        permissions=["clipboard-read", "clipboard-write"],
    )
    page = ctx.new_page()
    page.on("console", lambda m: console_errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(f"pageerror: {e}"))

    # 1) 라이브러리 -----------------------------------------------------------
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(400)
    cards = page.locator("button[aria-label^='세션 열기']")
    check("라이브러리: 사전 녹화 세션 5종 카드", cards.count() == 5, f"cards={cards.count()}")
    check("헤더 모드 배지 표시", page.get_by_text(re.compile("결정론적 진단 모드|Gemini 연결됨")).count() > 0)
    check("헤더에 SDK 연동 버튼 표시", page.locator("[data-testid='sdk-integration-button']").count() == 1)
    page.screenshot(path=os.path.join(OUT, "01-library.png"))

    # 1-2) SDK 연동 모달: 열림 → 3줄 코드 확인 → 원클릭 복사 → 닫기 ----------
    page.locator("[data-testid='sdk-integration-button']").click()
    page.wait_for_selector("[data-testid='sdk-modal']", timeout=4000)
    sdk_snippet_text = page.locator("[data-testid='sdk-snippet']").inner_text()
    manual_snippet_text = page.locator("[data-testid='sdk-manual-snippet']").text_content() or ""
    check(
        "SDK 연동 모달 열림 + 자동 전송 모드(권장) 스니펫 표시",
        page.get_by_text("내 앱에 SDK 붙이기").count() >= 1
        and "createSessionRecorder" in sdk_snippet_text
        and "recorder.start()" in sdk_snippet_text
        and "autoReport" in sdk_snippet_text
        and "endpoint: '/api/sessions'" in sdk_snippet_text
        and "downloadSessionJson(recorder.stop())" in manual_snippet_text,
    )
    check("SDK 모달에 세션 JSON 업로드 버튼 연결", page.locator("[data-testid='sdk-upload-button']").count() == 1)
    page.screenshot(path=os.path.join(OUT, "09-sdk-modal.png"))
    copy_button = page.locator("[data-testid='sdk-copy-button']")
    copy_button.click()
    page.wait_for_timeout(200)
    copy_label = copy_button.inner_text()
    clipboard_text = page.evaluate(
        "async () => { try { return await navigator.clipboard.readText(); } catch (e) { return ''; } }"
    )
    check(
        "SDK 연동 코드 원클릭 복사",
        "복사됨" in copy_label and "createSessionRecorder" in clipboard_text and "autoReport" in clipboard_text and "endpoint: '/api/sessions'" in clipboard_text,
        f"label={copy_label.strip()!r} clipboard_len={len(clipboard_text)}",
    )
    page.locator("[data-testid='sdk-modal-close']").click()
    page.wait_for_timeout(150)
    check("SDK 모달 닫기", page.locator("[data-testid='sdk-modal']").count() == 0)

    # 1-3) SDK autoReport 수신 API — POST /api/sessions → 수신 세션 목록 → 열기 --------
    received_session = {
        "id": "e2e-received-no-state",
        "title": "E2E 수신 세션 (화면 스냅샷 없음)",
        "appName": "E2E Shop",
        "category": "라이브 녹화",
        "tags": ["live-recording"],
        "scenario": "SDK autoReport 로 자동 수신된 테스트 세션입니다.",
        "startedAt": "2026-12-20T00:00:00.000Z",
        "durationMs": 1400,
        "env": {"url": "https://shop.example.com/", "browser": "Chrome", "source": "live"},
        "initialState": {"screen": "(초기화 전)", "path": "/", "fields": {}, "flags": []},
        "events": [
            {"id": "ev-001", "t": 100, "type": "route", "path": "/checkout"},
            {"id": "ev-002", "t": 400, "type": "network", "method": "GET", "url": "https://shop.example.com/api/orders?token=%5BREDACTED%5D", "status": 401, "durationMs": 120, "responseBody": '{"error":"TOKEN_EXPIRED"}'},
            {"id": "ev-003", "t": 800, "type": "route", "path": "/done"},
            {"id": "ev-004", "t": 1200, "type": "network", "method": "POST", "url": "https://shop.example.com/api/orders", "status": 500, "durationMs": 200, "responseBody": '{"error":"PG_INTERNAL"}'},
        ],
    }
    post_res = page.request.post(
        f"{BASE}/api/sessions",
        data=json.dumps({"format": "cs-replay-session", "version": 1, "exportedAt": "2026-12-20T01:00:00.000Z", "session": received_session}),
        headers={"content-type": "application/json"},
    )
    post_body = post_res.json()
    check("POST /api/sessions 수신(201)", post_res.status == 201 and post_body.get("ok") is True, f"status={post_res.status} body={post_body}")
    get_res = page.request.get(f"{BASE}/api/sessions")
    get_body = get_res.json()
    check(
        "GET /api/sessions 최근 수신 세션 반환",
        get_res.status == 200 and get_body.get("ok") is True and any(item.get("session", {}).get("id") == "e2e-received-no-state" for item in get_body.get("sessions", [])),
    )
    page.locator("[data-testid='refresh-received-sessions']").click()
    page.wait_for_selector("[data-testid='received-session-card']", timeout=4000)
    received_card = page.locator("[data-testid='received-session-card']").first
    check("라이브러리 '서버로 수신된 세션' 카드 표시", "E2E 수신 세션" in received_card.inner_text(), received_card.inner_text().replace("\n", " ")[:80])
    received_card.click()
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    check("수신 세션 열기 + 제목", "E2E 수신 세션" in page.locator("[data-testid='session-title']").inner_text(), page.locator("[data-testid='session-title']").inner_text())
    no_snapshot = page.locator("[data-testid='screen-preview-no-snapshot']")
    check(
        "captureState 없는 외부 세션: '(초기화 전)' 대신 안내 문구 표시",
        no_snapshot.count() == 1
        and "captureState" in no_snapshot.inner_text()
        and page.locator("text=(초기화 전)").count() == 0,
    )
    # route 이벤트 시점(/done)으로 이동하면 프리뷰 경로가 route 기준으로 갱신된다
    page.locator("#event-row-ev-003 button").click()
    page.wait_for_timeout(350)
    check("captureState 없는 세션: route 이벤트 기반 경로('/done') 표시", page.get_by_text("/done", exact=True).count() >= 1)
    received_markers = " ".join(marker_labels(page))
    check("수신 세션 규칙 엔진 마커(401·500)", "인증 실패 (401)" in received_markers and "서버 오류 (500)" in received_markers, received_markers[:100])
    dismiss_notice(page)
    page.get_by_role("button", name="세션 목록").click()
    page.wait_for_timeout(300)
    check("수신 세션에서 라이브러리로 복귀", page.locator("button[aria-label^='세션 열기']").count() == 5)

    # 2) 사전 녹화 세션 1 리플레이 -------------------------------------------
    cards.first.click()
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    title = page.locator("[data-testid='session-title']").inner_text()
    check("세션1 열기", "외부 PG 결제 복귀" in title, title)
    markers = marker_labels(page)
    check("세션1 규칙 엔진 마커 7개", len(markers) == 7, f"markers={len(markers)}")
    headline = page.locator("[data-testid='diagnosis-headline']").inner_text()
    check("세션1 폴백 진단 헤드라인", "만료" in headline and "중복" in headline, headline)
    check("CS 3줄 요약 카드", page.get_by_text("CS·운영팀용 3줄 요약").count() == 1)
    page.screenshot(path=os.path.join(OUT, "02-replay-workspace.png"))

    # 2-2) AI 진단 실무 산출물 탭 — 패치·테스트 복사, 이슈/CS 초안·GitHub Issue 링크 -------
    read_clipboard = "async () => { try { return await navigator.clipboard.readText(); } catch (e) { return ''; } }"
    check(
        "진단 패널 탭 3종 표시",
        all(page.locator(f"[data-testid='tab-{t}']").count() == 1 for t in ["summary", "patch", "issue"]),
    )
    page.locator("[data-testid='tab-patch']").click()
    page.wait_for_selector("[data-testid='fix-patch-code']", timeout=4000)
    patch_text = page.locator("[data-testid='fix-patch-code']").inner_text()
    check(
        "패치·테스트 탭: 실제 샌드박스 핸들러 기준 Unified Diff",
        "--- a/src/sandbox/SandboxRuntime.tsx" in patch_text
        and "+export async function confirmOrderAfterReturn(" in patch_text
        and "src/sandbox/SandboxRuntime.tsx" in page.locator("[data-testid='fix-patch-file']").inner_text(),
    )
    test_text = page.locator("[data-testid='regression-test-code']").inner_text()
    check(
        "회귀 테스트 탭: Vitest 스니펫",
        "describe(" in test_text and "expect(" in test_text and "confirmOrderAfterReturn" in test_text,
    )
    page.locator("[data-testid='copy-fix-patch']").click()
    page.wait_for_timeout(220)
    fix_clip = page.evaluate(read_clipboard)
    check(
        "수정 패치 원클릭 복사",
        "복사됨" in page.locator("[data-testid='copy-fix-patch']").inner_text()
        and "--- a/src/sandbox/SandboxRuntime.tsx" in fix_clip
        and "+export async function confirmOrderAfterReturn(" in fix_clip,
        f"clipboard_len={len(fix_clip)}",
    )
    page.locator("[data-testid='copy-regression-test']").click()
    page.wait_for_timeout(220)
    test_clip = page.evaluate(read_clipboard)
    check(
        "회귀 테스트 원클릭 복사",
        "복사됨" in page.locator("[data-testid='copy-regression-test']").inner_text()
        and "from 'vitest'" in test_clip
        and "describe(" in test_clip,
        f"clipboard_len={len(test_clip)}",
    )
    page.locator("[data-testid='tab-panel-patch']").evaluate(
        "el => { const scroller = el.closest('.scroll-thin'); if (scroller) scroller.scrollTop = 0; }"
    )
    page.wait_for_timeout(150)
    page.screenshot(path=os.path.join(OUT, "10-patch-test-tab.png"))

    page.locator("[data-testid='tab-issue']").click()
    page.wait_for_selector("[data-testid='issue-title-input']", timeout=4000)
    issue_title = page.locator("[data-testid='issue-title-input']").input_value()
    issue_href = page.locator("[data-testid='open-github-issue']").get_attribute("href") or ""
    check(
        "이슈 초안 + GitHub Issue 새 창 링크(issues/new?title&body&labels)",
        issue_title.startswith("[결제·PG]")
        and "/issues/new?title=" in issue_href
        and "body=" in issue_href
        and "labels=" in issue_href
        and page.locator("[data-testid='open-github-issue']").get_attribute("target") == "_blank",
        issue_href[:80],
    )
    truncated_note = page.locator("[data-testid='issue-url-truncated-note']")
    check(
        "GitHub Issue URL 6KB 이하 안전 절단 + '이슈 초안 복사' 안내",
        len(issue_href) <= 6000
        and truncated_note.count() == 1
        and "이슈 초안 복사" in truncated_note.inner_text()
        and "body=" in issue_href,
        f"url_len={len(issue_href)}",
    )
    repo_input = page.locator("[data-testid='issue-repo-input']")
    repo_input.fill("https://github.com/acme/web-app")
    page.wait_for_timeout(160)
    issue_href2 = page.locator("[data-testid='open-github-issue']").get_attribute("href") or ""
    check("외부 저장소 URL 입력 시 이슈 링크 갱신", issue_href2.startswith("https://github.com/acme/web-app/issues/new?") and len(issue_href2) <= 6000, issue_href2[:70])
    repo_input.fill("https://github.com/yunwoo-yu/cs-replay-debugger")
    page.wait_for_timeout(120)
    page.locator("[data-testid='copy-issue-draft']").click()
    page.wait_for_timeout(220)
    issue_clip = page.evaluate(read_clipboard)
    check(
        "이슈 초안 원클릭 복사",
        "복사됨" in page.locator("[data-testid='copy-issue-draft']").inner_text()
        and "[결제·PG]" in issue_clip
        and "## 요약" in issue_clip,
        f"clipboard_len={len(issue_clip)}",
    )
    page.locator("[data-testid='copy-cs-reply']").click()
    page.wait_for_timeout(220)
    cs_clip = page.evaluate(read_clipboard)
    check(
        "CS 회신 문안 원클릭 복사",
        "복사됨" in page.locator("[data-testid='copy-cs-reply']").inner_text()
        and "안녕하세요, 고객님." in cs_clip
        and "감사합니다." in cs_clip,
        f"clipboard_len={len(cs_clip)}",
    )
    cs_body = page.locator("[data-testid='cs-reply-body']").inner_text()
    check("CS 회신 문안에 내부 이벤트 ID·파일 경로·API 경로 없음", "ev-" not in cs_body and "src/" not in cs_body and "/api/" not in cs_body and "POST " not in cs_body and "fatal" not in cs_body)
    page.locator("[data-testid='tab-panel-issue']").evaluate(
        "el => { const scroller = el.closest('.scroll-thin'); if (scroller) scroller.scrollTop = 0; }"
    )
    page.wait_for_timeout(150)
    page.screenshot(path=os.path.join(OUT, "11-issue-cs-tab.png"))
    page.locator("[data-testid='tab-summary']").click()
    page.wait_for_selector("[data-testid='diagnosis-headline']", timeout=4000)

    # 첫 마커(401) 클릭 → 타임라인 이동 + 이벤트 상세
    page.locator("button[aria-label^='마커: ']").first.click()
    page.wait_for_timeout(450)
    scrub_time = page.locator("[data-testid='scrubber-time']").inner_text()
    check("마커 클릭 시 타임라인 점프", "0:13" in scrub_time, scrub_time)
    check("이벤트 상세(응답 본문) 표시", page.get_by_text("Response Body").count() >= 1 and page.get_by_text(re.compile("TOKEN_EXPIRED")).count() >= 1)
    page.screenshot(path=os.path.join(OUT, "03-finding-jump-401.png"))

    # 상태 불일치 칩으로 점프
    mismatch_chip = page.locator("section button").filter(has_text=re.compile("^상태 불일치$"))
    if mismatch_chip.count() == 0:
        mismatch_chip = page.get_by_role("button", name=re.compile("상태 불일치")).filter(has_not=page.locator("svg"))
    if mismatch_chip.count() > 0:
        mismatch_chip.first.click()
        page.wait_for_timeout(450)
        check("상태 불일치 시점 이동", "0:13" in page.locator("[data-testid='scrubber-time']").inner_text(), page.locator("[data-testid='scrubber-time']").inner_text())
        page.screenshot(path=os.path.join(OUT, "04-state-mismatch.png"))
    else:
        check("상태 불일치 칩 존재", False)

    # 3) 라이브 샌드박스 — Checkout 결제 플로우 -------------------------------------
    page.get_by_role("button", name="직접 장애 내보기").click()
    page.wait_for_timeout(300)

    run_sandbox_auto(page, "Checkout 결제 플로우", "[data-sandbox-screen='done']")
    rec_badge = page.locator("header span").filter(has_text=re.compile("^REC ")).first.inner_text()
    check("Checkout 라이브 녹화 진행", "REC" in rec_badge and "이벤트" in rec_badge, rec_badge)
    check("가상 PG→401→재시도→중복 접수 화면 도달", "98,000원" in page.locator("[data-testid='sandbox-app']").inner_text())
    check("장애 발생 시 자동 캡처 배너 표시", page.locator("[data-testid='sandbox-auto-captured']").count() == 1)
    page.screenshot(path=os.path.join(OUT, "05-sandbox-recording.png"))

    stop_and_open_replay(page)
    check("라이브 세션 → 리플레이 워크스페이스", page.get_by_text("라이브 녹화 세션 (SDK 실시간 수집)").count() >= 1)
    live_markers = marker_labels(page)
    live_rules = " ".join(live_markers)
    for expected, needle in [
        ("401 인증 실패", "인증 실패 (401)"),
        ("상태 불일치(완료 미반영)", "상태 불일치"),
        ("응답 지연", "응답 지연 (2.1초)"),
        ("서버 오류 500", "서버 오류 (500)"),
        ("중복 요청", "중복 요청"),
        ("Unhandled Rejection", "Unhandled Rejection"),
    ]:
        check(f"라이브 세션 탐지: {expected}", needle in live_rules, f"markers={len(live_markers)}")
    check("라이브 진단 생성", len(page.locator("[data-testid='diagnosis-headline']").inner_text()) > 10, page.locator("[data-testid='diagnosis-headline']").inner_text())
    dismiss_notice(page)
    page.wait_for_timeout(250)
    page.screenshot(path=os.path.join(OUT, "06-live-replay-diagnosis.png"))

    # 라이브 샌드박스 세션도 실제 핸들러 코드 기준 패치·회귀 테스트를 생성한다
    page.locator("[data-testid='tab-patch']").click()
    page.wait_for_selector("[data-testid='fix-patch-code']", timeout=4000)
    live_patch_text = page.locator("[data-testid='fix-patch-code']").inner_text()
    live_test_text = page.locator("[data-testid='regression-test-code']").inner_text()
    check(
        "라이브 세션: 실제 샌드박스 핸들러 기준 패치·테스트 생성",
        "confirmOrderAfterReturn" in live_patch_text and "confirmOrderAfterReturn" in live_test_text,
    )
    page.locator("[data-testid='tab-summary']").click()
    page.wait_for_selector("[data-testid='diagnosis-headline']", timeout=4000)

    # 리포트/세션 내보내기 (다운로드)
    with page.expect_download() as dl_md:
        page.get_by_role("button", name="Markdown 리포트 내보내기").click()
    md_path = dl_md.value.path()
    md_text = open(md_path, encoding="utf-8").read() if md_path else ""
    check("Markdown 리포트 다운로드", md_text.startswith("# 장애 진단 리포트"), dl_md.value.suggested_filename)
    check(
        "Markdown 리포트에 수정 패치·회귀 테스트·이슈·CS 초안 포함",
        all(
            section in md_text
            for section in [
                "## 수정 패치 제안",
                "### Unified Diff",
                "### Before",
                "### After",
                "## 회귀 테스트 초안",
                "## GitHub Issue 초안",
                "## CS 고객 안내 문안",
            ]
        )
        and "--- a/src/sandbox/SandboxRuntime.tsx" in md_text
        and "from 'vitest'" in md_text,
    )
    with page.expect_download() as dl_json:
        page.get_by_role("button", name="JSON 리포트 내보내기").click()
    json_path = dl_json.value.path()
    json_payload = json.loads(open(json_path, encoding="utf-8").read()) if json_path else {}
    check("JSON 리포트 다운로드 + 스키마", json_payload.get("format") == "cs-replay-diagnosis" and json_payload.get("session", {}).get("id", "").startswith("live-"), dl_json.value.suggested_filename)
    live_diag = json_payload.get("diagnosis", {}) or {}
    check(
        "JSON 리포트에 fixPatch·regressionTest·issueDraft·csReply 포함",
        bool((live_diag.get("fixPatch") or {}).get("diff"))
        and bool((live_diag.get("fixPatch") or {}).get("before"))
        and bool((live_diag.get("regressionTest") or {}).get("code"))
        and bool((live_diag.get("issueDraft") or {}).get("body"))
        and bool((live_diag.get("csReply") or {}).get("body")),
    )

    # 4) 라이브 샌드박스 — 멀티탭 어드민 ------------------------------------
    page.get_by_role("button", name="직접 장애 내보기").click()
    page.wait_for_timeout(300)
    run_sandbox_auto(page, "멀티탭 어드민", None, done_text="승인 완료")
    stop_and_open_replay(page)
    multitab_markers = " ".join(marker_labels(page))
    for expected, needle in [
        ("401 인증 실패", "인증 실패 (401)"),
        ("상태 불일치(승인 완료 표시)", "상태 불일치"),
        ("중복 요청(/api/me)", "중복 요청"),
        ("Unhandled Rejection", "Unhandled Rejection"),
    ]:
        check(f"멀티탭 라이브 탐지: {expected}", needle in multitab_markers)
    dismiss_notice(page)

    # 5) 라이브 샌드박스 — 장바구니 사전 주문서 ----------------------------
    page.get_by_role("button", name="직접 장애 내보기").click()
    page.wait_for_timeout(300)
    run_sandbox_auto(page, "장바구니 주문", None, done_text="결제 완료")
    stop_and_open_replay(page)
    cart_markers = " ".join(marker_labels(page))
    for expected, needle in [
        ("요청 거절 410", "요청 거절 (410)"),
        ("요청 거절 409", "요청 거절 (409)"),
        ("서버 오류 504", "서버 오류 (504)"),
        ("중복 요청", "중복 요청"),
        ("상태 불일치(결제 완료 표시)", "상태 불일치"),
        ("Unhandled Rejection", "Unhandled Rejection"),
    ]:
        check(f"장바구니 라이브 탐지: {expected}", needle in cart_markers)
    dismiss_notice(page)


    # 5-2) 자동 캡처(autoReport): 수동 중지 없이 장애 순간 자동 캡처 → 알림 → 리플레이 전환 --------
    page.get_by_role("button", name="직접 장애 내보기").click()
    page.wait_for_timeout(300)
    check("샌드박스: 장애 발생 시 자동 캡처 토글 기본 켜짐", page.locator("[data-testid='sandbox-auto-capture']").is_checked())
    page.locator("[data-testid='sandbox-start']").click()
    page.wait_for_timeout(250)
    page.locator("[data-testid='sandbox-auto']").click()
    page.wait_for_selector("[data-testid='sandbox-auto-captured']", timeout=30000)
    auto_capture_text = page.locator("[data-testid='sandbox-auto-captured']").inner_text()
    check("자동 캡처 배너 표시(수동 중지 없이 캡처)", "자동 캡처됨" in auto_capture_text and "리플레이 열기" in auto_capture_text, auto_capture_text.replace("\n", " "))
    page.screenshot(path=os.path.join(OUT, "12-auto-capture.png"))
    page.locator("[data-testid='sandbox-open-auto-capture']").click()
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    auto_markers = " ".join(marker_labels(page))
    check("자동 캡처 세션 → 리플레이 전환 + 401 마커", "인증 실패 (401)" in auto_markers, f"markers={len(marker_labels(page))}")
    check("자동 캡처 세션 진단 생성", len(page.locator("[data-testid='diagnosis-headline']").inner_text()) > 10, page.locator("[data-testid='diagnosis-headline']").inner_text())
    dismiss_notice(page)
    page.wait_for_timeout(250)
    page.screenshot(path=os.path.join(OUT, "13-auto-capture-replay.png"))

    # 6) 외부 JSON 로그 업로드 (드래그&드롭과 같은 핸들러) -------------------
    page.get_by_role("button", name="장애 세션 라이브러리").click()
    page.wait_for_timeout(250)
    with open(SAMPLE_LOG, encoding="utf-8") as f:
        sample_buffer = f.read().encode("utf-8")
    page.locator("[data-testid='file-input']").set_input_files(
        {"name": "custom-order-service-log.json", "mimeType": "application/json", "buffer": sample_buffer}
    )
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    check("외부 로그 업로드 → 세션 변환", page.get_by_text("외부 로그 임포트").count() >= 1 and "custom-order-service-log.json" in page.locator("[data-testid='session-title']").inner_text())
    upload_markers = marker_labels(page)
    check("외부 로그에서도 규칙 엔진 마커 생성", len(upload_markers) >= 4, f"markers={len(upload_markers)}")
    dismiss_notice(page)

    # 6-2) SDK 모달의 '세션 JSON 업로드' 버튼 → 파일 선택 창 → 리플레이·진단 연결 --
    page.get_by_role("button", name="장애 세션 라이브러리").click()
    page.wait_for_timeout(250)
    page.locator("[data-testid='sdk-integration-button']").click()
    page.wait_for_selector("[data-testid='sdk-modal']", timeout=4000)
    with page.expect_file_chooser() as chooser_info:
        page.locator("[data-testid='sdk-upload-button']").click()
    chooser_info.value.set_files(SAMPLE_LOG)
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    check(
        "SDK 모달 업로드 버튼 → 세션 JSON 선택 → 리플레이·진단 연결",
        "generic-service-log.json" in page.locator("[data-testid='session-title']").inner_text()
        and page.locator("[data-testid='sdk-modal']").count() == 0,
        page.locator("[data-testid='session-title']").inner_text(),
    )
    dismiss_notice(page)

    # 6-3) 외부 로그 임포트 시 민감정보 SDK 마스킹 (URL·요청/응답 본문·콘솔 문자열) -------------
    page.get_by_role("button", name="장애 세션 라이브러리").click()
    page.wait_for_timeout(250)
    sensitive_log = json.dumps([
        {
            "timestamp": "2026-12-19T10:00:00.100+09:00",
            "level": "info",
            "method": "POST",
            "url": "/api/login?token=SECRET",
            "status": 401,
            "durationMs": 120,
            "requestBody": "password=hunter2&amount=1000",
            "responseBody": '{"password":"hunter2","apiKey":"K-123","ok":false}',
        },
        {"timestamp": "2026-12-19T10:00:00.400+09:00", "level": "error", "message": "GET /api/me?token=SECRET failed"},
    ]).encode("utf-8")
    page.locator("[data-testid='file-input']").set_input_files(
        {"name": "sensitive-log.json", "mimeType": "application/json", "buffer": sensitive_log}
    )
    page.wait_for_selector("[data-testid='replay-workspace']", timeout=8000)
    wait_diagnosis(page)
    page.locator("#event-row-log-001 button").click()
    page.wait_for_timeout(300)
    workspace_text = page.locator("[data-testid='replay-workspace']").inner_text()
    check(
        "외부 로그 민감값 마스킹(URL·본문·콘솔) — SECRET/hunter2/K-123 미노출 + [REDACTED] 표시",
        "SECRET" not in workspace_text
        and "hunter2" not in workspace_text
        and "K-123" not in workspace_text
        and "[REDACTED]" in workspace_text
        and "민감정보는 리코더 단계에서 [REDACTED] 로 마스킹" in workspace_text,
    )
    dismiss_notice(page)
    page.get_by_role("button", name="장애 세션 라이브러리").click()
    page.wait_for_timeout(250)

    # 7) 모바일 레이아웃 -----------------------------------------------------
    mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, locale="ko-KR")
    mpage = mctx.new_page()
    mpage.on("console", lambda m: console_errors.append(f"[mobile] console.{m.type}: {m.text}") if m.type == "error" else None)
    mpage.on("pageerror", lambda e: page_errors.append(f"[mobile] pageerror: {e}"))
    mpage.goto(BASE, wait_until="networkidle")
    mpage.wait_for_timeout(400)
    check("모바일에서도 SDK 연동 버튼 표시", mpage.locator("[data-testid='sdk-integration-button']").count() == 1)
    mpage.screenshot(path=os.path.join(OUT, "07-mobile-library.png"))
    mpage.locator("button[aria-label^='세션 열기']").first.click()
    mpage.wait_for_selector("[data-testid='diagnosis-content']", timeout=10000)
    mpage.wait_for_timeout(300)
    mpage.screenshot(path=os.path.join(OUT, "08-mobile-replay.png"), full_page=True)
    check("모바일에서도 세션 열기·진단 표시", len(mpage.locator("[data-testid='diagnosis-headline']").inner_text()) > 5)
    mctx.close()

    check("브라우저 콘솔 에러 0건", len(console_errors) == 0, str(console_errors[:3]))
    check("pageerror 0건", len(page_errors) == 0, str(page_errors[:3]))

    browser.close()

failed = [c for c in checks if not c[1]]
print()
print(f"TOTAL {len(checks)} checks, FAILED {len(failed)}")
for name, _, detail in failed:
    print(f"  - FAILED: {name} {detail}")
if console_errors:
    print("console errors:", console_errors)
if page_errors:
    print("page errors:", page_errors)
sys.exit(1 if failed or console_errors or page_errors else 0)
