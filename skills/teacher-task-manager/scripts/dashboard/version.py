# skills/teacher-task-manager/scripts/dashboard/version.py
"""티처 매니저 배포 브랜딩·버전의 단일 정본.

화면·정보줄·정보 화면·향후 설치기(게시자)가 전부 이 값을 읽는다.
문구를 바꿀 곳은 여기 하나다. 크레딧 문구는 privacy_scan의 공인 byline과 같아야 한다.
"""

# v1.6.0: 홈 카드 순서·출결 탭 개편·Chat 연결하기·학급 단톡방 고르기·표 레이아웃·개발용 초기화
# v1.6.1: 프로그램 이름 영어 표기(Teacher Manager)·시작 화면 업무 흐름 개편
# v1.6.2: 설정 동작 표 통합·마무리 후 바로 홈·스크롤 유지·시간표 문구·초기화 시 구글 로그아웃
# v1.6.3: 시작 화면 두 기능 기둥·크레딧 표기·담임 행 고정·하루 일과 시·분 드롭다운(24시간제)
# v1.6.4: 시작 화면 가로 두 줄(4+3)·출결 탭 정리·gws.cmd 폴백(로그아웃·챗 확인)·연결 두 탭 순서·단계 자유 이동·마무리는 무조건 홈
# v1.6.5: 트레이 [종료]가 대시보드·설치 마법사 창까지 함께 닫음
# v1.6.6: 메신저 예시 두 건 복원·@goedu.kr 로그인 강조·단축키 칩 한 줄
# v1.6.7: 출결 실패 원인 노출(로그인 풀림 안내)·입력 완료 시 배너 억제·설정 진입 재점검·계정 칩 G 제거
# v1.6.8: 미사용 script.scriptapp 스코프 제거(최소 권한 — OAuth 심사 대응)
# v1.6.9: gws keyring 안내 줄로 깨지던 JSON 해석 공용 파서로 수리(출결 설치·메신저 등록), 출결 탭 상태 재확인
# v1.6.10: 출결 준비 시작하기가 챗 허용 열기까지 한 버튼으로 이어짐
# v1.6.11: 캘린더/목록 용어 구분·목록 유실 시 선택 보존·완료 카드 간격
# v1.6.12: 로그인 상시 감시 — 끊어지면 3분 안에 알리고 화면 상태 재확인
# v1.7.0: 설치본 세대 시작 — PyInstaller+Inno 설치 마법사·업데이트 배너·AI 비서 탭·frozen 대응
# v1.7.1: 출결 챗 상태 확인의 검은 창 제거(창 숨김 누락 수정)·예비 실행 파일 이름 변경
# v1.7.2: 새 로고(투명 배경 파란 체크) — 창 제목줄·작업표시줄·트레이·설치기·스토어 전면 적용
# v1.7.3: 연결 탭 3개 한 줄 고정(폭은 글자 길이대로)·"환경설정" 줄 삭제·AI 탭 이름 교체
# v1.7.4: 설정에 업데이트 확인·원클릭 업데이트(자동 다운로드→설치 창→자동 종료) — 삭제·재설치 불필요
# v1.7.5: 전수검사 수정 — 설치기 gws 패키지 교정·아이콘 64비트 핸들 잘림 수정(트레이/작업표시줄)·
#         업데이트를 버전정보 화면으로 이동(중복클릭·오안내 방지)·버전비교/다운로드/챗JSON 견고화
# v1.7.6: 업데이트 뒤 기존 설정 보존·출결 중복/재시도 안전화·정식 자료만 포장·업데이트 파일 확인·WebView2 준비
# v1.7.7: 감사 수정(설정 소실·마법사 입력 유실·첨부 안전)·시트 메뉴 정리(Google Chat 연결)·
#         단축키 상태창·새 출결부 만들기(새 학년도)·업데이트 호스트 allowlist
# v1.7.8: 트레이 왼쪽 클릭·[대시보드 열기] 메뉴로 대시보드 진입(있으면 앞으로)·
#         윈도우 시작 시 트레이와 함께 대시보드 자동 실행
# v1.7.9: 학생 안내를 Sheets API로 직접 기록(scripts.run 403 해결)·
#         gws 키 파일 보관으로 수시 로그아웃 중단(업데이트 후 한 번 재로그인)
# v1.7.10: 설정 화면 자동 저장(저장 버튼 제거) — 저장 버튼은 내정보·시간표·연결에만
# v1.7.11: 2026-07-21 재검증 수정 — gws.cmd 폴백·OAuth 클라이언트 자동 연결(새 PC 로그인)·
#          신고서 학년/반 자리표시자·저장 원자 쓰기(도우미 크래시 내구성)·도우미 정지 시
#          저장 완료 대기·설정 자동저장 오류 배너·홈 점검 재시도 폭주 방지·출결 선택행
#          발송 확인창(시트 스크립트 5.8.4)·개인정보처리방침 Gemini 고지·office 첨부 인코딩 수정
# v1.7.12: 탐색기가 다시 시작돼도 트레이 아이콘·메뉴가 되살아남 ·
#          AI 비서 연결 되살림(공개 저장소 rheps/teacher-manager에서 설치, 격리 환경 실설치 확인) ·
#          시트 '만든 사람' 창의 저장소 링크를 열리는 주소로 교정(스크립트 5.8.4)
# v1.7.13: 출결 사본으로 바꾸기 마무리 — 사본에 올린 새 Code.gs·버전·배포를 다시 읽어 확인한 뒤에만
#          연결을 바꾸고, 중앙 Google Chat 발송 연결이 있으면 사본으로 한 번만 옮긴 뒤
#          옛 시트에서는 더 이상 발송되지 않게 막음 ·
#          사본에서만 보이는 [AI 출결 입력 켜기]로 Gemini 키 보관과 1행 편집 감지기 하나 만들기
#          (스크립트 5.9.0)
# v1.7.14: Gemini API key를 시트에서 다시 묻지 않음 — 연결 화면에 넣은 값이 설정 탭
#          GEMINI_API_KEY로 따라가고(설치 때 기록, 저장할 때 이미 만든 시트에도 밀어 넣음),
#          [AI 출결 입력 켜기]는 감지기만 만든다 ·
#          월 시트 1행을 A열 이름표 + B~K열 한 칸으로 합친 입력칸으로 다시 만들고
#          1행에 물려받은 진한 파랑과 N~P열 색을 없앰 ·
#          AI가 넣은 줄을 초록으로 칠하지 않고 M열 `AI 입력`에 글자로 표시 —
#          배경은 날짜 줄무늬가 쓰는 자리라 덮으면 날짜 덩어리가 쪼개져 보였다
#          (스크립트 5.10.0)
# v1.8: 업데이트가 설치 마법사 없이 돌고 끝나면 저절로 다시 열림 ·
#       새 버전이 나오면 켤 때 묻고, 쓰는 중에는 오른쪽 아래 알림으로만 알림 ·
#       두 실행 파일과 바로가기에 같은 이름표를 붙여 알림 아이콘이 늘 파란 V로 나옴 ·
#       버전을 두 자리로 (1.7.14는 1.7.5보다 최신인지 사람이 헷갈렸다)
# v2.4: 공개 현장시험판 — 설치 폴더의 Google 도구 실행 연결 복구·출결 Sheet 통합과 반복 준비/저장 안전장치·업데이트 설정 보존 확인 강화
# v2.5: 첨부 쪽지 연속 접수·첨부 이름 인식 보강·우하단 진행 상태창 통일
# v2.6: 출결 기간 입력을 수업일별로 안전하게 나눔·Brity 처리 기록 전체 보존과 열 개씩 보기
# v2.7: Brity 기록에서 원본 메시지와 첨부파일 일정 연결 결과를 확인하고 등록 시각을 보존
# v2.8: Brity 메시지 원문과 판단 근거를 메시지별 파일로 남겨 과거 등록분을 되짚을 수 있게 함
# v2.9: 같은 이름의 출결 자료를 새 정본 하나로 안전하게 합치고 현재 연결·AI 입력 연결을 고정 ·
#       자동 업데이트 실패 때 공식 GitHub Release 직접 설치 안내를 문장 전체 링크로 제공
# v3.0: Brity 재시도 성공 기록을 최종 결과로 합치고 Calendar 첨부파일을 짧은 한 주소로 안전하게 연결 ·
#       VirtualBox 기반 깨끗한 Windows 촬영 안내 추가
# v3.1: Brity 첨부 이름·중복 목록·등록 시각 정리와 안전한 재시도 ·
#       공개 설치본은 출결 연결을 준비 중으로 표시하고 비공개 출결 시험본은 기존 화면 유지 ·
#       업데이트 때 새 판에 없는 옛 내부 부품과 작업용 화면 시안을 정리
# v3.3: 안정적인 3.1 연결 화면으로 복원 · 바꾼 설정만 저장 · 출결 목록 빠른 열기와 닫기 ·
#       표준 설치판의 출결 기능 유지 · 옛 설치 파일을 사용자 자료와 분리해 안전하게 정리
# v3.4: 처음 설정 한 번에 AI 출결 연결까지 마침 · 학생명단을 번호·이름·이메일 3칸으로 단순화 ·
#       Google 로그인 성공 화면의 중복 안내를 계정 확인 카드 하나로 정리 · 자동 분석 쪽지를 발송 대기로 적재 ·
#       AI 출결 행의 첨부 상태를 미제출로 시작하고 Google Tasks 메모의 내부 표식을 제거
# v3.5: 출결 정렬 뒤 같은 날짜끼리 회색·흰색 줄무늬를 다시 칠함 ·
#       출결 기능 갱신 때 기존 학생명단 이메일을 D열에서 C열로 옮기고 학생 선택 목록을 다시 연결
# v3.6: 출결 자료를 바꿔도 기존 기록과 학급 Chat 연결을 안전하게 이어받음 ·
#       Google·Brity·설정 작업이 중간에 끊겨도 확인한 단계부터 중복 없이 다시 이어감
# v3.7: Google 로그인 문제를 설정·연결에 함께 알리고 로그인 뒤 하던 화면으로 돌아감 ·
#       학급 Chat은 실제 방 이름만 고르게 하며, 기존 출석부의 학생 선택·발송 대기 상태를 바로잡음
# v3.8: 연결 화면에 처음 들어갈 때 Google Chat 준비 전체를 최대 세 번 다시 확인해 ·
#       실제 학급 방 목록을 표시하고, 마지막 실패 뒤에는 불러오는 중 화면을 끝냄
# v3.9: 출결 AI 입력이 날짜 생략·오늘·빈칸·기존 줄 고치기를 처리(Apps Script 5.13.0) ·
#       문제 화면을 지금 할 수 있는 일 안내로 바꾸고 개발자에게 자동 보고 ·
#       프로그램 밖에서 바뀐 출결 기능은 한 번에 알리고, 회수한 초안 출석부는 정식 업데이트로 이어감
# v4.0: Google 로그인·Calendar·Tasks·Chat·출석부 연결에서 잠깐의 통신 실패를 로그아웃이나 출결 문제로
#       잘못 알리던 여덟 가지 고침(토큰 거부와 확인 실패 구분·3분 감시·90초 제한·홈 점검 환경·
#       시트 읽기 세 번·발송 서버 재확인·Apps Script API 안내·로그인 뒤 연결 화면 복귀) ·
#       출석부 설정 탭 연결값이 비면 다시 읽지 않고 할 일 세 가지만 안내
# v4.1: Resume explicitly rejected Google setup writes after permission repair,
# opening the verified school account and preserving completed attendance resources.
# v4.2: Match action button heights, clarify setup sections and roster readiness,
# and name the class-space creation action consistently.
# v4.4: Choose an existing attendance workbook and recover explicit roster saves
# without repeating uncertain writes or changing the verified connection flow.
# v4.7: AI attendance input resolves roster names, report column shown, sheet sort menus,
# one refresh button per window, fewer stuck checking states, safe update over a running app.
# v4.8: in-app update retries the download once another way when GitHub does not answer,
# clearer update failure notices, error report footer, grouped workbook picker, Release address.
# v4.9: a finished account signing back in reuses its own saved settings, the logout notice
# says so, and tests can no longer close or start the real helper.
# v5.0: guide links are named 방법 안내 and shown in the connection window too, the roster
# guide and [명단 수정] are gone, and roster link/room list wait for a running attendance task.
# v5.01: in-app update reads version.json and the Setup with Windows curl.exe first and falls back
# to Python HTTPS (UPD-04); from 5.0 the minor part is always two digits (5.01, 5.02 ...).
# v5.02: sheet dashboard (출결·메신저 대시보드) in the workbook menu, AI input fixes, Chat send
# rejection is settled and named, Brity attachment names read from the row labels; Apps Script 5.13.14.
# v5.03: completed desktop/login/window fixes and exact deployed Chat manifest formatting;
# student Chat automatic attendance remains an opt-in field-test feature, not field-verified.
# v5.04: Sheet attendance dialog fits the available screen and loads real Pretendard webfonts.
# v5.05: per-teacher Gemini key with Flash-Lite/3.6/3.8 picker for messenger analysis (AI-KEY-02/03).
# v5.06: attendance on the Teacher Manager server (no Sheet, Apps Script or gws), server Google sign-in,
# student absence-report link, AI tab removed (P6-RULES-01).
# v5.07: student DM intake dropped (Q-L12), 학생 출결신고 and 미제출 서류 독려 tabs.
# v5.08: note merge, per-note Google Drive folder, [다시 분석], office-program-first attachment reading,
# AI CLI choice, voice-typing microphone, grouped send log; signed-out sign-in sends no account hint.
# v5.09: registered text opens in a window, hotkey follows the account, Google links open in the signed-in
# account, same-day same-title events get their own keys, AI-written refusal reasons, signed-out card.
# v5.10: the AI writes the summary card and a second request checks it (OUTLINE-WRITE-01), bullet levels,
# structured Calendar descriptions and Tasks notes (8,192 cap), no "processed on another computer" line.
# v5.11: signing in again with the same account reads the profile and the notes board again, the sign-out
# card signs in on Home without opening settings, Google-style sign-in button, no log-out-all-other-PCs button.
# v5.12: 출결 신고서 opens in its own Google Docs window (full editor), compact 신고서 page, the 도우미 note
# title heads its first card, note body centred between menu and list, thin scrollbars, one row per PC.
# v5.13: record sheet [+] popup, right-click date change and drag to another day, 개인 구독 중인 AI 연결,
# admin key [키 확인], goedu.kr sign-in only, smaller home cards, link popup, AI-off keeps notes, WebView cache.
# v5.14: school timetable, cover and swap workflow, exam planning and message review.
# v5.15: introduce the school administrator role before collecting project keys.
# v5.16: assign teachers to the public NEIS schedule in a separate working copy.
# v5.17: introduction popups as videos, the 도우미 board, 학부모 알림장, AI 연결 and the tablet pages; public Latest.
# v5.18: the 나이스 row opens its introduction popup where NEIS auto input is off; public Latest.
# v5.19: NEIS table read in full, results in popups, roster 학적 kinds and 변동일; public Latest.
APP_VERSION = "5.19"

BRANDING = {
    "name": "Teacher Manager",
    "tagline": "경기도 선생님을 위한 구글 업무 자동화",
    "credit": "만든 사람: 부천 중원고등학교 교사 김대은",
    "publisher": "Big-Silver EDU LAB",
    "website": "https://big-silver.xyz/teacher-google-automation",
}
