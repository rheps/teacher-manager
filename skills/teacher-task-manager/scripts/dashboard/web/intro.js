/* INTRO-VIDEO-01 (owner 2026-12-18 「팝업 내용 수정했어. … 이 내용이 다 들어갈 수 있게 영상 다시만들어줘.」): what the introduction
   popup of a menu shows: the owner's title, the menu's video and the owner's sentences, word for word as the owner wrote them
   (the owner's Google Doc of 2026-12-18). Text between ** and ** is bold in that document and is drawn as <strong>.
   The popups themselves (when they open, their buttons) are attendance.js (App, IntroDialog) for 출결관리, the 도우미 and
   학부모 알림장, and app.js (setupIntro*) for 기본 설정; the style is intro.css. Nothing here is ever user or server text.

   window.TMIntro:
     tabs          the popups: 기본 설정 ai · hotkeyout · behavior · school, 출결관리 rec · rep · mkrep · neis,
                   도우미 board · merge, 학부모 알림장 lnk (bridge.py _INTRO_TABS has the same ids)
     has(id)       whether the id has a popup
     title(id)     the popup's title ('' for an id without one)
     lines(id)     the sentences, one array of parts a line: [{ text, strong }], or null for an id without a popup
     video(id)     the address of the video, intro-video/<id>.mp4 next to this file (web/ in the Windows app, pc/ on the
                   tablet page, with this file's ?v= stamp so a new build is fetched again)
*/
(function () {
  "use strict";
  // The owner's titles and sentences (2026-12-18), unchanged: spacing, 「Teacher manager」 and the ** marks as written.
  const POPUPS = {
    ai: { title: "AI 연결",
      lines: ["**Google AI Studio**에서 받은 **Gemini API 키**를 붙여넣고 [저장]을 누르세요.",
        "그 이후부터 Teacher manager 앱의 AI 기능을 사용할 수 있습니다.",
        "API 키가 없거나 API 키가 무엇인지 모르겠다면 **[API 키 자동으로 받기] **버튼을 누르세요."] },
    hotkeyout: { title: "메신저 내 단축키 입력 후 생성",
      lines: ["Brity messenger에서 **단축키**를 눌렀을 때 쪽지의 내용을 요약 정리합니다.",
        "이후 **Google Workspace** 중 자신이 선택한 **Calendar, Tasks **와 같은 서비스에",
        "쪽지에서 안내한 나의 업무를 공강시간에 맞춰 일정등록 합니다.",
        "다만, 선생님이 원치 않는 구글 서비스는 체크박스를 해제하여 사용하지 않습니다."] },
    behavior: { title: "윈도우에서 동작 · 단축키 설정",
      lines: ["Brity messenger에서 Calendar·Tasks로 등록할 때 사용할 **단축키**를 설정합니다.",
        "[다른 조합 직접 누르기]를 누르면 원하는 단축키 조합을 바꿀 수 있습니다.",
        "Windows 에서 Teacher manager 앱을 어떻게 동작하게 할지 결정합니다."] },
    school: { title: "학교 관리자 신청",
      lines: ["학교 관리자를 신청하면 Teacher Manager 개발 운영자가 선생님의 성함, 학교명, goedu.kr 계정 여부를 확인해요.",
        "확인이 끝나면 Brity messenger로 신청 확인 메시지를 보내드려요.",
        "**학교 선생님들이 Teacher Manager의 「수업 시간표 관리」와 같은 기능을 사용하려면 학교 관리자가 꼭 지정되어야 해요.**"] },
    rec: { title: "월별 출결 현황 기록 시트",
      lines: ["선생님이 **소리 내어 학생 출결을 말하면** AI가 알아듣고 기록합니다.",
        "월별 출결 현황 기록 시트에 **수기로 입력하지 않아도 **쉽게 기록할 수 있습니다.",
        "**교사 스마트폰 앱**에서의 음성인식이 사용하기 더 쉽고, 작동 성능이 우수합니다.",
        "앱을 설치하여 사용해보세요."] },
    rep: { title: "스마트폰 앱으로 출결 신고",
      lines: ["선생님이 학생과 학부모에게** 출결 신고 앱 설치 링크**를 보냅니다.",
        "학생이나 학부모는 링크를 통해 **학생·학부모 전용 스마트폰 앱**을 설치하고 출결을 신고합니다.",
        "AI가 서버에 올라온 신고 내용을 읽고 **교사의 월별 출결 현황 기록 시트에 자동으로 입력**합니다."] },
    mkrep: { title: "출결 신고서 만들기",
      lines: ["출결 기록에 있는 번호, 이름, 날짜, 사유를 정해진 **신고서 양식의 빈칸에 자동으로 채웁니다.**",
        "완성된 신고서는** Google Docs** 문서로 열리고, **교사가 직접 편집하고 인쇄**할 수 있습니다."] },
    neis: { title: "월별 출결 나이스 자동 입력",
      lines: ["이곳의 [**자동 입력**] 버튼을 누르면 브라우저 팝업 창이 뜹니다.",
        "선생님은 교사 인증서를 통해 선생님이 **나이스에 직접 로그인**합니다.",
        "Teacher Manager는 **로그인 완료를 자동 감지**한 후,",
        "앱의 월별 출결 현황 기록 시트 내용을 **나이스에 자동으로 입력하고 저장**합니다.",
        "저장까지 마친 출결은 월별 출결 현황 기록 시트의 「나이스」 칸에 「입력」으로 표시됩니다."] },
    board: { title: "경기도교육청 Brity messenger 도우미",
      lines: ["Brity messenger에서 단축키를 누르면 열어 둔 쪽지가 Teacher Manager에 정리되어 들어옵니다.",
        "Brity messenger와 달리 여기서는 쪽지를 **인쇄**하고 **링크**도 클릭 한번으로 열 수 있습니다.",
        "AI가 **쪽지 내용**과 **첨부파일**을 함께 읽고,",
        "한눈에 알아볼 수 있게 모든 내용을 **개조식으로 구조화**해 정리합니다.",
        "공강 시간에 맞춰 선생님의 **Google Calendar, Tasks**에 업무를 등록합니다."] },
    merge: { title: "관련 메시지 통합",
      lines: ["쪽지가 온 뒤에 그 내용을 고치는 수정 쪽지나 부족한 내용을 채우는 보충 쪽지가 또 오는 경우가 많습니다.",
        "그러면 비슷한 쪽지가 여러 개 쌓이거나, 따로 봐서는 무슨 내용인지 알 수 없는 쪽지가 생깁니다.",
        "이렇게 서로 이어지는 쪽지를 골라 [관련 메시지 통합]을 누르면, 내용을 모두 담은 쪽지 하나로 합쳐집니다."] },
    lnk: { title: "학생·학부모 출결 신고 앱 링크 발송",
      lines: ["QR 코드나 생성한 링크를 학생·학부모의 휴대폰으로 전송하세요.",
        "스마트폰에서 링크를 열면 Teacher Manager와 연동된 학생·학부모 앱이 설치됩니다."] },
  };
  const own = id => Object.prototype.hasOwnProperty.call(POPUPS, id);
  // "a **b** c" -> a, <strong>b</strong>, c: the pieces between two ** are bold.
  const parts = line => String(line).split("**").map((text, i) => ({ text, strong: i % 2 === 1 })).filter(part => part.text);
  const self = document.currentScript && document.currentScript.src ? new URL(document.currentScript.src) : null;
  const base = self ? new URL("intro-video/", self).href : "intro-video/";
  const stamp = self ? self.search : "";
  window.TMIntro = Object.freeze({
    tabs: Object.freeze(Object.keys(POPUPS)),
    has: id => own(id),
    title: id => (own(id) ? POPUPS[id].title : ""),
    lines: id => (own(id) ? POPUPS[id].lines.map(parts) : null),
    video: id => base + encodeURIComponent(id) + ".mp4" + stamp,
  });
})();
