/* SCHOOL-ADMIN-01..09 (owner 2026-12-11): the 기본 설정 rows 「우리 학교 관리자」, 「불편한 점 보내기」 and 「총괄 관리자」, the
   school picker of 내 정보 and their popups, as drawn in prototype-2026-12-11-school-admin.html (sixth version). Build plan:
   docs/superpowers/plans/2026-12-11-school-admin-build.en.md.

   Shown only while /v1/me says schoolFeatures (the server's SCHOOL_FEATURES switch). Every read is one data_call when a
   screen opens or on the window's ↻; nothing polls. Writes are sent once: a lost answer is not sent again, the screen
   reads the current state instead (C7). Keys go to the server inside one request body and never come back; a saved key's
   box shows AI_KEY_SAVED_MASK (app.js), which is not the key.

   Loaded after app.js: it uses app.js's top-level helpers (call, esc, badge, showToast, bindActions, moreMenuHtml,
   fieldInner, render, S, ...). Popups sit on document.body and handle their own clicks, as aiKeyRemoveAsk does, so a
   repaint under them cannot remove them. */
(function () {
  "use strict";
  // Lines that went English -> Papago -> edit with the mockups (.superpowers/korean-quality/2026-12-11-school-admin-*).
  // Sample names and numbers in them are replaced with the real ones (fill()).
  const T = {
    menuSchool: "우리 학교 관리자", menuFeedback: "불편한 점 보내기", menuOwner: "총괄 관리자",
    pickPh: "눌러서 고르거나 학교 이름 일부를 입력하세요", pickAll: "경기도 학교 2,682곳 · 가나다순",
    pickFound: "「청람」이 들어간 학교 3곳", pickHint: "경기도의 모든 학교 목록에서 골라 주세요. 목록은 매주 나이스 학교 정보에서 새로 받아요.",
    pickNone: "이 이름으로 찾은 학교가 없어요.", moveBlock: "학교 관리자는 학교를 바꾸기 전에 다른 선생님에게 학교 관리자를 넘겨야 해요.",
    meAccount: "내 계정", meSchool: "고른 학교", meSchoolHint: "내 정보에서 바꿀 수 있어요.",
    counts: "학교 관리자 있음 · 등록된 선생님 38명", countsNone: "학교 관리자 없음 · 등록된 선생님 0명",
    bWait: "승인 기다리는 중", pending: "12월 11일에 신청했어요. 총괄 관리자의 승인을 기다리는 중이에요.",
    applyBtn: "학교 관리자 신청", notApproved: "승인하지 않음", refused: "총괄 관리자가 신청을 승인하지 않았어요.",
    bConfirm: "확인 기다리는 중", pendingConfirm: "12월 11일에 신청했어요. 지금 학교 관리자가 바뀌는 게 맞는지 확인하기를 기다리는 중이에요.",
    replaceNote: "이 학교에는 학교 관리자가 이미 있어요. 지금 학교 관리자가 바뀌는 게 맞다고 확인하고 총괄 관리자가 신청을 승인하면, 선생님이 대신 학교 관리자가 돼요.",
    applyGuide: "학교 관리자 신청 안내",
    applyVerify: "Teacher Manager 개발·운영자가 선생님의 성함과 학교명, goedu.kr 계정 보유 여부를 확인한 뒤 Brity messenger로 신청 확인 메시지를 보내 드려요.",
    applyUse: "선생님들이 Teacher Manager의 수업 시간표 관리 같은 기능을 원활하게 쓰려면 학교 관리자 선정이 필수예요.",
    applyKeys: "학교 관리자는 구글 AI Studio에서 서로 다른 두 프로젝트의 API 키를 하나씩 발급받아, 다음 화면에 두 키를 모두 입력해 주세요.",
    applyArt: "학교에서 관리자 신청을 보내면 Teacher Manager 개발·운영자가 확인해요. 신청을 승인하면 선생님이 학교 관리자가 돼요.",
    applyOperator: "개발·운영자",
    applySchool: "학교",
    applyFirst: "첫 번째 프로젝트",
    applySecond: "두 번째 프로젝트",
    applyBack: "안내 다시 보기",
    applyOk: "신청",
    keyA: "첨부파일 포함 내용 요약정리 · 학생·학부모 알림장 발송", keyB: "등록내역 Calendar · Tasks",
    keyPaste: "붙여넣기", keyOpen: "AI Studio 열기", keySaved: "저장됨", keyNone: "키 없음", keyNoneSub: "저장된 키가 없어요",
    keySave: "저장", keyTitle: "쪽지 AI 키",
    keyIntro: "우리 학교 선생님들의 쪽지 요약정리와 등록은 이 두 키로 Gemini에 보내요. Gemini 무료 한도는 키 단위가 아니라 프로젝트 단위로 정해져요. 그래서 두 키는 서로 다른 Google AI Studio 프로젝트에서 받아야 해요. 키를 바꾸려면 새 키를 붙여 넣고 [저장]을 눌러 주세요.",
    keyHow: "Google AI Studio에서 [Create API key]를 눌러 새 프로젝트를 만든 뒤, 키를 복사해 아래 칸에 붙여 넣어 주세요.",

    adminMe: "나", giveWait: "이예시 선생님이 아직 받지 않았어요", giveCancel: "넘기기 취소", giveBtn: "학교 관리자 넘기기", admins: "학교 관리자",
    notice: "우리 학교를 골랐지만 아직 등록되지 않은 선생님이 1명 있어요.", view: "보기", movedOut: "12월 10일에 새솔중학교를 골랐어요",
    remove: "우리 학교에서 빼기", addBtn: "선생님 추가", teachers: "우리 학교 선생님", colName: "이름", colAccount: "계정",
    colAdded: "추가한 때", colBy: "추가한 사람", dIntro: "이 목록에 등록된 선생님만 청람고등학교 선생님으로 인정돼요.",
    colGoedu: "goedu.kr 계정", addTitle: "추가할 선생님",
    addNote: "한 줄에 선생님 한 명씩 이름과 goedu.kr 계정을 입력해 주세요. 엑셀에서 두 열을 복사해 붙여 넣어도 돼요.",
    rowBad: "3번째 줄: goedu.kr 계정만 추가할 수 있어요.", rowOnlyGoedu: "goedu.kr 계정만 추가할 수 있어요.", add: "추가",
    added: "선생님 12명을 추가했어요.", chose: "우리 학교를 고른 선생님", choseNote: "내 정보에서 청람고등학교를 골랐지만 아직 등록되지 않은 선생님이에요.",
    colChose: "고른 때", close: "닫기",
    giveNote: "학교 관리자를 넘겨받을 선생님을 골라 주세요. 그 선생님이 쪽지 AI 키 두 개를 넣고 [받기]를 누르면 학교 관리자가 바뀌어요.",
    giveOk: "넘기기", takeNotice: "청람고등학교 학교 관리자가 선생님에게 학교 관리자를 넘기려고 해요.", takeTitle: "학교 관리자 받기",
    takeNote: "학교 관리자가 되려면 쪽지 AI 키 두 개를 넣어 주세요. 두 키는 서로 다른 Google AI Studio 프로젝트에서 받아 주세요.",
    takeNo: "받지 않기", takeOk: "받기",
    askNotice: "문하늘 선생님이 청람고등학교 학교 관리자를 신청했어요. 바뀌는 게 맞는지 확인해 주세요.",
    askTitle: "학교 관리자가 바뀌는 게 맞나요?",
    askBody: "문하늘 선생님이 청람고등학교 학교 관리자를 신청했어요. 확인하면 총괄 관리자가 승인할지 정해요. 승인되면 문하늘 선생님이 학교 관리자가 되고, 선생님은 이 학교의 일반 선생님이 돼요. 지금 저장된 학교 쪽지 AI 키 두 개는 서버에서 지워져요.",
    askNote: "바뀌는 게 맞지 않으면 [아니에요]를 눌러 주세요. 총괄 관리자가 선생님의 답을 봐요.",
    askLater: "나중에", askNo: "아니에요", askOk: "맞아요",
    ownWait: "지금 학교 관리자 확인 기다리는 중", ownOk: "지금 학교 관리자가 확인함", ownNo: "지금 학교 관리자가 아니라고 답함",
    ownOff: "지금 학교 관리자가 바뀌는 게 맞다고 확인하면 승인할 수 있어요.", keysOk: "키 2개 Google 확인됨", current: "지금 학교 관리자: 최예시",
    fbIntro: "보낸 글은 총괄 관리자만 봐요. 다른 선생님에게는 보이지 않아요.", fbPh: "불편한 점이나 바뀌었으면 하는 점을 적어 주세요.",
    fbSend: "보내기", fbSent: "보낸 글", fbSeen: "확인함", fbNotSeen: "확인 전",
    eList: "경기도 학교 2,682곳 · 12월 8일 나이스에서 받음", eFb: "선생님이 보낸 불편한 점", eFbCheck: "확인 표시",
    eColFrom: "보낸 사람", eColSent: "보낸 때", eColText: "보낸 글", eColSchool: "학교", eColWho: "신청자", eColWhen: "신청한 때",
    eApprove: "승인", eRefuse: "승인하지 않기", eApproved: "승인함", appsTitle: "학교 관리자 신청", waitingSub: "기다리는 신청 2건",
    countTip: "기다리는 신청 2건 · 확인 전 불편한 점 1건",
    ownerSentence: "새로 전입한 학교의 학교관리자에게 변경 신청을 요청했습니다.",   // owner's words, verbatim (SCHOOL-ADMIN-02 ④)
  };
  // New lines of the built screens (.superpowers/korean-quality/2026-12-11-school-admin-v8).
  const N = {
    readFail: "서버가 학교 정보를 읽지 못했어요. 창 위쪽 ↻를 눌러 다시 읽어 주세요.",
    dirEmpty: "경기도 학교 목록을 아직 받지 않았어요.",
    noChoice: "아직 고른 학교가 없어요. 내 정보의 학교 이름에서 학교를 골라 주세요.",
    applyWaiting: "신청이 이미 기다리는 중이라 지금은 다시 신청할 수 없어요.",
    notChosen: "먼저 내 정보에서 이 학교를 고른 뒤 신청해 주세요.",
    keysSame: "두 키가 같아요. 칸마다 서로 다른 Google AI Studio 프로젝트의 키를 넣어 주세요.",
    handoverGone: "지금은 선생님에게 학교 관리자를 넘기는 중이 아니에요.",
    appGone: "이미 처리한 신청이에요.", adminChanged: "이 신청 뒤에 학교 관리자가 바뀌어서 승인할 수 없어요.",
    removeSelf: "나 자신은 뺄 수 없어요. 먼저 학교 관리자를 넘겨 주세요.", notRegistered: "우리 학교에 등록된 선생님만 고를 수 있어요.",
    rowBadEmail: "이메일 주소가 아니에요.", rowNoName: "이름을 입력해 주세요.",
    rowAdminElsewhere: "다른 학교의 학교 관리자라서 이 계정은 추가할 수 없어요.",
    rowMemberElsewhere: "다른 학교에 등록된 선생님이에요. 그 선생님이 먼저 내 정보에서 우리 학교를 골라야 해요.",   // v9
    teachersNone: "아직 등록된 선생님이 없어요.", removeAsk: "정하늘 선생님을 우리 학교 선생님 목록에서 뺄까요?", removeOk: "빼기",
    fbSentToast: "보냈어요", fbNone: "아직 보낸 글이 없어요.", fbEmpty: "먼저 글을 적어 주세요.", fbTooLong: "2,000자 이내로 적어 주세요.",
    appsNone: "신청이 없어요.", ownerFbNone: "아직 선생님이 보낸 글이 없어요.", reload: "학교 목록 다시 받기",
    neisMissing: "서버에 나이스 키가 설정되지 않아 목록을 받을 수 없어요.",
    neisIncomplete: "나이스에서 목록을 다 받지 못해 아무것도 저장하지 않았어요. 잠시 뒤 다시 해 주세요.",
    listNone: "학교 목록을 아직 받지 않았어요.", loaded: "학교 2,682곳을 받았어요",
    keyRefused: "Google이 받지 않음",
    keyRefusedSub: "Google이 이 키를 더 이상 받지 않아, 우리 학교 선생님들은 지금 이 일에 총괄 관리자의 키를 써요. 새 키를 붙여 넣고 [저장]을 눌러 주세요.",
    unconfirmed: "처리됐는지 확인하지 못했어요. 지금 상태를 다시 읽었어요.",
    applied: "신청했어요", handed: "학교 관리자 넘기기를 요청했어요", taken: "이제 선생님이 학교 관리자예요",
    declined: "학교 관리자를 받지 않았어요", answered: "답을 보냈어요", approved: "승인했어요", refusedToast: "승인하지 않았어요",
    handCancelled: "넘기기를 취소했어요", checkingKeys: "Google에 두 키를 확인하는 중이에요…",
    noOther: "학교 관리자를 넘겨받을 수 있는 등록된 선생님이 없어요.", chooseFail: "학교 선택을 저장하지 못했어요. 잠시 뒤 다시 해 주세요.",
    trialOnly: "시범 운영 기간에는 지정된 학교에만 학교 관리자를 지정할 수 있어요.", duplicate: "같은 계정이 여러 번 입력됐어요. 이 계정은 한 줄만 남겨 주세요.", unknown: "결과를 확인하지 못했어요. 다시 시도하기 전에 선생님 명단을 확인해 주세요.",
    unsent: "아직 보내지 않은 줄이에요.", updated: "선생님 {count}명의 이름을 수정했어요.", discard: "창을 닫으면 입력한 {count}줄이 사라져요.",
    readAgain: "다시 읽기", pickFailed: "학교 목록을 읽지 못했어요.", pickKept: "기존 학교 정보는 그대로 유지돼요.",
  };
  // SCHOOL-ADMIN-11/12 lines: mockup v7 (Papago'd there) and .superpowers/korean-quality/2026-12-11-school-admin-12.
  const M = {
    modeTitle: "학교 기능", modeOff: "끄기", modeTrial: "시범기간(지정 학교만)", modeOn: "모두 켜기",
    modeOffDesc: "끄기: 어느 선생님에게도 학교 기능이 보이지 않아요. 모든 선생님이 총괄 관리자의 쪽지 AI 키 두 개를 써요.",
    modeTrialDesc: "시범기간: 내 계정에만 학교 기능이 보여요. 지정된 학교에 등록된 선생님만 그 학교의 쪽지 AI 키를 쓰고, 다른 선생님은 모두 총괄 관리자의 키를 써요.",
    modeOnDesc: "모두 켜기: 모든 선생님의 기본 설정에 「우리 학교 관리자」와 「불편한 점 보내기」 두 줄이 새로 보여요. 학교 관리자가 없는 학교는 메신저 도우미의 AI 기능을 쓸 수 없게 돼요.",
    modeOnLater: "시범기간이 끝나면 켤 수 있어요.", forcedOff: "서버에서 학교 기능을 꺼 두어 여기서는 바꿀 수 없어요.",
    modeSaved: "학교 기능 설정을 바꿨어요",
    admins: "학교 관리자가 있는 학교", adminsCount: "2곳", colAdmin: "학교 관리자", colSince: "승인한 때",
    adminsNone: "아직 학교 관리자가 있는 학교가 없어요.", revoke: "학교 관리자 승인 취소",
    revokeTitle: "학교 관리자 승인을 취소할까요?",
    revokeBody: "최예시 선생님은 청람고등학교의 일반 선생님이 돼요. 학교 쪽지 AI 키 두 개는 서버에서 지워져요.",
    revokeTrial: "시범기간에는 이 학교 선생님들이 총괄 관리자의 키를 써요.",
    revokeAfter: "시범기간이 끝나면, 새 학교 관리자가 승인될 때까지 이 학교 선생님들은 메신저 도우미의 AI 기능(요약정리, Calendar · Tasks 등록)을 쓸 수 없어요.",
    revokeNext: "승인을 취소하면 이 학교에 들어오는 새 신청은 최예시 선생님에게 묻지 않고 승인할 수 있어요.",
    revokeOk: "승인 취소", revoked: "학교 관리자 승인을 취소했어요", sameSchool: "이 학교 신청 2건",
    noAdd: "추가하지 않기", dismissed: "알림에서 뺐어요",
    declinedTitle: "이예시 선생님이 학교 관리자를 받지 않았어요",
    declinedBody: "다른 선생님을 지정할까요, 아니면 이예시 선생님에게 다시 보낼까요?",
    other: "다른 선생님 지정", again: "다시 보내기",
    hands: "학교 관리자 넘기기", colFromTo: "누구에게서 누구에게", colHandAt: "넘긴 때", handsNone: "아직 넘기기가 없어요.",
    hWaiting: "받기를 기다리는 중", hDeclined: "받지 않음", hTaken: "받음", hCancelled: "넘기기 취소됨",
    hWithdrawn: "선생님이 학교 목록에서 빠져 거둬짐",
  };
  const KEY_ROWS = [{ purpose: "summary", name: T.keyA }, { purpose: "register", name: T.keyB }];
  const STUDIO = "https://aistudio.google.com/api-keys";
  const PAGE = 10;

  const shortOffice = office => String(office || "").replace(/^경기도/, "").replace(/교육지원청$/, "");
  const fill = (text, pairs) => Object.entries(pairs).reduce((out, [from, to]) => out.split(from).join(String(to)), text);
  const day = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const dayTime = iso => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : `${day(iso)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const hm = d => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const teacherName = () => String((S.draft?.profile || S.profileCache || {})["선생님이름"] || "").trim();
  const refusals = code => ({
    SCHOOL_APPLY_WAITING: N.applyWaiting, SCHOOL_NOT_CHOSEN: N.notChosen, SCHOOL_KEYS_SAME: N.keysSame,
    SCHOOL_HANDOVER_GONE: N.handoverGone, SCHOOL_APPLICATION_GONE: N.appGone, SCHOOL_ADMIN_CHANGED: N.adminChanged,
    SCHOOL_NEEDS_CURRENT_ADMIN: T.ownOff, SCHOOL_REMOVE_SELF: N.removeSelf, SCHOOL_TEACHER_NOT_REGISTERED: N.notRegistered,
    SCHOOL_ADMIN_HAND_OVER_FIRST: T.moveBlock, SCHOOL_DIRECTORY_EMPTY: N.dirEmpty, NEIS_KEY_MISSING: N.neisMissing,
    NEIS_READ_INCOMPLETE: N.neisIncomplete, FEEDBACK_EMPTY: N.fbEmpty, FEEDBACK_TOO_LONG: N.fbTooLong,
    SCHOOL_UNREADABLE: N.readFail, SCHOOL_MODE_NOT_READY: M.modeOnLater, SCHOOL_OFF: M.forcedOff,
    SCHOOL_ADMIN_GONE: N.appGone, SCHOOL_CHOICE_GONE: N.appGone, SCHOOL_TRIAL_ONLY: N.trialOnly,
  }[code] || (typeof AI_KEY_REFUSALS === "object" && AI_KEY_REFUSALS[code]) || "");
  const failText = reply => {
    const code = String(reply?.body?.error || "");
    const known = refusals(code);
    if (!known) return dataFailureText(reply);
    const purpose = reply?.body?.purpose;
    const row = KEY_ROWS.find(entry => entry.purpose === purpose);
    return row && code.startsWith("AI_KEY") ? `${row.name}: ${known}` : known;
  };
  const lost = reply => !reply || reply.unknown || !reply.status || String(reply?.body?.error || "") === "SCHOOL_WRITE_UNCONFIRMED";
  // The account is no longer the school admin (or the head administrator): the screen is read again and shows its role.
  const roleGone = reply => ["SCHOOL_ADMIN_ONLY", "SCHOOL_OWNER_ONLY"].includes(String(reply?.body?.error || ""));

  async function send(route, body) {
    let reply = null;
    try { reply = await call("data_call", route, body || {}); } catch (error) {
      if (!(error instanceof StaleAccountResponse)) console.error(error);
      return null;
    }
    if (reply?.status === 401) checkGoogleOnReturn().catch(reportBackgroundFailure);
    if (roleGone(reply) && !/\/(admin|owner|mine)$/.test(route)) setTimeout(refreshNow, 0);
    return reply;
  }

  // ---------- what this PC knows (memory only, one account at a time) ----------
  const SC = { context: "", mine: null, admin: null, owner: null, feedback: null, dir: null, askedFor: "", seq: {} };
  // Another account (or another sign-in): nothing of the old one is kept or drawn, its popup included (C6, C8).
  const fresh = () => {
    const context = googleListContext();
    if (SC.context !== context) {
      Object.assign(SC, { context, mine: null, admin: null, owner: null, feedback: null, dir: null, keyTyped: {}, keyNote: {},
        keyBusy: {}, keyCheck: {}, fbText: "", fbFor: "", fbId: "", pickNote: null, movedBanner: false, page: 1 });
      document.querySelector(".sch-overlay")?.remove();
    }
    return context;
  };
  function shown() { return S.google?.schoolFeatures === true && isGoogleReady(S.google); }
  // SCHOOL-ADMIN-12: the owner's 「총괄 관리자」 row holds the switch, so it shows in every mode the server tells the owner.
  function ownerShown() { return S.google?.aiAdmin === true && typeof S.google?.schoolMode === "string" && isGoogleReady(S.google); }
  const part = () => (inSetupWindow() ? setupRowNow() : "");

  function paint() {
    if (!["school", "feedback", "owner"].includes(part())) return;
    const region = document.querySelector("#settings-readiness");
    if (!region) return;
    const focused = document.activeElement, name = focused?.name, at = focused?.selectionStart;
    region.innerHTML = regionHtml(part());
    const box = name ? region.querySelector(`[name="${name}"]`) : null;
    if (box) { box.focus({ preventScroll: true }); if (Number.isInteger(at)) try { box.setSelectionRange(at, at); } catch (_) { /* not text */ } }
  }

  async function load(which) {
    const context = fresh();
    const route = { mine: "/v1/data/schools/mine", admin: "/v1/data/schools/admin", owner: "/v1/data/schools/owner",
      feedback: "/v1/data/feedback/mine" }[which];
    const kept = SC[which]?.data || null;
    const seq = (SC.seq[which] = (SC.seq[which] || 0) + 1);
    SC[which] = { phase: "pending", data: kept };
    paint();
    const reply = await send(route, {});
    if (context !== googleListContext() || seq !== SC.seq[which]) return null;
    SC[which] = reply?.status === 200 ? { phase: "ready", data: reply.body } : { phase: "failed", data: kept, reply };
    paint();
    if (which === "admin" || which === "mine") countFromReads();
    if (which === "admin") maybeDeclined();
    if (which === "owner") { const c = ownerCount(); menuCount("owner", c?.total || 0, c ? ownerTip(c) : ""); }
    return SC[which];
  }
  async function loadDir() {
    const context = fresh();
    if (SC.dir?.phase === "ready" || SC.dir?.phase === "pending") return SC.dir;
    SC.dir = { phase: "pending" };
    const reply = await send("/v1/data/schools/directory", {});
    if (context !== googleListContext()) return null;
    const schools = reply?.body?.schools;
    const ready = reply?.status === 200 && Array.isArray(schools)
      && schools.every(row => typeof row?.name === "string" && typeof row.code === "string");
    SC.dir = ready ? { phase: "ready", data: reply.body } : { phase: "failed", reply };
    return SC.dir;
  }
  // The admin screen when this account is its school's admin; the teacher screen otherwise.
  async function loadSchoolScreen() {
    SC.wantDeclined = false;
    const mine = await load("mine");
    // The declined-handover popup waits for whichever admin read lands last (the region may start its own read).
    if (mine?.phase === "ready" && mine.data.adminOf && !mine.data.confirmForMe?.length) SC.wantDeclined = true;
    if (mine?.phase === "ready" && mine.data.adminOf) await load("admin");
    else if (mine?.phase === "ready") SC.admin = null;
    countFromReads();
    if (mine?.phase === "ready" && mine.data.confirmForMe?.length) askPopup(mine.data.confirmForMe[0]);
    else maybeDeclined();
  }
  function maybeDeclined() {
    if (!SC.wantDeclined || SC.admin?.phase !== "ready") return;
    SC.wantDeclined = false;
    if (SC.admin.data.handover?.declined) declinedPopup(SC.admin.data.handover);
  }
  // The 「우리 학교 관리자」 count from what this screen has just read (the same parts /v1/me counts), so the menu row and
  // the Home chip follow an action at once without another read or a poll.
  function countFromReads() {
    const mine = SC.mine?.phase === "ready" ? SC.mine.data : null;
    if (!mine || !S.google) return;
    const admin = mine.adminOf && SC.admin?.phase === "ready" ? SC.admin.data : null;
    if (mine.adminOf && !admin) return;
    let n = (mine.handoverToMe ? 1 : 0) + (mine.confirmForMe?.length || 0);
    if (admin) n += admin.chosen.length + KEY_ROWS.filter(entry => !admin.keys?.[entry.purpose]?.set || admin.keys[entry.purpose].refused).length
      + (admin.handover?.declined ? 1 : 0);
    S.google = { ...S.google, schoolAlerts: n };
    menuCount("school", n);
  }
  function menuCount(id, n, tip) {
    const row = document.querySelector(`.setup-menu [data-row="${id}"]`);
    if (!row) return;
    row.querySelector(".att-cnt")?.remove();
    if (n > 0) row.insertAdjacentHTML("beforeend", `<span class="att-cnt"${tip ? ` title="${esc(tip)}"` : ""}>${Number(n)}</span>`);
  }
  function refreshNow() {
    const now = part();
    if (now === "school") loadSchoolScreen().catch(reportBackgroundFailure);
    if (now === "feedback") load("feedback").catch(reportBackgroundFailure);
    if (now === "owner") load("owner").catch(reportBackgroundFailure);
  }

  // ---------- region html ----------
  function regionHtml(now) {
    fresh();
    const key = now === "school" ? "mine" : now;
    // Read once each time the row is newly shown (rowChanged), and whenever nothing was read yet.
    if (!SC[key] || SC.readOnShow === now) { SC.readOnShow = ""; setTimeout(refreshNow, 0); }
    // The account became a school admin since the last read of this screen: its admin view is read once.
    else if (now === "school" && SC.mine?.data?.adminOf && !SC.admin) { SC.admin = { phase: "pending", data: null }; setTimeout(() => load("admin").catch(reportBackgroundFailure), 0); }
    if (now === "school") return schoolHtml();
    if (now === "feedback") return feedbackHtml();
    if (now === "owner") return ownerHtml();
    return "";
  }
  const pendingHtml = () => `<p class="sub" role="status">확인 중…</p>`;
  const failHtml = read => `<div class="banner muted"><span>${esc(read?.reply?.status === 401 ? SESSION_ENDED_TEXT
    : refusals(String(read?.reply?.body?.error || "")) || N.readFail)}</span></div>`;

  function schoolHtml() {
    const mine = SC.mine;
    if (!mine || (mine.phase === "pending" && !mine.data)) return pendingHtml();
    if (mine.phase === "failed" && !mine.data) return failHtml(mine);
    const data = mine.data;
    if (data.adminOf) return adminHtml(data);
    return (mine.phase === "failed" ? failHtml(mine) : "") + teacherHtml(data);
  }
  function meTable(data) {
    const chosen = data.chosen ? esc(data.chosen.name) : `<span class="sch-faint">${esc(N.noChoice)}</span>`;
    return `<table class="form-table sch-me"><tbody>
      <tr><th scope="row">${esc(T.meAccount)}</th><td><b class="sch-acct">${esc(data.email)}</b></td></tr>
      <tr><th scope="row">${esc(T.meSchool)}</th><td>${chosen}<span class="hint">${esc(T.meSchoolHint)}</span></td></tr>
      </tbody></table>`;
  }
  function teacherHtml(data) {
    let html = "";
    if (data.handoverToMe) {
      html += `<div class="banner warn sch-notice" role="button" tabindex="0" data-action="school-take-open"><span>${esc(fill(T.takeNotice, { "청람고등학교": data.handoverToMe.schoolName }))}</span>`
        + `<span class="text-link">${esc(T.view)}</span></div>`;
    }
    html += meTable(data);
    const card = data.school;
    if (!card) return html;
    if (card.trialBlocked) return html + `<div class="panel sch-card"><div class="row"><span class="nameblock"><small>${esc(N.trialOnly)}</small></span>`
      + `<span class="row-actions"><button type="button" class="btn" disabled>${esc(T.applyBtn)}</button></span></div></div>`;
    const app = data.application && data.application.school === card.code ? data.application : null;
    const waiting = app && ["waiting-owner", "waiting-current", "current-declined"].includes(app.state);
    let left;
    if (app && app.state === "waiting-current") {
      left = `<span class="nameblock"><span>${badge("n", T.bConfirm)}</span><small>${esc(fill(T.pendingConfirm, { "12월 11일": day(app.at) }))}</small></span>`;
    } else if (waiting) {
      left = `<span class="nameblock"><span>${badge("n", T.bWait)}</span><small>${esc(fill(T.pending, { "12월 11일": day(app.at) }))}</small></span>`;
    } else if (app && app.state === "refused") {
      left = `<span class="nameblock"><span>${badge("y", T.notApproved)}</span><small>${esc(T.refused)}</small></span>`;
    } else {
      left = card.hasAdmin ? `<span class="nameblock"><small>${esc(T.replaceNote)}</small></span>` : "";
    }
    const counts = card.hasAdmin ? fill(T.counts, { "38명": `${card.teachers}명` }) : fill(T.countsNone, { "0명": `${card.teachers}명` });
    const name = `<span class="nameblock"><b>${esc(card.name)}</b><small>${esc(counts)}</small></span>`;
    const action = `<span class="row-actions"><button type="button" class="btn" data-action="school-apply-open"${waiting ? " disabled" : ""}>${esc(T.applyBtn)}</button></span>`;
    html += `<div class="panel sch-card">` + (left
      ? `<div class="row">${name}</div><div class="row sch-line">${left}${action}</div>`
      : `<div class="row sch-no-admin">${name}${action}</div>`) + "</div>";
    return html;
  }

  function keyCardHtml(keys) {
    const rows = KEY_ROWS.map(entry => {
      const job = keys?.[entry.purpose] || {};
      // [키 확인] (owner 2026-12-11): green 「Google이 받음」 only from this window's own check of the same saved key (C6).
      const check = SC.keyCheck?.[entry.purpose];
      const mine = check && job.set && check.savedAt === job.savedAt ? check : null;
      const busy = SC.keyBusy?.[entry.purpose];
      const state = busy === "check" ? badge("n", "확인 중…")
        : mine?.result === "ok" ? badge("g", `Google이 받음 · ${hm(mine.at)} 확인`)
        : mine?.result === "rejected" ? badge("y", N.keyRefused)
        : job.refused ? badge("y", N.keyRefused) : job.set ? badge("g", T.keySaved) : badge("y", T.keyNone);
      const detail = job.set ? `끝 네 자리 ${job.last4 || "····"}${job.savedAt ? ` · ${dayTime(job.savedAt)} 저장` : ""} · 오늘 ${Number(job.todaySends) || 0}번 보냄` : T.keyNoneSub;
      const note = SC.keyNote?.[entry.purpose];
      const typed = SC.keyTyped?.[entry.purpose];
      return `<div class="sch-keyrow"><div class="row"><span class="nameblock"><b>${esc(entry.name)}</b><small>${esc(detail)}</small></span>`
        + `<span class="row-actions">${state}</span></div>`
        + (job.refused || mine?.result === "rejected" ? `<div class="banner warn"><span>${esc(N.keyRefusedSub)}</span></div>` : "")
        + `<div class="ai-key-line">${fieldInner(`skey-${entry.purpose}`, typed || (job.set ? AI_KEY_SAVED_MASK : ""), { type: "password", placeholder: T.keyPaste })}`
        + `<div class="ai-key-btns"><button type="button" class="btn-tonal" data-action="school-key-check" data-purpose="${entry.purpose}"${job.set && !busy ? "" : " disabled"}>${esc(busy === "check" ? "확인 중…" : "키 확인")}</button>`
        + `<button type="button" class="btn-tonal" data-action="school-key-save" data-purpose="${entry.purpose}"${busy ? " disabled" : ""}>${esc(busy && busy !== "check" ? "저장하는 중…" : T.keySave)}</button></div></div>`
        + (note ? `<div class="banner ${note.kind === "y" ? "warn" : "muted"}"><span>${esc(note.text)}</span></div>` : "")
        + `</div>`;
    }).join("");
    return `<div class="panel sch-card skeys"><div class="row"><span class="nameblock"><b>${esc(T.keyTitle)}</b></span></div>`
      + `<p class="sch-keyintro">${esc(T.keyIntro)}</p>`
      + `<div class="row sch-keyhow"><span>${esc(T.keyHow)}</span><button type="button" class="text-link" data-action="link-open" data-url="${STUDIO}">${esc(T.keyOpen)}</button></div>`
      + rows + `</div>`;
  }

  function adminHtml(mineData) {
    const read = SC.admin;
    if (!read || (read.phase === "pending" && !read.data)) return pendingHtml();
    if (read.phase === "failed" && !read.data) return failHtml(read);
    const data = read.data, school = data.school.name;
    let notice = "";
    if (mineData.confirmForMe?.length) {
      const ask = mineData.confirmForMe[0];
      notice += `<div class="banner warn sch-notice" role="button" tabindex="0" data-action="school-ask-open"><span>${esc(fill(T.askNotice, { "문하늘": ask.applicant.name, "청람고등학교": ask.schoolName }))}</span>`
        + `<span class="text-link">${esc(T.view)}</span></div>`;
    }
    if (data.handover?.declined) {
      notice += `<div class="banner warn sch-notice" role="button" tabindex="0" data-action="school-declined-open"><span>${esc(fill(M.declinedTitle, { "이예시": data.handover.name }))}</span>`
        + `<span class="text-link">${esc(T.view)}</span></div>`;
    }
    if (data.chosen.length) {
      notice += `<div class="banner warn sch-notice" role="button" tabindex="0" data-action="school-chosen-open"><span>${esc(fill(T.notice, { "1명": `${data.chosen.length}명` }))}</span>`
        + `<span class="text-link">${esc(T.view)}</span></div>`;
    }
    const page = Math.min(SC.page || 1, Math.max(1, Math.ceil(data.teachers.length / PAGE)));
    const shownRows = data.teachers.slice((page - 1) * PAGE, page * PAGE);
    const trs = shownRows.map(row => {
      const under = row.otherChoice ? `<small class="sch-under">${esc(fill(T.movedOut, { "12월 10일": day(row.otherChoice.at), "새솔중학교": row.otherChoice.schoolName }))}</small>` : "";
      const why = row.admin ? N.removeSelf : "";
      const item = `<button type="button" class="att-mi" role="menuitem" data-action="school-remove" data-acct="${esc(row.acct)}"${why ? ` aria-disabled="true" title="${esc(why)}" data-why="${esc(why)}"` : ""}>${esc(T.remove)}</button>`;
      return `<tr><td>${esc(row.name)}${under}</td><td>${esc(row.email)}</td><td>${esc(day(row.addedAt))}</td><td>${esc(row.addedByMe ? T.adminMe : row.addedBy)}</td><td class="sch-tdm">${moreMenuHtml(item)}</td></tr>`;
    }).join("");
    const pages = Math.ceil(data.teachers.length / PAGE);
    const pager = pages > 1 ? `<nav class="cap-pages att-pages" aria-label="쪽"><button type="button" class="att-pgt" data-action="school-page" data-page="${page - 1}"${page <= 1 ? ' aria-disabled="true"' : ""}>이전</button>`
      + Array.from({ length: pages }, (_, i) => `<button type="button" class="att-pgn${i + 1 === page ? " current" : ""}" data-action="school-page" data-page="${i + 1}">${i + 1}</button>`).join("")
      + `<button type="button" class="att-pgt" data-action="school-page" data-page="${page + 1}"${page >= pages ? ' aria-disabled="true"' : ""}>다음</button></nav>` : "";
    const table = data.teachers.length
      ? `<table class="sch-tbl"><thead><tr><th>${esc(T.colName)}</th><th>${esc(T.colAccount)}</th><th>${esc(T.colAdded)}</th><th>${esc(T.colBy)}</th><th></th></tr></thead><tbody>${trs}</tbody></table>${pager}`
      : `<p class="sub">${esc(N.teachersNone)}</p>`;
    const teachers = `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(T.teachers)}</b><small>${data.teachers.length}명</small></span>`
      + `<span class="row-actions">${timetableSchool() ? '<button type="button" class="btn-tonal" data-action="school-timetable-open" aria-haspopup="dialog">수업계(일과계) 선택</button>' : ''}<button type="button" class="btn" data-action="school-add-open">${esc(T.addBtn)}</button></span></div>${table}</div>`;
    const declined = Boolean(data.handover?.declined);
    const wait = data.handover
      ? `<div class="row sch-line"><span class="nameblock"><span>${declined ? badge("y", fill(M.declinedTitle, { "이예시": data.handover.name })) : badge("n", fill(T.giveWait, { "이예시": data.handover.name }))}</span><small>${esc(data.handover.name)} · ${esc(data.handover.email)}</small></span>`
        + `<span class="row-actions">${declined ? `<button type="button" class="btn-tonal" data-action="school-hand-again">${esc(M.again)}</button>` : ""}`
        + `${moreMenuHtml(`<button type="button" class="att-mi" role="menuitem" data-action="school-hand-cancel">${esc(T.giveCancel)}</button>`)}</span></div>`
      : "";
    const admins = `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(T.admins)}</b></span>`
      + `<span class="row-actions"><button type="button" class="btn-tonal" data-action="school-give-open"${data.handover && !declined ? " disabled" : ""}>${esc(T.giveBtn)}</button></span></div>`
      + `<div class="row sch-line"><span class="nameblock"><span>${esc(data.admin.name)} · ${esc(data.admin.email)} <span class="badge n">${esc(T.adminMe)}</span></span></span></div>${wait}</div>`;
    return (read.phase === "failed" ? failHtml(read) : "") + notice + keyCardHtml(data.keys)
      + `<p class="sub">${esc(fill(T.dIntro, { "청람고등학교": school }))}</p>` + teachers + admins;
  }

  function feedbackHtml() {
    const read = SC.feedback;
    const list = read?.data?.messages || [];
    const rows = list.map(row => `<div class="row sch-line"><span class="nameblock"><span class="sch-fbtext">${esc(row.text)}</span><small>${esc(day(row.at))}</small></span>`
      + `<span class="row-actions">${row.checked ? badge("g", T.fbSeen) : badge("n", T.fbNotSeen)}</span></div>`).join("");
    const sent = !read || (read.phase === "pending" && !read.data) ? pendingHtml()
      : read.phase === "failed" && !read.data ? failHtml(read)
      : list.length ? rows : `<p class="sub">${esc(N.fbNone)}</p>`;
    return `<p class="sub">${esc(T.fbIntro)}</p>`
      + `<div class="panel sch-card"><div class="sch-in"><textarea class="sch-ta" name="school-feedback" rows="4" maxlength="2000" placeholder="${esc(T.fbPh)}">${esc(SC.fbText || "")}</textarea></div>`
      + `<div class="sch-btnrow"><button type="button" class="btn" data-action="school-fb-send">${esc(T.fbSend)}</button></div></div>`
      + `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(T.fbSent)}</b><small>${list.length}건</small></span></div>${sent}</div>`;
  }

  // 「기다리는 신청 2건 · 확인 전 불편한 점 1건」, each half filled on its own so one number never replaces the other.
  const ownerTip = c => { const [a, b] = T.countTip.split(" · "); return `${fill(a, { "2건": `${c.waiting}건` })} · ${fill(b, { "1건": `${c.unchecked}건` })}`; };
  const OPEN = ["waiting-owner", "waiting-current", "current-declined"];
  function ownerCount() {
    const data = SC.owner?.data;
    if (!data) return null;
    const waiting = data.applications.filter(row => OPEN.includes(row.state)).length;
    const unchecked = data.feedback.filter(row => !row.checked).length;
    return { total: waiting + unchecked, waiting, unchecked };
  }
  function ownerHtml() {
    const read = SC.owner;
    if (!read || (read.phase === "pending" && !read.data)) return pendingHtml();
    if (read.phase === "failed" && !read.data) return failHtml(read);
    const data = read.data;
    const list = data.directory ? fill(T.eList, { "2,682": Number(data.directory.count).toLocaleString("en-US"), "12월 8일": day(data.directory.loadedAt) }) : N.listNone;
    const appRow = row => {
      const cur = row.current ? `<small class="sch-small sch-cur">${esc(fill(T.current, { "최예시": row.current.name }))}</small>` : "";
      const chip = row.current && row.state === "waiting-current" ? badge("n", T.ownWait)
        : row.current && row.state === "waiting-owner" ? badge("g", T.ownOk)
        : row.state === "current-declined" ? badge("y", T.ownNo) : "";
      const keys = row.keysChecked ? `<span class="sch-keyok">${badge("g", T.keysOk)}</span>` : "";
      const same = row.sameSchool > 1 ? `<span class="sch-keyok">${badge("n", fill(M.sameSchool, { "2건": `${row.sameSchool}건` }))}</span>` : "";
      let act;
      if (row.state === "approved") act = badge("g", T.eApproved);
      else if (row.state === "refused") act = badge("n", T.notApproved);
      else {
        const off = row.trialBlocked ? N.trialOnly : row.state !== "waiting-owner" ? T.ownOff : "";
        act = `<span class="sch-act"><button type="button" class="btn-tonal" data-action="school-approve" data-id="${esc(row.id)}"${off ? ` disabled title="${esc(off)}"` : ""}>${esc(T.eApprove)}</button>`
          + moreMenuHtml(`<button type="button" class="att-mi" role="menuitem" data-action="school-refuse" data-id="${esc(row.id)}">${esc(T.eRefuse)}</button>`) + `</span>`;
      }
      const where = row.where ? `<small class="sch-small">${esc([row.where.kind, shortOffice(row.where.office)].filter(Boolean).join(" · "))}</small>` : "";
      return `<tr class="${["approved", "refused"].includes(row.state) ? "sch-done" : ""}"><td><b>${esc(row.schoolName)}</b>${where}${cur}${chip ? `<span class="sch-keyok">${chip}</span>` : ""}${same}</td>`
        + `<td>${esc(row.applicant.name)}<small class="sch-small">${esc(row.applicant.email)}</small>${keys}</td><td>${esc(dayTime(row.at))}</td><td class="sch-tdm">${act}</td></tr>`;
    };
    const open = data.applications.filter(row => !["approved", "refused"].includes(row.state));
    const done = data.applications.filter(row => ["approved", "refused"].includes(row.state));
    const apps = data.applications.length
      ? `<table class="sch-tbl"><thead><tr><th>${esc(T.eColSchool)}</th><th>${esc(T.eColWho)}</th><th>${esc(T.eColWhen)}</th><th></th></tr></thead><tbody>${open.map(appRow).join("")}${done.map(appRow).join("")}</tbody></table>`
      : `<p class="sub">${esc(N.appsNone)}</p>`;
    const fbRow = row => `<tr><td>${esc(row.from.name)}${row.schoolName ? `<small class="sch-small">${esc(row.schoolName)}</small>` : ""}<small class="sch-small">${esc(row.from.email)}</small></td><td class="sch-fbtext">${esc(row.text)}</td><td>${esc(day(row.at))}</td>`
      + `<td class="sch-tdm">${row.checked ? badge("g", T.fbSeen) : `<button type="button" class="btn-tonal" data-action="school-fb-check" data-id="${esc(row.id)}">${esc(T.eFbCheck)}</button>`}</td></tr>`;
    const fb = data.feedback.length
      ? `<table class="sch-tbl sch-fbtbl"><thead><tr><th>${esc(T.eColFrom)}</th><th>${esc(T.eColText)}</th><th>${esc(T.eColSent)}</th><th></th></tr></thead><tbody>${data.feedback.map(fbRow).join("")}</tbody></table>`
      : `<p class="sub">${esc(N.ownerFbNone)}</p>`;
    const waiting = open.length;
    return (read.phase === "failed" ? failHtml(read) : "") + modeCardHtml(data)
      + `<div class="row sch-listline"><p class="sub">${esc(list)}</p><button type="button" class="btn-tonal" data-action="school-dir-reload">${esc(N.reload)}</button></div>`
      + adminsCardHtml(data)
      + `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(T.appsTitle)}</b><small>${esc(fill(T.waitingSub, { "2건": `${waiting}건` }))}</small></span></div>${apps}</div>`
      + handsCardHtml(data)
      + `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(T.eFb)}</b><small>${data.feedback.length}건</small></span></div>${fb}</div>`;
  }

  // 「학교 기능」: three buttons, each with a line saying what it does (SCHOOL-ADMIN-12 ⑦). 모두 켜기 waits for the end of
  // the trial (the helper's AI off at schools without keys is not built yet), so it is shown greyed with the reason.
  function modeCardHtml(data) {
    const now = data.mode;
    const offered = Array.isArray(data.modesOffered) ? data.modesOffered : [];
    const button = (value, label) => {
      const off = !offered.includes(value);
      return `<button type="button" class="btn-tonal" data-action="school-mode" data-mode="${value}" aria-pressed="${now === value}"`
        + `${off ? ` aria-disabled="true" title="${esc(M.modeOnLater)}" data-why="${esc(M.modeOnLater)}"` : ""}>${now === value ? '<span aria-hidden="true">✓</span>' : ""}${esc(label)}</button>`;
    };
    return `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(M.modeTitle)}</b></span>`
      + `<span class="row-actions sch-modes" role="group" aria-label="${esc(M.modeTitle)}" aria-describedby="sch-mode-hint">${button("off", M.modeOff)}${button("trial", M.modeTrial)}${button("on", M.modeOn)}</span></div>`
      + `<small class="sch-faint" id="sch-mode-hint">사용 가능한 다른 항목을 누르면 변경을 요청해요.</small>`
      + `<ul class="sch-modedesc"><li${now === "off" ? ' class="on"' : ""}>${esc(M.modeOffDesc)}</li><li${now === "trial" ? ' class="on"' : ""}>${esc(M.modeTrialDesc)}</li>`
      + `<li${now === "on" ? ' class="on"' : ""}>${esc(M.modeOnDesc)} <span class="sch-faint">${esc(M.modeOnLater)}</span></li></ul></div>`;
  }
  function adminsCardHtml(data) {
    const list = data.admins || [];
    const rows = list.map(row => `<tr><td><b>${esc(row.schoolName)}</b>${row.where ? `<small class="sch-small">${esc([row.where.kind, shortOffice(row.where.office)].filter(Boolean).join(" · "))}</small>` : ""}</td>`
      + `<td>${esc(row.admin.name)}<small class="sch-small">${esc(row.admin.email)}</small></td><td>${esc(day(row.since))}</td>`
      + `<td class="sch-tdm">${moreMenuHtml(`<button type="button" class="att-mi" role="menuitem" data-action="school-revoke" data-school="${esc(row.school)}">${esc(M.revoke)}</button>`)}</td></tr>`).join("");
    const body = list.length
      ? `<table class="sch-tbl"><thead><tr><th>${esc(T.eColSchool)}</th><th>${esc(M.colAdmin)}</th><th>${esc(M.colSince)}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="sub">${esc(M.adminsNone)}</p>`;
    return `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(M.admins)}</b><small>${esc(fill(M.adminsCount, { "2곳": `${list.length}곳` }))}</small></span></div>${body}</div>`;
  }
  const HAND_CHIP = { waiting: ["n", "hWaiting"], declined: ["y", "hDeclined"], taken: ["g", "hTaken"], cancelled: ["n", "hCancelled"], withdrawn: ["n", "hWithdrawn"] };
  function handsCardHtml(data) {
    const list = data.handovers || [];
    const rows = list.map(row => {
      const chip = HAND_CHIP[row.state];
      return `<tr><td><b>${esc(row.schoolName)}</b>${chip ? `<span class="sch-keyok">${badge(chip[0], M[chip[1]])}</span>` : ""}</td>`
        + `<td>${esc(row.from?.name || "")} → ${esc(row.to?.name || "")}<small class="sch-small">${esc(row.from?.email || "")} → ${esc(row.to?.email || "")}</small></td>`
        + `<td>${esc(dayTime(row.at))}</td></tr>`;
    }).join("");
    const body = list.length
      ? `<table class="sch-tbl"><thead><tr><th>${esc(T.eColSchool)}</th><th>${esc(M.colFromTo)}</th><th>${esc(M.colHandAt)}</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="sub">${esc(M.handsNone)}</p>`;
    return `<div class="panel sch-card"><div class="row"><span class="nameblock"><b>${esc(M.hands)}</b><small>${list.length}건</small></span></div>${body}</div>`;
  }

  // ---------- popups ----------
  function popup(html, label, onClick, withX) {
    document.querySelector(".sch-overlay")?.remove();
    const holder = document.createElement("div");
    const x = withX ? `<button type="button" class="win-x sch-popx" data-pop="x" aria-label="닫기">✕</button>` : "";
    holder.innerHTML = `<div class="mg-overlay sch-overlay"><section class="mg-dialog" role="dialog" aria-modal="true" aria-label="${esc(label)}">${x}${html}</section></div>`;
    const overlay = holder.firstElementChild;
    const opener = label === T.applyGuide ? document.querySelector('[data-action="school-apply-open"]') : null;
    const close = () => {
      overlay.remove();
      opener?.focus();
    };
    overlay.addEventListener("click", event => {
      const button = event.target?.closest?.("[data-pop]");
      if (!button || button.disabled) return;
      event.stopPropagation();
      if (button.dataset.pop === "x") { close(); return; }
      onClick(button.dataset.pop, button, overlay, close);
    });
    overlay.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (event.isComposing) return;
      event.preventDefault();
      if (overlay.querySelector(".sch-sheet")) overlay.querySelector('[data-pop="cancel"]').click();
      else close();
    });
    document.body.appendChild(overlay);
    requestAnimationFrame(() => (overlay.querySelector("[data-pop-focus]") || overlay.querySelector("input, textarea, [data-pop]"))?.focus());
    return overlay;
  }
  function timetableSchool() {
    const school = SC.admin?.data?.school;
    return shown() && S.google.timetable && school?.code && SC.mine?.data?.adminOf === school.code ? school : null;
  }
  function timetablePopup() {
    const context = fresh(), school = timetableSchool();
    if (!school || part() !== "school") return;
    const title = window.TMTimetableText.people;
    const overlay = popup(`<h2>${esc(title)}</h2><div class="sch-timetable-root"></div>`, title, null, true);
    overlay.querySelector(".mg-dialog").classList.add("sch-timetable");
    const host = overlay.querySelector(".sch-timetable-root");
    const { h, render } = window.preact;
    const current = () => context === googleListContext() && part() === "school" && timetableSchool()?.code === school.code;
    const close = () => {
      observer.disconnect();
      document.removeEventListener("keydown", keys, true);
      if (SC.checkTimetable === check) SC.checkTimetable = null;
      render(null, host);
      overlay.remove();
      if (current() && !document.querySelector(".sch-overlay")) {
        document.querySelector('[data-action="school-timetable-open"]')?.focus({ preventScroll: true });
      }
    };
    const keys = event => {
      if (event.key === "Escape" && !overlay.contains(event.target)) {
        event.stopPropagation();
        if (!event.isComposing) { event.preventDefault(); close(); }
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(overlay.querySelectorAll("button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex='0']"))
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (first && (!overlay.contains(event.target) || event.target === (event.shiftKey ? first : last))) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    // The shared popup can be removed by X, Escape, another popup or an account reset.
    const check = () => { if (!overlay.isConnected || !current()) close(); };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true });
    observer.observe(root(), { childList: true, subtree: true });
    SC.checkTimetable = check;
    document.addEventListener("keydown", keys, true);
    const call = async (route, body) => {
      if (!overlay.isConnected || !current()) { check(); throw new StaleAccountResponse(); }
      let reply;
      try { reply = await dataCall(route, body); }
      catch (error) { check(); throw error; }
      if (!current() || (reply?.status === 200 && reply.body?.school && reply.body.school !== school.name)) {
        if (overlay.isConnected) close();
        throw new StaleAccountResponse();
      }
      return reply;
    };
    render(h(window.TMTimetable.Settings, { call, close }), host);
  }
  const keyBoxes = () => KEY_ROWS.map(entry => `<div class="sch-dlgkey"><b>${esc(entry.name)}</b>${fieldInner(`pkey-${entry.purpose}`, "", { type: "password", placeholder: T.keyPaste })}</div>`).join("");
  const keyLink = () => `<p class="mg-say sch-dlglink"><button type="button" class="text-link" data-pop="studio">${esc(T.keyOpen)}</button></p>`;
  const popKeys = overlay => Object.fromEntries(KEY_ROWS.map(entry => [entry.purpose, String(overlay.querySelector(`input[name="pkey-${entry.purpose}"]`)?.value || "").trim()]));
  // [신청]/[받기] stay off until both boxes hold something (SCHOOL-ADMIN-06/07).
  function watchKeys(overlay, button) {
    const update = () => { const keys = popKeys(overlay); button.disabled = !(keys.summary && keys.register); };
    overlay.addEventListener("input", update);
    update();
  }
  const popNote = (overlay, text, warn) => {
    const slot = overlay.querySelector(".sch-popnote");
    if (slot) slot.innerHTML = text ? `<div class="banner ${warn ? "warn" : "muted"}"><span>${esc(text)}</span></div>` : "";
  };

  // One self-contained SVG. The school sends a request left, then the operator returns approval to the right.
  function applicationArt() {
    const colors = ["#e7f0fb", "#94c2ff", "#ffd381", "#8fe0c8"];
    const cells = [1,0,2,0,3, 0,3,0,1,0, 2,0,1,0,2, 0,1,0,3,0].map((color, i) =>
      `<rect x="${-43 + 18 * (i % 5)}" y="${-13 + 13 * Math.floor(i / 5)}" width="14" height="10" rx="2.7" `
      + `fill="${colors[color]}"${color ? ` class="sch-lesson" style="--lesson-color:${colors[color]};animation-delay:${(i % 5) * 140}ms"` : ""}/>`
    ).join("");
    return `
      <svg class="sch-scene" viewBox="0 0 536 222" role="img" aria-label="${esc(T.applyArt)}">
      <defs>
      <linearGradient id="sch-apply-sky" x2="0" y2="1"><stop stop-color="#e2f1ff"/><stop offset="1" stop-color="#f7fbff"/></linearGradient>
      <linearGradient id="sch-apply-roof" x2=".3" y2="1"><stop stop-color="#62b1ff"/><stop offset="1" stop-color="#2879ee"/></linearGradient>
      <linearGradient id="sch-apply-lime" x2="0.2" y2="1"><stop stop-color="#66d9ad"/><stop offset="1" stop-color="#21ad89"/></linearGradient>
      <linearGradient id="sch-apply-wall" x2="0" y2="1"><stop stop-color="#d7e9fd"/><stop offset=".3" stop-color="#fff"/><stop offset="1" stop-color="#f7fbff"/></linearGradient>
      <linearGradient id="sch-apply-pane" x1="0" x2="0.8" y2="1"><stop stop-color="#9fd3ff"/><stop offset="1" stop-color="#619ff6"/></linearGradient>
      <linearGradient id="sch-apply-skin" x2="0" y2="1"><stop stop-color="#ffe0bd"/><stop offset="1" stop-color="#ffc493"/></linearGradient>
      <filter id="sch-apply-shadow" x="-60%" y="-50%" width="240%" height="230%"><feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="#37689d" flood-opacity=".2"/></filter>
      <filter id="sch-apply-light" x="-60%" y="-50%" width="240%" height="230%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#305888" flood-opacity=".19"/></filter>
      <g id="sch-apply-cloud" fill="white">
      <path d="M0 12a9 9 0 0 1 11-9a13 13 0 0 1 25 0a8 8 0 0 1 11 9Z"/></g>
      <g id="sch-apply-tree">
      <path d="M0 0V-21" stroke="#98aeba" stroke-width="4"/>
      <path d="M0-6C-22-6-11-45 0-45S22-6 0-6" fill="url(#sch-apply-lime)"/>
      <path d="M-1-7v-20m0 14-6-6m6 0 5-5" stroke="#15947d" opacity=".5" stroke-width="1.5" fill="none" stroke-linecap="round"/></g>
      <g id="sch-apply-wing">
      <rect y="71" width="69" height="70" rx="4" fill="url(#sch-apply-wall)"/>
      <path d="M-4 74 1 64q1-3 5-3h64v15H-4Z" fill="url(#sch-apply-roof)"/>
      <rect x="-5" y="73" width="76" height="5" rx="2" fill="#286dd1"/>
      <rect x="7" y="85" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M7 91h12" stroke="#eff8ff"/>
      <rect x="24" y="85" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M24 91h12" stroke="#eff8ff"/>
      <rect x="41" y="85" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M41 91h12" stroke="#eff8ff"/>
      <rect x="7" y="112" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M7 118h12" stroke="#eff8ff"/>
      <rect x="24" y="112" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M24 118h12" stroke="#eff8ff"/>
      <rect x="41" y="112" width="12" height="17" rx="2.5" fill="url(#sch-apply-pane)"/>
      <path d="M41 118h12" stroke="#eff8ff"/>
      <path d="M0 107H59M0 137H59" stroke="#dcecfb" stroke-width="3"/></g>
      <g id="sch-apply-glint">
      <path d="M0-7 Q1-1 6 0 Q1 1 0 7 Q-1 1-6 0 Q-1-1 0-7Z" fill="#ffb72c"/></g>
      <g id="sch-apply-smallhead">
      <circle r="18" fill="currentColor" stroke="white" stroke-width="3"/>
      <path d="M-11 12q2-8 11-8t11 8q-10 8-22 0" fill="#4269b7"/>
      <circle cy="-2" r="8" fill="url(#sch-apply-skin)"/>
      <g fill="#364666">
      <circle cx="-3" cy="-1.5" r=".9"/>
      <circle cx="3" cy="-1.5" r=".9"/></g>
      <path d="M-8-2Q-10-11 0-11Q9-11 8-1Q4-2 2-6Q-1-2-8-2" fill="#3d435d"/></g>
      </defs>
      <rect width="536" height="222" rx="12" fill="url(#sch-apply-sky)"/>
      <use href="#sch-apply-cloud" transform="translate(20 24) scale(.75)"/>
      <use href="#sch-apply-cloud" transform="translate(333 35) scale(.82)"/>
      <use href="#sch-apply-cloud" transform="translate(466 21) scale(.76)"/>
      <path d="M0 114Q54 78 117 116T220 113Q281 62 365 106Q399 125 455 113T536 113V174H0Z" fill="#d3e8ff" opacity=".52"/>
      <path d="M0 130Q170 116 317 127T536 124V222H0Z" fill="#edf7ff"/>
      <g fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path class="sch-path-out" d="M205 69 Q156 27 107 67" stroke="#3182f6" stroke-dasharray="3 6"/>
        <path d="M109 56l-3 12 12-1" stroke="#1b64da"/>
        <path class="sch-path-in" d="M105 115 C157 205 374 205 418 125" stroke="#12a57d" stroke-dasharray="3 6"/>
        <path d="M406 127l13-4 1 13" stroke="#078764"/>
      </g>
      <g transform="translate(53.6 12) scale(.8)">
      <ellipse cx="268" cy="145" rx="120" ry="7" fill="#c1dcfa" opacity=".66"/>
      <use href="#sch-apply-tree" transform="translate(176 142) scale(1.05)"/>
      <use href="#sch-apply-tree" transform="translate(363 142) scale(1.19)"/>
      <g class="sch-building" filter="url(#sch-apply-light)">
      <use href="#sch-apply-wing" transform="translate(185 0)"/>
      <use href="#sch-apply-wing" transform="translate(351 0) scale(-1 1)"/>
      <path d="M268 50V17" stroke="#5774a1" stroke-width="3.3" stroke-linecap="round"/>
      <path d="M269 17q7-4 14 0t14 0v14q-8 4-14 0t-14 0Z" fill="#ff805f"/>
      <path d="M236 140V61l32-22 32 22v79" fill="#fff2ce" stroke="#ffe0a3" stroke-width="2"/>
      <path d="m231 64 37-26 37 26" fill="none" stroke="#ffb328" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="m231 62 37-26 37 26" fill="none" stroke="#ffd571" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="268" cy="73" r="15.5" fill="#fff" stroke="#2f72cb" stroke-width="3.6"/>
      <path d="M268 64v9l6 3" stroke="#2b4e92" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M250 140v-35q0-4 4-4h28q4 0 4 4v35" fill="url(#sch-apply-pane)"/>
      <path d="M268 101v38m-17-27h34" stroke="#fff" stroke-width="2.7"/>
      <rect x="244" y="97" width="48" height="7" rx="3.5" fill="url(#sch-apply-roof)"/>
      <rect x="241" y="138" width="54" height="5" rx="2" fill="#b1cde9"/>
      <rect x="236" y="142" width="64" height="4" rx="2" fill="#91b4d8"/>
      </g>
      <path d="M165 143a11 11 0 0 1 16-9a14 14 0 0 1 26 2a8 8 0 0 1 12 7Zm157 0a10 10 0 0 1 15-9a11 11 0 0 1 20-1a12 12 0 0 1 18 10Z" fill="url(#sch-apply-lime)"/>
      </g>
      <g transform="translate(-13 1) scale(.84)">
      <g class="sch-portrait">
      <g transform="translate(92 96) rotate(-7)" filter="url(#sch-apply-shadow)">
      <rect x="-43" y="-51" width="86" height="108" rx="13" fill="#c4dffc"/>
      <rect x="-43" y="-54" width="86" height="108" rx="13" fill="white"/>
      <rect x="-37" y="-48" width="74" height="77" rx="9" fill="#d9eaff"/>
      <rect x="-14" y="-46" width="28" height="6" rx="3" fill="#b5cfed"/>
      <rect x="-7" y="-64" width="14" height="22" rx="5" fill="url(#sch-apply-roof)"/>
      <path d="M-29 29q1-20 29-20t29 20Z" fill="url(#sch-apply-roof)"/>
      <path d="M-11 10 0 29 11 10 0 8Z" fill="white"/>
      <rect x="-7" y="1" width="14" height="14" rx="5" fill="#f8b583"/>
      <circle cx="-19" cy="-6" r="5" fill="#ffc498"/>
      <circle cx="19" cy="-6" r="5" fill="#ffc498"/>
      <rect x="-19" y="-28" width="38" height="40" rx="17" fill="url(#sch-apply-skin)"/>
      <path d="M-19-5q-6-10-1-20q4-9 16-10q9-1 15 3q14 1 9 26l-3-2q0-11-8-14q-6 9-24 9l-2 7Z" fill="#364666"/>
      <g class="sch-blink" fill="#33415e">
      <ellipse cx="-8" cy="-6" rx="1.6" ry="2.3"/>
      <ellipse cx="8" cy="-6" rx="1.6" ry="2.3"/></g>
      <path d="M-4 2q4 4 8 0" fill="none" stroke="#ab5c42" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M-22 41H13" stroke="#bfd5f0" stroke-width="5" stroke-linecap="round"/></g></g>
      </g>
      <g transform="translate(73 1) scale(.895)">
      <g class="sch-calendar">
      <g transform="translate(443 90) rotate(6)" filter="url(#sch-apply-shadow)">
      <rect x="-53" y="-40" width="106" height="87" rx="13" fill="#bfdafa"/>
      <rect x="-53" y="-44" width="106" height="87" rx="13" fill="white"/>
      <path d="M-53-20v-11q0-13 13-13h80q13 0 13 13v11" fill="url(#sch-apply-roof)"/>
      <circle cx="-32" cy="-34" r="5" fill="#1b64da"/>
      <rect x="-35" y="-51" width="6" height="19" rx="3" fill="#ecf3fe"/>
      <circle cx="32" cy="-34" r="5" fill="#1b64da"/>
      <rect x="29" y="-51" width="6" height="19" rx="3" fill="#ecf3fe"/>
      ${cells}</g></g>
      </g>
      <g transform="translate(472 111) scale(1.22)">
        <g class="sch-peer" filter="url(#sch-apply-light)">
          <use href="#sch-apply-smallhead" color="#ffe3ae"/>
          <path d="M-11 12q2-8 11-8t11 8q-10 8-22 0" fill="#13a787"/>
        </g>
      </g>
      <g transform="translate(99 105) scale(.71)">
        <g class="sch-stamp" filter="url(#sch-apply-light)">
          <circle r="20" fill="url(#sch-apply-lime)" stroke="white" stroke-width="4"/>
          <path class="sch-sign" d="m-9 0 6 6L9-6" fill="none" stroke="white" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
      </g>
      <g class="sch-flashes">
        <use href="#sch-apply-glint" x="247" y="27"/><use href="#sch-apply-glint" x="398" y="62"/>
        <use href="#sch-apply-glint" x="507" y="93"/>
      </g>
      <g class="sch-envelope" filter="url(#sch-apply-light)">
        <rect x="-13" y="-9" width="26" height="18" rx="4" fill="white" stroke="#3182f6" stroke-width="2"/>
        <path d="m-11-6 11 8 11-8" fill="none" stroke="#3182f6" stroke-width="2" stroke-linejoin="round"/>
      </g>
      <g class="sch-decision" filter="url(#sch-apply-light)">
        <circle r="11" fill="#11a878" stroke="white" stroke-width="2.5"/>
        <path d="m-5 0 3 3 7-7" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <g text-anchor="middle" font-size="15" fill="var(--tm-ink2)" font-weight="650">
        <text x="64" y="152">${esc(T.applyOperator)}</text>
        <text x="268" y="152">${esc(T.applySchool)}</text>
        <text x="471" y="152">${esc(T.admins)}</text>
        <circle cx="137" cy="22" r="9.5" fill="#1b64da"/>
        <text x="137" y="26.5" font-size="12" fill="white">1</text>
        <text x="165" y="27" fill="#1b64da">${esc(T.applyOk)}</text>
        <circle cx="249" cy="205" r="9.5" fill="#087443"/>
        <text x="249" y="209.5" font-size="12" fill="white">2</text>
        <text x="277" y="210" fill="#087443">${esc(T.eApprove)}</text>
      </g>
      </svg>`;
  }

  function applicationGuide() {
    const point = (text, emphasis, phrases) => {
      let line = esc(text).replace(emphasis, `<b>${emphasis}</b>`);
      for (const phrase of phrases) line = line.replace(phrase, `<span>${phrase}</span>`);
      return `<li>${line}</li>`;
    };
    return `<h2>${esc(T.applyGuide)}</h2>${applicationArt()}<ul class="sch-steps">`
      + point(T.applyVerify, "Brity messenger", ["Teacher Manager", "goedu.kr 계정 보유 여부를"])
      + point(T.applyUse, "수업 시간표 관리", ["Teacher Manager", "같은 기능을", "학교 관리자 선정이"])
      + point(T.applyKeys, "서로 다른 두 프로젝트", ["구글 AI Studio에서", "API 키를", "다음 화면에"]) + "</ul>"
      + `<div class="mg-btns"><button type="button" class="btn sch-confirm" data-pop-focus data-pop="next">확인</button></div>`;
  }
  function applicationFields(school) {
    const boxes = KEY_ROWS.map((entry, i) => {
      const field = "pkey-" + entry.purpose;
      return `<div class="sch-dlgkey"><label for="${field}"><b>${esc(i ? T.applySecond : T.applyFirst)}</b>`
        + `<small>${esc(entry.name)}</small></label>`
        + fieldInner(field, "", { type: "password", placeholder: T.keyPaste }) + "</div>";
    });
    return `<h2>${esc(T.applyBtn)}</h2><div class="sch-apply-school"><b>${esc(school)}</b>${keyLink()}</div>`
      + `<div class="sch-dlgkeys">${boxes.join("")}</div><div class="sch-popnote" role="status"></div>`
      + `<div class="mg-btns"><button type="button" class="text-link" data-pop="back">${esc(T.applyBack)}</button>`
      + `<button type="button" class="btn-quiet" data-pop="cancel">취소</button>`
      + `<button type="button" class="btn" data-pop="ok" disabled>${esc(T.applyOk)}</button></div>`;
  }

  function applyPopup() {
    const context = fresh(), data = SC.mine?.data;
    if (!data?.school || data.school.trialBlocked) return;
    const school = data.school;
    let pending = false;
    const overlay = popup(`<div class="sch-intro">${applicationGuide()}</div><div class="sch-entry" hidden></div>`,
      T.applyGuide, async (what, button, el, close) => {
        if (what === "cancel") return close();
        if (what === "studio") return actions["link-open"]?.({ dataset: { url: STUDIO } });
        if (pending) return;
        if (what === "next" || what === "back") return step(what === "next");
        if (what !== "ok" || entry.hidden || !valid()) return;
        if (context !== googleListContext() || school.code !== SC.mine?.data?.school?.code) return close();
        pending = true;
        const keys = popKeys(el);
        for (const field of entry.querySelectorAll("input, button")) field.disabled = true;
        popNote(el, N.checkingKeys, false);
        const reply = await send("/v1/data/schools/apply", { school: school.code, name: teacherName(), keys });
        if (context !== googleListContext()) return close();
        if (reply?.status === 200 || lost(reply)) {
          close();
          showToast(reply?.status === 200 ? N.applied : N.unconfirmed);
          await loadSchoolScreen();
          return;
        }
        pending = false;
        for (const field of entry.querySelectorAll("input, button")) field.disabled = false;
        popNote(el, failText(reply), true);
      }, true);
    const dialog = overlay.querySelector(".mg-dialog"), intro = dialog.querySelector(".sch-intro"), entry = dialog.querySelector(".sch-entry");
    dialog.classList.add("sch-apply");
    const valid = () => {
      const { summary, register } = popKeys(entry);
      const submit = entry.querySelector('[data-pop="ok"]');
      const same = !!summary && summary === register;
      popNote(entry, same ? N.keysSame : "", true);
      submit.disabled = pending || !summary || !register || same;
      return !submit.disabled;
    };
    function step(enter) {
      if (!enter) {
        for (const eye of entry.querySelectorAll(".field-eye")) {
          if (eye.parentElement.querySelector("input").type === "text") actions["field-eye"](eye);
        }
      }
      if (enter && !entry.childElementCount) {
        entry.innerHTML = applicationFields(school.name);
        for (const input of entry.querySelectorAll("input")) {
          input.id = input.name;
          input.autocomplete = "off";
        }
        entry.addEventListener("input", valid);
      }
      intro.hidden = enter;
      entry.hidden = !enter;
      dialog.setAttribute("aria-label", enter ? T.applyBtn : T.applyGuide);
      dialog.scrollTop = 0;
      (enter ? entry.querySelector("input") : intro.querySelector("button")).focus();
    }
    overlay.addEventListener("keydown", event => {
      if (event.key !== "Tab") return;
      const buttons = [...dialog.querySelectorAll("button:enabled, input:enabled")].filter(e => e.getClientRects().length);
      if (event.shiftKey && event.target === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
      else if (!event.shiftKey && event.target === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
    });
  }

  function takePopup() {
    const overlay = popup(`<h2>${esc(T.takeTitle)}</h2><p class="mg-say">${esc(T.takeNote)}</p>${keyLink()}<div class="sch-dlgkeys">${keyBoxes()}</div><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-quiet" data-pop="no">${esc(T.takeNo)}</button><button type="button" class="btn" data-pop="ok">${esc(T.takeOk)}</button></div>`,
    T.takeTitle, async (what, button, el, close) => {
      if (what === "studio") return actions["link-open"]?.({ dataset: { url: STUDIO } });
      if (what === "no") {
        button.disabled = true;
        const reply = await send("/v1/data/schools/decline-handover", {});
        close();
        showToast(reply?.status === 200 ? N.declined : lost(reply) ? N.unconfirmed : failText(reply));
        await loadSchoolScreen();
        return;
      }
      if (what !== "ok") return;
      button.disabled = true;
      popNote(el, N.checkingKeys, false);
      const reply = await send("/v1/data/schools/take", { name: teacherName(), keys: popKeys(el) });
      if (reply?.status === 200) { close(); showToast(N.taken); await loadSchoolScreen(); return; }
      if (lost(reply) || reply?.body?.error === "SCHOOL_HANDOVER_GONE") { close(); showToast(lost(reply) ? N.unconfirmed : N.handoverGone); await loadSchoolScreen(); return; }
      popNote(el, failText(reply), true);
      button.disabled = false;
    });
    watchKeys(overlay, overlay.querySelector('[data-pop="ok"]'));
  }

  // 5-5: the current admin answers. Shown on opening the row and once over Home per sign-in, until answered.
  function askPopup(ask) {
    if (!ask || document.querySelector(".sch-overlay")) return;
    const body = fill(T.askBody, { "문하늘": ask.applicant.name, "청람고등학교": ask.schoolName });
    popup(`<h2>${esc(T.askTitle)}</h2><div class="sch-applicant"><b>${esc(ask.applicant.name)}</b><small>${esc(ask.applicant.email)}</small></div>`
      + `<p class="mg-say">${esc(body)}</p><p class="mg-say sch-saysub">${esc(T.askNote)}</p><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-tonal" data-pop="no">${esc(T.askNo)}</button><button type="button" class="btn" data-pop="yes">${esc(T.askOk)}</button></div>`,
    T.askTitle, async (what, button, el, close) => {
      if (!["yes", "no"].includes(what)) return;
      el.querySelectorAll("[data-pop]").forEach(b => { b.disabled = true; });
      const reply = await send("/v1/data/schools/confirm", { application: ask.id, answer: what === "yes" ? "yes" : "no" });
      close();
      showToast(reply?.status === 200 ? N.answered : lost(reply) ? N.unconfirmed : failText(reply));
      if (part() === "school") await loadSchoolScreen(); else await load("mine");
    }, true);
  }

  // SCHOOL-ADMIN-12 ③: the designated teacher did not take it; the designation stays and the admin chooses again.
  function declinedPopup(handover) {
    if (!handover || document.querySelector(".sch-overlay")) return;
    const title = fill(M.declinedTitle, { "이예시": handover.name });
    popup(`<h2>${esc(title)}</h2><div class="sch-applicant"><b>${esc(handover.name)}</b><small>${esc(handover.email)}</small></div>`
      + `<p class="mg-say">${esc(fill(M.declinedBody, { "이예시": handover.name }))}</p><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-tonal" data-pop="other">${esc(M.other)}</button><button type="button" class="btn" data-pop="again">${esc(M.again)}</button></div>`,
    title, async (what, button, el, close) => {
      if (what === "other") { close(); if (!SC.admin?.data) await load("admin"); givePopup(); return; }
      if (what !== "again") return;
      button.disabled = true;
      const reply = await send("/v1/data/schools/handover", { acct: handover.acct });
      if (reply?.status === 200 || lost(reply)) { close(); showToast(reply?.status === 200 ? N.handed : N.unconfirmed); await load("admin"); countFromReads(); return; }
      popNote(el, failText(reply), true);
      button.disabled = false;
    }, true);
  }

  function chosenPopup() {
    const data = SC.admin?.data;
    if (!data) return;
    const rows = data.chosen.map((row, index) => `<tr><td>${esc(row.name)}</td><td>${esc(row.email)}</td><td>${esc(day(row.at))}</td>`
      + `<td class="sch-tdm"><span class="sch-act"><button type="button" class="btn-tonal" data-pop="add" data-index="${index}">${esc(T.add)}</button>`
      + `<button type="button" class="btn-quiet" data-pop="noadd" data-index="${index}">${esc(M.noAdd)}</button></span></td></tr>`).join("");
    popup(`<h2>${esc(T.chose)}</h2><p class="mg-say">${esc(fill(T.choseNote, { "청람고등학교": data.school.name }))}</p>`
      + `<table class="sch-tbl"><thead><tr><th>${esc(T.colName)}</th><th>${esc(T.colAccount)}</th><th>${esc(T.colChose)}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      + `<div class="sch-popnote"></div><div class="mg-btns"><button type="button" class="btn-quiet" data-pop="close">${esc(T.close)}</button></div>`,
    T.chose, async (what, button, el, close) => {
      if (what === "close") return close();
      const row = data.chosen[Number(button.dataset.index)];
      if (!row) return;
      button.disabled = true;
      if (what === "noadd") {
        const reply = await send("/v1/data/schools/choice-dismiss", { acct: row.acct });
        if (reply?.status === 200) { button.closest("tr")?.remove(); showToast(M.dismissed); if (!el.querySelector("tbody tr")) close(); }
        else { popNote(el, lost(reply) ? N.unconfirmed : failText(reply), true); if (!lost(reply)) button.disabled = false; }
        await load("admin");
        await load("mine");
        return;
      }
      if (what !== "add") return;
      const reply = await send("/v1/data/schools/teachers-add", { rows: [{ name: row.name, email: row.email }] });
      if (!lost(reply) && reply.status === 200 && teacherResult(reply.body, 1) && !reply.body.refused.length) {
        button.closest("tr")?.remove();
        showToast(teacherSummary(reply.body.added, reply.body.updated));
        if (!el.querySelector("tbody tr")) close();
      } else {
        const unknown = lost(reply) || (reply?.status === 200 && !teacherResult(reply.body, 1));
        popNote(el, unknown ? N.unknown : reply?.status === 200 ? rowReason(reply.body.refused[0]?.reason) : failText(reply), true);
        if (!unknown) button.disabled = false;
      }
      await load("admin");
      await load("mine");
    });
  }
  const rowReason = reason => ({ "not-goedu": T.rowOnlyGoedu, "bad-email": N.rowBadEmail, "no-name": N.rowNoName,
    "admin-elsewhere": N.rowAdminElsewhere, "member-elsewhere": N.rowMemberElsewhere, duplicate: N.duplicate }[reason] || "");
  // Only a complete partition of the request can authorize clearing its cells. Older servers
  // returned just added and refused. Do not interpret a missing or repeated refusal as success.
  function teacherResult(body, size) {
    if (!body || !Array.isArray(body.refused)) return false;
    const { added, updated = 0, unchanged = 0, refused } = body;
    return [added, updated, unchanged].every(n => Number.isInteger(n) && n >= 0)
      && added + updated + unchanged + refused.length === size
      && refused.every(r => Number.isInteger(r?.index) && r.index >= 0 && r.index < size && rowReason(r.reason))
      && new Set(refused.map(r => r.index)).size === refused.length;
  }
  const teacherSummary = (added, updated) => [
    added && fill(T.added, { "12명": `${added}명` }),
    updated && N.updated.replace("{count}", String(updated)),
  ].filter(Boolean).join(" ") || T.keySaved;

  // 5-1: a sheet with exactly two columns, typed or pasted from Excel (tab-separated lines).
  function addPopup() {
    const rows = 9;
    const context = googleListContext(), school = SC.admin?.data?.school?.code;
    let busy = false, unknown = [], lastFocus = null;
    const clear = row => row.tr.querySelectorAll("input").forEach(input => { input.value = ""; });
    const issues = new Map();
    function explain() {
      const groups = [];
      for (const [index, text] of [...issues].sort(([a], [b]) => a - b)) {
        const prev = groups[groups.length - 1];
        if (prev && prev.end === index && prev.text === text) prev.end++;
        else groups.push({ start: index + 1, end: index + 1, text });
      }
      overlay.querySelector(".sch-sheetbad").innerHTML = groups.map(({ start, end, text }) => {
        const number = start === end ? String(start) : `${start}–${end}`;
        return `<p>${esc(fill(T.rowBad, { "3": number, "goedu.kr 계정만 추가할 수 있어요.": text }))}</p>`;
      }).join("");
    }
    function mark(row, text) {
      row.tr.classList.toggle("bad", !!text);
      if (text) issues.set(row.index, text);
      else issues.delete(row.index);
    }
    const line = i => `<tr><td class="rn">${i + 1}</td><td><input class="sch-cell" name="sname-${i}" aria-label="${esc(T.colName)} ${i + 1}"></td>`
      + `<td><input class="sch-cell" name="smail-${i}" aria-label="${esc(T.colGoedu)} ${i + 1}"></td></tr>`;
    const overlay = popup(`<h2>${esc(T.addTitle)}</h2><p class="mg-say">${esc(T.addNote)}</p>`
      + `<div class="sch-sheet"><table><colgroup><col class="c-rn"><col class="c-name"><col></colgroup>`
      + `<thead><tr><th class="rn"></th><th>${esc(T.colName)}</th><th>${esc(T.colGoedu)}</th></tr></thead><tbody>${Array.from({ length: rows }, (_, i) => line(i)).join("")}</tbody></table></div>`
      + `<div class="sch-sheetbad" role="status"></div><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-quiet" data-pop="cancel">취소</button><button type="button" class="btn" data-pop="ok">${esc(T.add)}</button></div>`
      + `<div class="sch-discard" hidden><p id="sch-discard-note" role="alert"></p><div class="mg-btns"><button type="button" class="btn-quiet" data-pop="discard">입력 버리기</button>`
      + `<button type="button" class="btn" data-pop="keep" aria-describedby="sch-discard-note">계속 편집</button></div></div>`,
    T.addTitle, async (what, button, el, close) => {
      if (busy || googleListContext() !== context) return;
      const confirm = el.querySelector(".sch-discard"), actions = el.querySelector(".mg-btns");
      const sheet = el.querySelector(".sch-sheet");
      if (!confirm.hidden) {
        if (what === "discard") return close();
        confirm.hidden = true;
        sheet.inert = actions.hidden = false;
        lastFocus?.focus();
        return;
      }
      const trs = [...el.querySelectorAll(".sch-sheet tbody tr")];
      const filled = trs.map((tr, index) => ({ tr, index, name: tr.querySelector('input[name^="sname-"]').value.trim(), email: tr.querySelector('input[name^="smail-"]').value.trim() }))
        .filter(row => row.name || row.email);
      if (what === "cancel") {
        if (!filled.length) return close();
        lastFocus = document.activeElement;
        confirm.querySelector("p").textContent = N.discard.replace("{count}", String(filled.length));
        sheet.inert = actions.hidden = true;
        confirm.hidden = false;
        confirm.querySelector('[data-pop="keep"]').focus();
        return;
      }
      if (what !== "ok" || !filled.length) return;
      const current = () => el.isConnected && googleListContext() === context && SC.admin?.data?.school?.code === school;
      if (!current()) return;
      popNote(el, "");
      const inputs = [...sheet.querySelectorAll("input")];
      const cancel = actions.querySelector('[data-pop="cancel"]');
      busy = cancel.disabled = button.disabled = true;
      inputs.forEach(input => { input.readOnly = true; });
      try {
        // A lost reply switches the primary action to a read. Only a fresh admin list for
        // this school can resolve those rows, and the read itself never resends the draft.
        if (unknown.length) {
          const read = await load("admin");
          if (!current()) return;
          if (read?.phase !== "ready" || !Array.isArray(read.data?.teachers)
            || !read.data.teachers.every(row => typeof row?.email === "string" && typeof row.name === "string")) {
            popNote(el, N.unknown, true);
            return;
          }
          const names = new Map(read.data.teachers.map(row => [row.email.toLowerCase(), row.name]));
          unknown.forEach(row => {
            if (names.get(row.email.toLowerCase()) === row.name.replace(/\s+/g, " ")) clear(row);
            mark(row, "");
          });
          unknown = [];
          explain();
          if (inputs.every(input => !input.value.trim())) { showToast(T.keySaved); close(); }
          return;
        }
        const counts = new Map();
        for (const row of filled) {
          const email = row.email.toLowerCase();
          if (email) counts.set(email, (counts.get(email) || 0) + 1);
        }
        issues.clear();
        trs.forEach(tr => tr.classList.remove("bad"));
        const ready = filled.filter(row => {
          if (!row.email || counts.get(row.email.toLowerCase()) === 1) return true;
          mark(row, N.duplicate);
          return false;
        });
        let added = 0, updated = 0;
        for (let start = 0; start < ready.length; start += 100) {
          const part = ready.slice(start, start + 100);
          const reply = await send("/v1/data/schools/teachers-add", { rows: part.map(row => ({ name: row.name, email: row.email })) });
          if (!current()) return;
          if (lost(reply) || reply.status !== 200 || !teacherResult(reply.body, part.length)) {
            if (lost(reply) || reply?.status === 200) unknown = part;
            const reason = unknown.length ? N.unknown : failText(reply);
            part.forEach(row => mark(row, reason));
            ready.slice(start + part.length).forEach(row => mark(row, N.unsent));
            break;
          }
          added += reply.body.added;
          updated += reply.body.updated || 0;
          const refusedAt = new Map(reply.body.refused.map(r => [r.index, r.reason]));
          part.forEach((row, i) => {
            if (refusedAt.has(i)) mark(row, rowReason(refusedAt.get(i)));
            else clear(row);
          });
        }
        explain();
        if (added || updated || !issues.size) showToast(teacherSummary(added, updated));
        if (!issues.size) close();
        else el.querySelector("tr.bad input")?.focus();
        if (ready.length && !unknown.length) await load("admin");
      } finally {
        busy = cancel.disabled = button.disabled = false;
        inputs.forEach(input => { input.readOnly = !!unknown.length; });
        button.textContent = unknown.length ? N.readAgain : T.add;
        if (el.isConnected && unknown.length) button.focus();
      }
    });
    overlay.addEventListener("keydown", event => {
      if (event.key !== "Tab") return;
      const controls = overlay.querySelectorAll(".sch-sheet:not([inert]) input, .mg-btns:not([hidden]) button:not(:disabled):not(.sch-discard[hidden] *)");
      const first = controls[0], last = controls[controls.length - 1];
      if (!first || event.target !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    });
    overlay.addEventListener("paste", event => {
      const cell = event.target?.closest?.(".sch-cell");
      if (cell?.readOnly) { event.preventDefault(); return; }
      const text = event.clipboardData?.getData("text") || "";
      if (!cell || !/[\t\n]/.test(text)) return;
      event.preventDefault();
      const grid = text.replace(/\r/g, "").split("\n").filter((line, i, all) => line || i < all.length - 1).map(line => line.split("\t"));
      const tbody = overlay.querySelector(".sch-sheet tbody");
      const startRow = Number(cell.name.split("-")[1]), startCol = cell.name.startsWith("smail") ? 1 : 0;
      grid.forEach((cols, r) => {
        const index = startRow + r;
        while (tbody.children.length <= index) {
          const i = tbody.children.length;
          tbody.insertAdjacentHTML("beforeend", line(i));
        }
        cols.slice(0, 2 - startCol).forEach((value, c) => {
          const name = (startCol + c === 0 ? "sname-" : "smail-") + index;
          const input = tbody.querySelector(`input[name="${name}"]`);
          if (input) input.value = value.trim();
        });
      });
    });
  }

  // 5-3: one registered teacher, then [넘기기].
  function givePopup() {
    const data = SC.admin?.data;
    if (!data) return;
    const others = data.teachers.filter(row => !row.admin);
    const list = others.length
      ? `<ul class="mg-picks sch-picks">${others.map(row => `<li class="mg-pick sch-pickrow"><label><input type="radio" name="sch-give" value="${esc(row.acct)}">`
        + `<span class="mg-pick-t"><b>${esc(row.name)}</b><small>${esc(row.email)}</small></span></label></li>`).join("")}</ul>`
      : `<p class="sub">${esc(N.noOther)}</p>`;
    const overlay = popup(`<h2>${esc(T.giveBtn)}</h2><p class="mg-say">${esc(T.giveNote)}</p>${list}<div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-quiet" data-pop="cancel">취소</button><button type="button" class="btn" data-pop="ok" disabled>${esc(T.giveOk)}</button></div>`,
    T.giveBtn, async (what, button, el, close) => {
      if (what === "cancel") return close();
      const acct = el.querySelector('input[name="sch-give"]:checked')?.value;
      if (what !== "ok" || !acct) return;
      button.disabled = true;
      const reply = await send("/v1/data/schools/handover", { acct });
      if (reply?.status === 200 || lost(reply)) { close(); showToast(reply?.status === 200 ? N.handed : N.unconfirmed); await load("admin"); return; }
      popNote(el, failText(reply), true);
      button.disabled = false;
    });
    overlay.addEventListener("change", () => {
      overlay.querySelectorAll(".sch-pickrow").forEach(li => li.classList.toggle("on", Boolean(li.querySelector("input:checked"))));
      overlay.querySelector('[data-pop="ok"]').disabled = !overlay.querySelector('input[name="sch-give"]:checked');
    });
  }

  function removePopup(row) {
    popup(`<h2>${esc(T.remove)}</h2><p class="mg-say">${esc(fill(N.removeAsk, { "정하늘": row.name }))}</p><p class="mg-say sch-saysub">${esc(row.email)}</p><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-quiet" data-pop="cancel">취소</button><button type="button" class="btn" data-pop="ok">${esc(N.removeOk)}</button></div>`,
    T.remove, async (what, button, el, close) => {
      if (what !== "ok") return close();
      button.disabled = true;
      const reply = await send("/v1/data/schools/teachers-remove", { acct: row.acct });
      if (reply?.status === 200 || lost(reply)) { close(); if (lost(reply)) showToast(N.unconfirmed); await load("admin"); return; }
      popNote(el, failText(reply), true);
      button.disabled = false;
    });
  }

  function revokePopup(row) {
    const trial = SC.owner?.data?.mode !== "on";
    popup(`<h2>${esc(M.revokeTitle)}</h2><div class="sch-applicant"><b>${esc(row.schoolName)} · ${esc(row.admin.name)}</b><small>${esc(row.admin.email)}</small></div>`
      + `<p class="mg-say">${esc(fill(M.revokeBody, { "최예시": row.admin.name, "청람고등학교": row.schoolName }))}</p>`
      + `<p class="mg-say">${esc(trial ? `${M.revokeTrial} ${M.revokeAfter}` : M.revokeAfter)}</p>`
      + `<p class="mg-say sch-saysub">${esc(fill(M.revokeNext, { "최예시": row.admin.name }))}</p><div class="sch-popnote"></div>`
      + `<div class="mg-btns"><button type="button" class="btn-quiet" data-pop="cancel">취소</button><button type="button" class="btn" data-pop="ok">${esc(M.revokeOk)}</button></div>`,
    M.revokeTitle, async (what, button, el, close) => {
      if (what !== "ok") return close();
      button.disabled = true;
      const reply = await send("/v1/data/schools/admin-revoke", { school: row.school });
      if (reply?.status === 200 || lost(reply)) { close(); showToast(reply?.status === 200 ? M.revoked : N.unconfirmed); await load("owner"); return; }
      popNote(el, failText(reply), true);
      button.disabled = false;
    });
  }

  // ---------- screen actions (the window's buttons; popups handle their own) ----------
  bindActions({
    "school-apply-open": () => applyPopup(),
    "school-take-open": () => takePopup(),
    "school-ask-open": () => { const ask = SC.mine?.data?.confirmForMe?.[0]; if (ask) askPopup(ask); },
    "school-chosen-open": () => chosenPopup(),
    "school-add-open": () => addPopup(),
    "school-timetable-open": () => timetablePopup(),
    "school-give-open": () => givePopup(),
    "school-page": el => {
      if (el.getAttribute("aria-disabled") === "true") return;
      SC.page = Number(el.dataset.page) || 1;
      paint();
    },
    "school-remove": el => {
      if (el.dataset.why) { showToast(el.dataset.why); return; }
      const row = SC.admin?.data?.teachers.find(item => item.acct === el.dataset.acct);
      if (row) removePopup(row);
    },
    "school-declined-open": () => { const h = SC.admin?.data?.handover; if (h?.declined) declinedPopup(h); },
    "school-hand-again": async el => {
      const h = SC.admin?.data?.handover;
      if (!h?.acct) return;
      el.disabled = true;
      const reply = await send("/v1/data/schools/handover", { acct: h.acct });
      showToast(reply?.status === 200 ? N.handed : lost(reply) ? N.unconfirmed : failText(reply));
      await load("admin");
    },
    "school-revoke": el => {
      const row = SC.owner?.data?.admins?.find(item => item.school === el.dataset.school);
      if (row) revokePopup(row);
    },
    "school-mode": async el => {
      if (el.dataset.why) { showToast(el.dataset.why); return; }
      const value = el.dataset.mode;
      if (!value || SC.owner?.data?.mode === value) return;
      el.disabled = true;
      const reply = await send("/v1/data/schools/mode-set", { mode: value });
      if (reply?.status === 200) {
        showToast(M.modeSaved);
        if (S.google) {
          const enabled = ["trial", "on"].includes(reply.body.mode);
          adoptGoogleStatus({ ...S.google, schoolMode: reply.body.mode, schoolFeatures: enabled, timetable: enabled && S.google.timetable === true });
          checkGoogleOnReturn().catch(reportBackgroundFailure);
        }
        render();
      } else showToast(lost(reply) ? N.unconfirmed : failText(reply));
      await load("owner");
    },
    "school-hand-cancel": async () => {
      const reply = await send("/v1/data/schools/handover-cancel", {});
      showToast(reply?.status === 200 ? N.handCancelled : lost(reply) ? N.unconfirmed : failText(reply));
      await load("admin");
    },
    "school-key-check": async el => {
      const purpose = KEY_ROWS.some(entry => entry.purpose === el.dataset.purpose) ? el.dataset.purpose : "";
      SC.keyBusy = SC.keyBusy || {}; SC.keyNote = SC.keyNote || {}; SC.keyCheck = SC.keyCheck || {};
      if (!purpose || SC.keyBusy[purpose]) return;
      SC.keyBusy[purpose] = "check";
      delete SC.keyNote[purpose];
      paint();
      // The press may stop on this PC (the bridge refused it): that is said as such, not as a lost connection (C11).
      let reply = null, thrown = false;
      try { reply = await call("data_call", "/v1/data/schools/keys-check", { purpose }); } catch (error) {
        if (error instanceof StaleAccountResponse) { delete SC.keyBusy[purpose]; paint(); return; }
        console.error(error);
        thrown = true;
      }
      if (reply?.status === 401) checkGoogleOnReturn().catch(reportBackgroundFailure);
      delete SC.keyBusy[purpose];
      const body = reply?.status === 200 ? reply.body : null;
      if (body?.keys && SC.admin?.data) SC.admin.data.keys = body.keys;
      const result = ["ok", "rejected", "unchecked", "missing"].includes(body?.result) ? body.result : "";
      if (result === "ok" || result === "rejected") SC.keyCheck[purpose] = { result, at: new Date(), savedAt: body.keys?.[purpose]?.savedAt };
      else delete SC.keyCheck[purpose];
      // "Google에서 확인하지 못했어요" only when the server asked Google (C11); any other reply says its own reason.
      const code = String(reply?.body?.error || "");
      if (result === "unchecked") SC.keyNote[purpose] = { kind: "n", text: "Google에서 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
      else if (!result) {
        // A reason the server named comes first (SCHOOL_OFF is a 503 with a reason); only no answer at all is a lost connection.
        SC.keyNote[purpose] = thrown ? { kind: "y", text: "키를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." }
          : code === "AI_KEY_CHECK_TOO_SOON" ? { kind: "n", text: "잠시 뒤 다시 눌러 주세요." }
          : code === "NOTE_AI_KEY_UNREADABLE" ? { kind: "y", text: "저장된 키를 서버에서 열지 못했어요." }
          : refusals(code) || reply?.status === 401 ? { kind: "y", text: failText(reply) }
          : lost(reply) || reply.status >= 500 ? { kind: "n", text: SERVER_UNREACHABLE_TEXT }
          : { kind: "y", text: "키를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
        if (roleGone(reply)) { setTimeout(refreshNow, 0); await load("admin"); }
      }
      paint();
      countFromReads();
    },
    "school-key-save": async el => {
      const purpose = KEY_ROWS.some(entry => entry.purpose === el.dataset.purpose) ? el.dataset.purpose : "";
      const box = document.querySelector(`.skeys input[name="skey-${purpose}"]`);
      const key = String(box?.value || "").trim();
      SC.keyBusy = SC.keyBusy || {}; SC.keyNote = SC.keyNote || {}; SC.keyTyped = SC.keyTyped || {};
      if (!purpose || SC.keyBusy[purpose]) return;
      if (!key || key === AI_KEY_SAVED_MASK) { showToast("먼저 키를 칸에 붙여 넣어 주세요."); return; }
      SC.keyTyped[purpose] = key;
      SC.keyBusy[purpose] = "save";
      if (SC.keyCheck) delete SC.keyCheck[purpose];
      SC.keyNote[purpose] = { kind: "n", text: "Google에 키를 확인하고 저장하는 중이에요…" };
      paint();
      const reply = await send("/v1/data/schools/key-save", { purpose, key });
      delete SC.keyBusy[purpose];
      if (reply?.status === 200) {
        delete SC.keyNote[purpose]; delete SC.keyTyped[purpose];
        if (SC.admin?.data) SC.admin.data.keys = reply.body.keys;
        paint();
        countFromReads();
        showToast("키를 저장했어요");
        return;
      }
      SC.keyNote[purpose] = lost(reply) ? { kind: "n", text: N.unconfirmed } : { kind: "y", text: failText(reply) };
      if (lost(reply)) { delete SC.keyTyped[purpose]; await load("admin"); } else paint();
    },
    "school-fb-send": async el => {
      const box = document.querySelector('textarea[name="school-feedback"]');
      const text = String(box?.value || "").trim();
      if (!text) { showToast(N.fbEmpty); return; }
      // The same text keeps its request id, so a lost answer pressed again is stored once (the server's request record).
      if (SC.fbFor !== text) { SC.fbFor = text; SC.fbId = "fb-" + crypto.randomUUID().replace(/-/g, ""); }
      el.disabled = true;
      const reply = await send("/v1/data/feedback/send", { text, name: teacherName(), requestId: SC.fbId });
      el.disabled = false;
      if (reply?.status === 200) { SC.fbText = ""; SC.fbFor = ""; showToast(N.fbSentToast); await load("feedback"); return; }
      showToast(lost(reply) ? N.unconfirmed : failText(reply));
    },
    "school-approve": async el => {
      el.disabled = true;
      const reply = await send("/v1/data/schools/approve", { application: el.dataset.id });
      showToast(reply?.status === 200 ? N.approved : lost(reply) ? N.unconfirmed : failText(reply));
      await load("owner");
    },
    "school-refuse": async el => {
      const reply = await send("/v1/data/schools/refuse", { application: el.dataset.id });
      showToast(reply?.status === 200 ? N.refusedToast : lost(reply) ? N.unconfirmed : failText(reply));
      await load("owner");
    },
    "school-fb-check": async el => {
      el.disabled = true;
      const reply = await send("/v1/data/feedback/check", { id: el.dataset.id });
      if (reply?.status !== 200) showToast(lost(reply) ? N.unconfirmed : failText(reply));
      await load("owner");
    },
    "school-dir-reload": async el => {
      el.disabled = true;
      const reply = await send("/v1/data/schools/directory-reload", {});
      if (reply?.status === 200) { SC.dir = null; showToast(fill(N.loaded, { "2,682": Number(reply.body.count).toLocaleString("en-US") })); }
      else showToast(lost(reply) ? N.unconfirmed : failText(reply));
      await load("owner");
    },
  });
  document.addEventListener("input", event => {
    const target = event.target;
    if (target?.name === "school-feedback") SC.fbText = target.value;
    if (target?.closest?.(".skeys") && String(target.name || "").startsWith("skey-")) {
      if (target.value.includes("*")) target.value = target.value.replace(/\*/g, "");
      SC.keyTyped = SC.keyTyped || {};
      SC.keyTyped[target.name.slice(5)] = target.value;
    }
  });
  document.addEventListener("focusin", event => {
    const box = event.target;
    if (box?.closest?.(".skeys") && String(box.name || "").startsWith("skey-") && box.value === AI_KEY_SAVED_MASK) {
      requestAnimationFrame(() => { if (box.value === AI_KEY_SAVED_MASK) box.select(); });
    }
  });

  // ---------- 내 정보: the school picker ----------
  // The visible box searches the Gyeonggi list; the chosen name goes into the hidden 학교명 field, which 내 정보 saves as
  // before. The choice itself is sent to the server when a school is picked (schools/choose).
  function pickerHtml(value, disabled) {
    const error = typeof fieldError === "function" ? fieldError("학교명") : "";
    const note = error ? `<span class="field-error">${esc(error)}</span>` : SC.pickNote ? `<span class="hint ${SC.pickNote.warn ? "sch-warnhint" : ""}">${esc(SC.pickNote.text)}</span>` : `<span class="hint">${esc(T.pickHint)}</span>`;
    return `<div class="field sch-pick${error ? " has-error" : ""}"><input type="hidden" name="학교명" value="${esc(value || "")}">`
      + `<input type="text" class="sch-pickbox" name="school-search" value="${esc(value || "")}" placeholder="${esc(T.pickPh)}" aria-label="학교 이름" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off"${error ? ' aria-invalid="true"' : ""}${disabled ? " disabled" : ""}>`
      + `<div class="sch-drop" hidden></div>${note}</div>`;
  }
  const ownerBanner = () => (SC.movedBanner ? `<div class="banner ok sch-owner"><span>${esc(T.ownerSentence)}</span></div>` : "");
  function closeDrop(drop) {
    const box = drop.parentElement.querySelector(".sch-pickbox");
    drop.hidden = true;
    box.setAttribute("aria-expanded", "false");
    box.removeAttribute("aria-controls");
    box.removeAttribute("aria-activedescendant");
    box.value = drop.parentElement.querySelector('input[name="학교명"]').value;
  }
  function drawDrop(box) {
    const drop = box.parentElement.querySelector(".sch-drop");
    if (!drop) return;
    const dir = SC.dir;
    drop.hidden = false;
    box.setAttribute("aria-expanded", "true");
    box.removeAttribute("aria-activedescendant");
    box.removeAttribute("aria-controls");
    if (!dir || dir.phase === "pending") { drop.innerHTML = `<div class="sch-drop-head" role="status">확인 중…</div>`; return; }
    if (dir.phase === "failed") {
      const reason = dir.reply?.body?.error === "SCHOOL_DIRECTORY_EMPTY" ? N.dirEmpty : N.pickFailed;
      drop.innerHTML = `<div class="sch-drop-error"><span role="status"><b>${esc(reason)}</b><br>${esc(N.pickKept)}</span>`
        + `<button type="button" class="btn-tonal" data-school-retry>${esc(N.readAgain)}</button></div>`;
      drop.scrollIntoView({ block: "nearest" });
      return;
    }
    const text = box.value.trim();
    const all = dir.data.schools;
    const hits = text ? all.filter(row => row.name.includes(text)) : all;
    const head = text ? fill(T.pickFound, { "청람": text, "3곳": `${hits.length}곳` }) : fill(T.pickAll, { "2,682": all.length.toLocaleString("en-US") });
    const shown = hits;
    drop.innerHTML = `<div class="sch-drop-head" role="status" id="sch-results-title">${esc(head)}</div><div class="sch-drop-list" role="listbox" id="sch-results" aria-labelledby="sch-results-title">`
      + (shown.length ? shown.map((row, i) => {
        const at = text ? row.name.indexOf(text) : -1;
        const label = at >= 0 ? `${esc(row.name.slice(0, at))}<b>${esc(text)}</b>${esc(row.name.slice(at + text.length))}` : esc(row.name);
        const meta = [row.kind, shortOffice(row.office)].filter(Boolean).join(" · ");
        return `<div class="sch-opt${i === 0 ? " on" : ""}" role="option" id="sch-opt-${i}" aria-selected="${i === 0}" data-code="${esc(row.code)}" data-name="${esc(row.name)}"><span>${label}</span><small>${esc(meta)}</small></div>`;
      }).join("") : `<div class="sch-drop-head">${esc(T.pickNone)}</div>`) + `</div>`;
    box.setAttribute("aria-controls", "sch-results");
    if (shown.length) box.setAttribute("aria-activedescendant", "sch-opt-0");
    drop.scrollIntoView({ block: "nearest" });
  }
  async function pick(code, name) {
    const box = document.querySelector(".sch-pickbox"), hidden = document.querySelector('.sch-pick input[name="학교명"]');
    const reply = await send("/v1/data/schools/choose", { school: code, name: teacherName() });
    if (reply?.status === 200) {
      SC.pickNote = null;
      SC.movedBanner = Boolean(reply.body.waitingForAdmin);
      SC.mine = null;
      if (hidden) { hidden.value = name; hidden.dispatchEvent(new Event("input", { bubbles: true })); }
      if (box) box.value = name;
      S.draft.profile["학교명"] = name;
      markEditDirtyField("학교명");
      autoSaveEdit().catch(reportBackgroundFailure);
      render();
      return;
    }
    SC.pickNote = { text: reply?.body?.error === "SCHOOL_ADMIN_HAND_OVER_FIRST" ? T.moveBlock : lost(reply) ? N.unconfirmed : N.chooseFail, warn: true };
    if (box && hidden) box.value = hidden.value;
    render();
  }
  document.addEventListener("focusin", event => {
    const box = event.target;
    if (!box?.classList?.contains("sch-pickbox")) return;
    if (!SC.dir) readPicker();
    drawDrop(box);
  });
  function readPicker() {
    loadDir().then(dir => {
      const box = document.activeElement;
      if (dir && box?.classList?.contains("sch-pickbox") && !box.parentElement.querySelector(".sch-drop").hidden) drawDrop(box);
    }).catch(reportBackgroundFailure);
  }
  document.addEventListener("click", event => {
    const retry = event.target?.closest?.("[data-school-retry]");
    if (retry) {
      const box = retry.closest(".sch-pick").querySelector(".sch-pickbox");
      readPicker();
      box.focus();
      return;
    }
    const box = event.target;
    if (box?.classList?.contains("sch-pickbox") && box.parentElement.querySelector(".sch-drop").hidden) drawDrop(box);
  });
  document.addEventListener("input", event => { if (event.target?.classList?.contains("sch-pickbox")) drawDrop(event.target); });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.target?.closest?.(".sch-overlay")) {
      const sheet = document.querySelector(".sch-overlay:has(.sch-sheet)");
      if (sheet) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isComposing) sheet.querySelector('[data-pop="cancel"]').click();
        return;
      }
    }
    const field = event.target?.closest?.(".sch-pick");
    if (!field) return;
    if (event.isComposing) { if (event.key === "Escape") event.stopPropagation(); return; }
    const box = field.querySelector(".sch-pickbox"), drop = field.querySelector(".sch-drop");
    if (event.key === "Escape" && !drop.hidden) {
      event.preventDefault();
      event.stopPropagation();
      box.focus();
      closeDrop(drop);
      return;
    }
    if (event.target !== box) return;
    if (drop.hidden) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); drawDrop(box); }
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    const opts = [...(drop?.querySelectorAll(".sch-opt") || [])];
    const at = opts.findIndex(opt => opt.classList.contains("on"));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(opts.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)));
      if (opts[at]) { opts[at].classList.remove("on"); opts[at].setAttribute("aria-selected", "false"); }
      if (opts[next]) {
        opts[next].classList.add("on");
        opts[next].setAttribute("aria-selected", "true");
        box.setAttribute("aria-activedescendant", opts[next].id);
      }
      opts[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && opts[at]) {
      event.preventDefault();
      closeDrop(drop);
      pick(opts[at].dataset.code, opts[at].dataset.name).catch(reportBackgroundFailure);
    }
  }, true);
  document.addEventListener("mousedown", event => {
    const opt = event.target?.closest?.(".sch-opt");
    if (opt) {
      event.preventDefault();
      closeDrop(opt.closest(".sch-drop"));
      pick(opt.dataset.code, opt.dataset.name).catch(reportBackgroundFailure);
      return;
    }
    if (!event.target?.closest?.(".sch-pick")) document.querySelectorAll(".sch-drop:not([hidden])").forEach(closeDrop);
  });
  // The visible box is a search box: leaving it puts back the saved name, so free text is never saved.
  document.addEventListener("focusout", event => {
    const field = event.target?.closest?.(".sch-pick");
    if (!field) return;
    setTimeout(() => {
      if (field.isConnected && !field.contains(document.activeElement)) closeDrop(field.querySelector(".sch-drop"));
    }, 0);
  });

  // ---------- hooks for app.js ----------
  // Once per sign-in (account context): an answer waiting for this account opens over Home (5-5; no polling).
  function statusSeen() {
    SC.checkTimetable?.();
    if (!shown()) return;
    const context = googleListContext();
    if (SC.askedFor === context) return;
    SC.askedFor = context;
    load("mine").then(read => {
      if (read?.phase !== "ready") { if (SC.askedFor === context) SC.askedFor = ""; return; }
      if (read.data.confirmForMe?.length && S.mode !== "edit") { askPopup(read.data.confirmForMe[0]); return; }
      if (read.data.adminOf && S.mode !== "edit") { SC.wantDeclined = true; load("admin").catch(reportBackgroundFailure); }
    }).catch(reportBackgroundFailure);
  }
  function rowChanged(id) {
    if (id !== "identity") SC.movedBanner = false;
    if (["school", "feedback", "owner"].includes(id)) SC.readOnShow = id;
  }
  function rowState(id) {
    if (id === "school") {
      const n = Number(S.google?.schoolAlerts);
      return Number.isInteger(n) && n > 0 ? { kind: "y", label: "확인 필요", count: n } : null;
    }
    if (id === "owner") {
      const count = ownerCount();
      return count && count.total > 0 ? { kind: "y", label: "확인 필요", count: count.total,
        tip: ownerTip(count) } : null;
    }
    return null;
  }
  window.TMSchool = { shown, ownerShown, regionHtml, refreshNow, pickerHtml, ownerBanner, statusSeen, rowState, rowChanged,
    names: { school: T.menuSchool, feedback: T.menuFeedback, owner: T.menuOwner } };
})();
