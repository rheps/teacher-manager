/* PHONE-STAGES-01 (design §9, owner 2026-12-09): the two Home cards (HOME-CARDS-01, HOME-SLIDES-01, LEFT-MENU-02), moved
   unchanged from app.js so the PC's Home and the teacher phone app's home show the same cards and the owner's sentences.
   Loaded before app.js. The phone's copy (services/central-chat-sender/public/teacher/shared/) is made by
   scripts/sync_phone_shared.py and is never edited by hand: change this file and run the script. */
// HOME-CARD-SIZE-01 (owner 2026-12-11): the cards' names are 「담임 출결 관리」 (「출결 관리 말고 담임 띄고 출결 띄고 관리」) and
// 「Brity messenger 도우미」 (「경기도교육청 빼자」). The windows keep their own names.
// HOME-THREE-01 (owner 2026-12-12 「이름을 이렇게 하자: 수업 시간표 관리」, 「수업 시간표 관리 요거를 눌렀을 때는 아직 준비 중이다라고만
// 뜨게 해」, 「윈도우 앱에서도 넣자」, then 「a안으로 가자」; mockup prototype-2026-12-12-home-three-cards.html A): a third card,
// 수업 시간표 관리, for school features still to be built. `soon` marks a card with no window yet: Home shows 「준비 중」 where the
// other cards have the new-window mark, and a press only shows `soon` as the toast. The five slides name the menus of the
// owner's screenshot of a school timetable web app; their sentences are the mockup's (English draft, Papago, polish).
window.TMHomeCards = Object.freeze([
  { window: "att", title: "담임 출결 관리", icon: "calendar-check", rows: [
    ["mic", "말로 입력", "사용자가 학생의 출결상황을 말하면 AI가 인식하여 월별 출결 현황 시트에 입력합니다."],
    ["type", "무형식의 자유로운 문장으로 입력", "형식 없이 자유롭게 문장으로 적으면 AI가 인식하여 월별 출결 현황 시트에 입력합니다."],
    ["phone", "스마트폰 앱으로 출결 신고", "학생·학부모가 Teacher Manager 자체 스마트폰 앱으로 출결을 신고하면 AI가 인식하여 월별 출결 현황 시트에 자동으로 입력합니다."],
    ["bell", "신고서·첨부서류 독려 문자 발송", "출결 신고서 및 증빙 서류를 내지 않은 학생이 다음 날 챙겨 올 수 있도록 Google Chat으로 알립니다."],
    ["file", "출결 신고서 만들기", "출결 기록에 맞춰 신고서를 자동으로 만듭니다."]] },
  { window: "notes", title: "Brity messenger 도우미", icon: "mail", rows: [
    ["keyboard", "단축키 한 번으로 AI 요약정리", "단축키를 한 번 누르면 AI가 쪽지와 첨부파일을 한꺼번에 요약 정리합니다."],
    ["calendar-plus", "일정·할 일 등록", "업무에 소비될 시간을 예측하여 선생님의 공강시간에 업무 일정을 배치합니다."],
    ["users", "학생·학부모 알림장 발송", "AI가 알림장을 자동으로 작성하고 Google Chat으로 보냅니다."],
    ["drive", "Google Drive 저장", "쪽지·요약정리·첨부파일이 모두 Google Drive에 저장되어 휴대폰에서도 보고, 내 일정에 따라 확인할 수 있습니다."],
    ["printer", "인쇄", "Brity 메신저에서 지원하지 않는 인쇄를 합니다. 원문 및 첨부파일을 요약한 정리본도 됩니다."]] },
  { window: "tt", title: "수업 시간표 관리", icon: "timetable", soon: "수업 시간표 관리는 아직 준비 중이에요.", rows: [
    ["timetable", "주간 시간표", "이번 주 시간표를 학급별·교사별·교실별로 봅니다."],
    ["swap", "수업 변경", "수업을 맞바꾸거나 옮기고, 기다리고 있는 변경 요청을 처리합니다."],
    ["send", "저장·공개", "시간표를 검토한 뒤 공개해서 모든 교사가 같은 판을 보게 합니다."],
    ["bell", "교사 알림", "수업이 바뀌면 교사에게 알립니다."],
    ["clipboard", "시험감독 배정", "시험을 감독할 교사를 정합니다."]] },
]);
