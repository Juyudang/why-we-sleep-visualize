// 04 저녁의 빛
// 지금 조작 상태 → 결과를 내는 순수 함수 하나(evaluate)와, 그 결과를 장면 · 계기반 · 곡선에 옮기는 그리기로 이뤄진다.
// 그리기는 공용 도구(shared.js의 WWS)로 짓는다. 다른 장면을 지을 때의 본보기다.
// 난수도 시간 적분도 없다. 조작할 때마다 전부 다시 계산한다.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 공용 파일이 옛 캐시로 떴으면 여기서 멈춘다(모든 페이지 스크립트의 첫머리가 같다).
  // 그대로 가면 "undefined is not a function" 같은, 원인을 알 수 없는 오류가 난다.
  if (!WWS || !(WWS.version >= 3)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const {
    clamp, create, josa, formatDuration, formatHour, formatClock, formatPercent,
    bindSlider, bindSegmented, bindSwitch, bindTry, pressed, sameState, showDelta, observeWidth,
    token, mixColors, flash, chart,
  } = WWS;

  // ══ 튜닝 상수 ═══════════════════════════════════════════════
  // 모델의 수치는 작성자가 체감을 재며 맞춘 값이다. 다시 맞추지 않는다.

  // lux는 기구의 밝기가 아니라 소파에 앉은 사람 눈높이에 닿는 조도다(거리까지 반영).
  // melanopic은 그 빛이 시교차상핵을 때리는 정도(2700K 0.4대, 6500K 0.8대).
  // roomLux는 방을 밝히는 몫으로, 방 그림의 밝기만 정하고 멜라토닌 계산에는 들어가지 않는다.
  // 화면은 눈만 때리고 방은 거의 못 밝히므로 둘을 따로 둔다. 이 화면의 주제가 여기서 나온다.
  const sources = {
    ceiling: { name: "천장 LED 조명", lux: 110, melanopic: 0.78, roomLux: 120, glow: "--glow-led" },
    lamp: { name: "노란 스탠드", lux: 46, melanopic: 0.42, roomLux: 52, glow: "--glow-lamp" },
    screen: { name: "아이패드", lux: 34, melanopic: 0.85, roomLux: 4, glow: "--glow-screen" },
    window: { name: "창밖 가로등", lux: 13, melanopic: 0.72, roomLux: 14, glow: "--glow-street" },
    mood: { name: "무드등", lux: 6, melanopic: 0.18, roomLux: 8, glow: "--glow-mood" },
  };
  const sourceOrder = ["ceiling", "lamp", "screen", "window", "mood"];
  // 전부 켰을 때의 합. 광원끼리 견주는 막대의 기준으로만 쓴다.
  const maxMelanopic = sourceOrder.reduce((sum, key) => sum + sources[key].lux * sources[key].melanopic, 0);
  const maxEyeLux = Math.max(...sourceOrder.map((key) => sources[key].lux));

  // 야간 모드는 화면이 어두워지는 것이 아니라 청색이 빠지는 것이다. 그래서 0이 되지 않는다.
  const nightShift = { melanopic: 0.42, luxScale: 0.88, glow: "--glow-screen-night" };
  // 일반 커튼은 쳐도 38%가 샌다. 암막으로 바꿔야 0이 된다.
  const curtains = { sheer: { blocks: 0.62 }, blackout: { blocks: 1 } };

  const response = { half: 60, exponent: 1.2, max: 0.9 };
  const referenceExposure = 2; // 책이 인용한 실험의 노출 길이(시간)
  // residualMinutes(그만둔 뒤에도 며칠 남는 지연)는 연구 수치로, 문구에만 쓰고 계산에는 넣지 않는다.
  const hangover = { supGain: 1.12, extraDelayHours: 0.4, residualMinutes: 90 };
  // 시간축은 19시부터 다음 날 5시. 옛 축(20시~)에서는 노출 3시간 초과분이 그림 밖으로 잘렸다.
  const night = { start: 19, end: 29, bedtime: 23, onset: 21.4, riseWidth: 0.55, fallHour: 27.6, fallWidth: 0.7 };
  const outcome = { maxDelayHours: 2.6, baseLatency: 14, latencyGain: 52, baseChance: 0.94, chanceExponent: 0.85, maxRemLoss: 24 };
  // 지수를 1보다 작게 둬야 마지막 한 등을 껐을 때 비로소 깜깜해진다. 사람 눈의 밝기 감각도 그렇게 생겼다.
  // fillShare: 방을 고르게 채우는 몫. 나머지 밝기는 광원마다의 빛 웅덩이가 만든다(그래야 방에 깊이가 생긴다).
  const room = { fullLux: 200, exponent: 0.45, maxShade: 0.9, fillShare: 0.34 };
  const readingLux = 7; // 종이책을 읽을 수 있는 최소 방 밝기. 무드등 하나(8)는 읽을 수 있는 쪽이다.
  const statusLevels = { dark: 3, dim: 20, lit: 60 }; // 청색광 합계의 구간. dim은 "이미 어두운 방"의 기준이기도 하다.

  const defaults = {
    ceiling: true, lamp: true, mood: false,
    window: true,          // true = 커튼 열림
    screen: "tablet",      // "tablet" | "book". 끄기는 없다. 책이 비교한 두 조건이 그대로 남는다.
    hours: 2, brightness: 100,
    nightShift: false, blackout: false, repeatNights: false,
  };

  // 지름길(장면 밑의 단추). 이름이 말하는 대로 '조명'만 바꾼다. 슬라이더와 5일 반복은 건드리지 않는다
  // (기획서 5절: "모두 끄기"는 노출 시간·야간 모드·반복을 그대로 둔다). reset만 전부 되돌린다.
  const presets = {
    tabletOnly: { ceiling: false, lamp: false, mood: false, window: true, blackout: false, screen: "tablet", nightShift: false },
    nightShift: { ceiling: false, lamp: false, mood: false, window: true, blackout: false, screen: "tablet", nightShift: true },
    bookAndMood: { ceiling: false, lamp: false, mood: true, window: false, blackout: true, screen: "book" },
    // 암막까지 친다. 일반 커튼이 남으면 0이 되지 않는다. 0은 진짜 0이어야 한다.
    allOff: { ceiling: false, lamp: false, mood: false, window: false, blackout: true, screen: "book" },
    reset: defaults,
  };
  const lightKeys = ["ceiling", "lamp", "mood", "window", "blackout", "screen", "nightShift"];
  // 해보기는 지름길과 다르다. 옆의 글이 수치를 약속하므로("방은 10분의 1로", "4분의 1 넘게") 상태 '전체'를 정한다.
  // 조명만 바꾸면 화면 밝기 20%나 노출 30분이 남아 있을 때 글과 화면의 숫자가 어긋난다.
  const tries = {
    tabletOnly: Object.assign({}, defaults, { ceiling: false, lamp: false }),
    evening: Object.assign({}, defaults),
    repeat: Object.assign({}, defaults, { repeatNights: true }),
  };

  // ── 장면 좌표 (viewBox 1000×460) ──
  const sceneBox = { x: 0, y: 0, width: 1000, height: 460 };
  // 좁은 화면에서는 책장과 화분을 잘라내고 가운데만 보인다. 방 전체를 줄이면 사람과 물건이 너무 작아진다.
  // query와 비율은 styles.css 04 절의 좁은 화면 규칙(--scene-ratio: 700 / 400)과 같아야 한다.
  const narrowView = { x: 190, y: 22, width: 700, height: 400, query: "(max-width: 719px)" };
  const eye = { x: 351, y: 212 };
  const rayFrom = {
    ceiling: { x: 450, y: 44 },
    lamp: { x: 622, y: 187 },
    screen: { x: 420, y: 258 },
    window: { x: 742, y: 196 },
    mood: { x: 560, y: 305 },
  };
  // 빛살의 굵기는 그 광원의 청색광에 비례한다(광원 쪽 끝의 폭, 장면 단위). coreShare는 속빛이 차지하는 몫.
  const ray = { widthPerMedi: 0.3, minWidth: 1.2, coreShare: 0.34 };
  // 이름표의 자리.
  //   label: 넓은 그림에서 이름을 적는 곳. 그림을 가리지 않게 위아래 가장자리(천장 슬래브, 바닥 끝)에 둔다.
  //   lead : 이름에서 물건까지 긋는 세로 지시선(x, 물건 쪽 y, 이름 쪽 y).
  //   dot  : 좁은 그림에서 점만 남길 때의 자리(물건 위).
  // 이름표의 닻은 점의 한가운데다(공용 .pin의 약속). 그래서 label.x가 곧 지시선의 x다.
  // dot은 물건 '위'가 아니라 '곁'에 둔다. 40px짜리 누름 영역이 작은 물건(무드등, 화면)을 통째로 덮으면 무엇을 누르는지 안 보인다.
  const pinAt = {
    ceiling: { label: { x: 450, y: 12 }, align: "start", lead: { x: 450, from: 29, to: 22 }, dot: { x: 538, y: 38 } },
    window: { label: { x: 779, y: 12 }, align: "start", lead: { x: 779, from: 64, to: 22 }, dot: { x: 779, y: 240 } },
    screen: { label: { x: 432, y: 447 }, align: "end", lead: { x: 432, from: 300, to: 437 }, dot: { x: 454, y: 300 } },
    mood: { label: { x: 566, y: 447 }, align: "end", lead: { x: 566, from: 341, to: 437 }, dot: { x: 566, y: 284 } },
    lamp: { label: { x: 628, y: 447 }, align: "start", lead: { x: 628, from: 411, to: 437 }, dot: { x: 628, y: 118 } },
  };
  // 눈높이 주석: 머리 뒤에서 눈높이를 가리킨다. 얼굴 앞은 빛살이 모이는 자리라 비워 둔다.
  const eyeNoteAt = { x: 308, y: 206 };
  // 아직 아무것도 끄지 않은 거실에서 해설 문장 아래에 놓는 초대(작성자의 리드 마지막 문장).
  // 원문은 "클릭해"였다. 손가락으로도 누르는 화면이라 "눌러"로만 바꿨다(뜻은 같다).
  const invitation = "방 안의 불빛과 창문을 눌러 꺼보세요.";

  // ── 곡선 그림 ──
  // 좁을 때는 축소하지 않고 더 높은 비율로 다시 그린다. 글자는 어느 폭에서도 12px이다.
  const chartLayout = {
    // fillMax: 쪽 넘김 화면에서 그림이 한 쪽을 채울 때의 높이 한도. 이보다 높으면 곡선이 가파르게 서서 지연(가로 간격)이 덜 읽힌다
    wide: { height: 300, fillMax: 500, top: 28, right: 16, bottom: 60, left: 46, hourStep: 1 },
    narrow: { height: 318, top: 30, right: 12, bottom: 62, left: 42, hourStep: 2 },
    narrowBelow: 560,
    yMax: 1.06,          // 100% 위에 숨 쉴 자리
    sampleStep: 0.05,    // 시간 단위
    readStep: 0.25,      // 값 읽기가 한 번에 옮겨 가는 시간(15분)
    laneOffset: 42,      // 가로축에서 '분비 시작' 줄까지
    laneDrop: 13,        // 지연 글자가 오른쪽에 안 들어갈 때 내려 적는 줄까지(그림의 아래 여백 안에 든다)
    tickBand: [3, 25],   // 가로축 눈금 글자가 차지하는 높이(축에서부터). 내림선은 이 구간을 건너뛴다
    gapLabelWidth: { short: 42, long: 92 },  // "−67%" / "어둠보다 −67%"
    // 간격 표시를 생략하는 기준은 화면 폭이 아니라 모델 값으로 정한다.
    // 옛 화면은 그림 좌표로 정해서 같은 상태가 폭에 따라 달리 보였다.
    minGapSuppression: 0.02,
    minDelayHours: 0.02, // 계기반의 "없음"과 같은 기준
    // 그림 속 주석("취침 시각에 덜 나온 양")은 간격이 이만큼은 벌어져야 단다. 자리는 앞에서부터 비어 있는 곳.
    minNoteSuppression: 0.12,
    noteWidth: 112,
    noteSpots: [{ dx: -30, dy: 22 }, { dx: -30, dy: 44 }, { dx: -30, dy: -8 }],
    // "지금 조명" 이름을 적어 볼 시각들. 앞에서부터, 다른 선이 지나가지 않는 첫 자리를 쓴다.
    nowLabelHours: [26.4, 25.6, 27.1, 24.9],
  };
  const ghostHoldMs = 6000; // 바꾸기 직전 곡선 · 직전 값 · 변화폭이 남아 있는 시간
  const prevTickThreshold = 0.005; // 막대의 직전 눈금은 길이가 이만큼(0~1)은 달라져야 보인다

  // ══ 모델 ════════════════════════════════════════════════════

  // 그 광원이 실제로 내보내는 몫(0~1). 창문만 0과 1 사이에 설 수 있다.
  function level(key, state) {
    if (key === "screen") return state.screen === "tablet" ? 1 : 0;
    if (key === "window") {
      if (state.window) return 1;
      return 1 - curtains[state.blackout ? "blackout" : "sheer"].blocks;
    }
    return state[key] ? 1 : 0;
  }

  // 화면만 조작에 따라 값이 달라진다.
  function spec(key, state) {
    const base = sources[key];
    if (key !== "screen") return base;
    return {
      lux: base.lux * (state.brightness / 100) * (state.nightShift ? nightShift.luxScale : 1),
      melanopic: state.nightShift ? nightShift.melanopic : base.melanopic,
      roomLux: base.roomLux,
    };
  }

  function suppressionFor(dose) {
    const raw = Math.pow(dose, response.exponent);
    return (response.max * raw) / (raw + Math.pow(response.half, response.exponent));
  }

  function melatonin(hour, onset) {
    const rise = 1 / (1 + Math.exp(-(hour - onset) / night.riseWidth));
    const fall = 1 / (1 + Math.exp((hour - night.fallHour) / night.fallWidth));
    return rise * fall;
  }
  const reference = (hour) => melatonin(hour, night.onset);
  // 기준 곡선의 최고치는 0.986이다(0시 12분). 최고치로 다시 나누지 않는다. 분비율은 취침 시각에서의
  // 두 곡선의 비라서 수치에는 영향이 없고, 나누면 곡선 값이 전부 옛 화면과 달라진다.

  function evaluate(state) {
    const parts = {};
    let medi = 0;
    let roomLux = 0;
    sourceOrder.forEach((key) => {
      const s = spec(key, state);
      const lv = level(key, state);
      parts[key] = { level: lv, lux: s.lux * lv, medi: s.lux * s.melanopic * lv, roomLux: sources[key].roomLux * lv };
      medi += parts[key].medi;
      roomLux += parts[key].roomLux;
    });

    // 두 배 오래 봐도 두 배 억제되지는 않는다.
    // 기준점: 아이패드만 2시간(청색광 28.9)이면 억제 26.4%, 기본 거실(143.38)이면 66.6%.
    const dose = medi * Math.sqrt(state.hours / referenceExposure);
    let suppression = suppressionFor(dose);
    let delayHours = suppression * outcome.maxDelayHours;

    if (state.repeatNights && suppression > 0) {
      // 옛 구현은 억제가 0만 넘으면 24분을 통째로 더했다. 무드등 하나 켠 방(억제 0.8%)에도 "25분 지연"이 뜨고,
      // 그때 곡선 높이가 상한에 걸려 숫자와 그림이 어긋났다(전 상태 중 731개).
      // 디지털 숙취는 매일 밤 빛을 본 몫이므로 "이미 어두운 방"의 기준(청색광 20)부터 온전히 붙고,
      // 그 아래에서는 0까지 이어서 줄어들게 한다. 20 이상에서는 옛 값과 완전히 같다.
      delayHours += hangover.extraDelayHours * clamp(medi / statusLevels.dim, 0, 1);
      suppression = Math.min(suppression * hangover.supGain, response.max);
    }

    // 지금 조명 곡선은 기준 곡선을 오른쪽으로 밀고(delay) 위에서 누른다(amplitude).
    // 취침 시각에서의 비율이 억제율과 정확히 맞도록 높이를 역산한다. 숫자와 그림이 어긋나지 않게.
    const shifted = melatonin(night.bedtime - delayHours, night.onset);
    const amplitude = clamp(((1 - suppression) * reference(night.bedtime)) / shifted, 0.35, 1);
    const lit = clamp(roomLux / room.fullLux, 0, 1);

    return {
      parts, medi, roomLux, dose, suppression, delayHours, amplitude,
      release: 1 - suppression,
      latency: outcome.baseLatency + suppression * outcome.latencyGain,
      chance: outcome.baseChance * Math.pow(1 - suppression, outcome.chanceExponent),
      remLoss: suppression * outcome.maxRemLoss,
      // 방이 얼마나 밝아 보이는가(0~1). 옛 그림의 '어둡기'와 같은 식이다: shade = (1 − glow) × maxShade
      roomGlow: Math.pow(lit, room.exponent),
      shade: (1 - Math.pow(lit, room.exponent)) * room.maxShade,
      curve: (hour) => amplitude * melatonin(hour - delayHours, night.onset),
    };
  }

  // 상태 문구. 위에서부터 먼저 맞는 것 하나. 문장은 원문 그대로다.
  // 순서만 고쳤다: 옛 구현은 "읽기엔 너무 어둡습니다"가 1순위라, 하나씩 끄다가 일반 커튼만 남은 순간의
  // '마지막 한 걸음' 안내를 가렸고, "모두 끄기"로 목표에 도착했을 때도 꾸중부터 했다.
  function statusFor(state, result) {
    const sheerLeak = !state.window && !state.blackout && result.parts.window.medi > 0;
    const tooDarkToRead = state.screen === "book" && result.roomLux < readingLux;
    const readingHint = "종이책을 읽기엔 너무 어둡습니다. 무드등 정도면 읽으면서도 멜라토닌을 거의 지킬 수 있습니다.";
    // 디지털 숙취는 매일 밤 빛을 봤을 때 남는 몫이라, 이미 어두운 방에서는 붙이지 않는다.
    const tail = state.repeatNights && result.medi >= statusLevels.dim
      ? "이대로 5일을 반복하면, 그만둔 뒤에도 며칠은 분비 시작이 약 " + hangover.residualMinutes + "분 늦습니다."
      : "";

    // code는 기획서 7.5의 옛 번호다. 검사 순서는 2 → 1 → 3 → 4 → 5 → 6.
    if (sheerLeak && result.medi < statusLevels.dim) {
      return { code: 2, main: "커튼은 쳤지만 일반 커튼이라 빛이 배어 들어옵니다. 암막 커튼으로 바꿔보세요.", hint: "" };
    }
    if (tooDarkToRead) {
      // 순서를 고치고 나면 이 문구가 뜨는 것은 전부 끈 방뿐이다. 그곳은 목표 지점이므로
      // 도착했다는 말("거의 완전한 어둠입니다")을 먼저 하고, 원래 문장은 다음에 해볼 것으로 이어 붙인다.
      const dark = result.medi < statusLevels.dark;
      return dark
        ? { code: 1, main: "거의 완전한 어둠입니다. 멜라토닌이 제 시각에 그대로 나옵니다.", hint: readingHint }
        : { code: 1, main: readingHint, hint: "" };
    }
    if (result.medi < statusLevels.dark) {
      return { code: 3, main: "거의 완전한 어둠입니다. 멜라토닌이 제 시각에 그대로 나옵니다.", hint: "" };
    }
    if (result.medi < statusLevels.dim) {
      return { code: 4, main: "무드등 수준입니다. 방은 어둡지만 생활은 되는 구간입니다.", hint: "" };
    }
    if (result.medi < statusLevels.lit) {
      return { code: 5, main: "아직 몸이 낮이라고 읽습니다. 남은 광원 중 가장 푸른 것부터 꺼보세요.", hint: tail, tail: Boolean(tail) };
    }
    return { code: 6, main: "저녁 거실 그대로입니다. 시교차상핵은 지금을 한낮으로 알고 있습니다.", hint: tail, tail: Boolean(tail) };
  }

  // 검증 스크립트가 화면을 거치지 않고 모델을 대조할 수 있게 내놓는다(모든 장면의 규약: window.WWS_<이름>).
  window.WWS_LIGHT = { evaluate, statusFor, defaults, presets, sources, night, maxMelanopic };

  // ══ 화면 ════════════════════════════════════════════════════
  const root = document.getElementById("lt-root");
  if (!root) return;

  const sceneEl = document.getElementById("lt-scene");
  const svg = document.getElementById("lt-svg");
  const raysEl = document.getElementById("lt-rays");
  const leadsEl = document.getElementById("lt-leads");
  const chartEl = document.getElementById("lt-chart");
  const statusEl = document.getElementById("lt-status");
  const fillRect = document.getElementById("lt-lm-fill");
  const eyeNote = document.getElementById("lt-eye-note");
  const legendGhost = document.getElementById("lt-legend-ghost");
  const out = (name) => Array.from(root.querySelectorAll('[data-out="' + name + '"]'));
  const setOut = (name, text) => out(name).forEach((node) => { node.textContent = text; });
  const percent = formatPercent;

  let state = Object.assign({}, defaults);
  let result = evaluate(state);
  // 견주는 막대의 기준: 처음 저녁 거실. 단위가 다른 두 양(럭스, 멜라놉 럭스)을 같은 기준 상태의 몇 %인지로 맞춘다.
  const baseline = result;
  let lastStatus = "";
  let chartX = null;          // 지금 그려진 곡선의 가로 눈금. 값 읽기가 픽셀을 시각으로 되돌릴 때 쓴다.
  const shownMedi = {};       // 광원별로 마지막에 적은 값. 달라진 줄만 잠깐 밝힌다.
  // 바꾸기 직전의 결과. 직전 곡선 · 직전 값 · 변화폭이 여기서 나온다.
  const ghost = WWS.ghost(ghostHoldMs, () => { renderPrevious(); drawChart(); });

  const screenMode = (s) => (s.screen === "book" ? "book" : s.nightShift ? "night" : "tablet");
  const windowMode = (s) => (s.window ? "open" : s.blackout ? "blackout" : "sheer");
  const screenWords = { tablet: "보는 중", night: "야간 모드", book: "종이책" };
  const windowWords = { open: "커튼 열림", sheer: "일반 커튼", blackout: "암막 커튼" };
  // 장면에서 한 번 누르면 바로 다음 상태로 넘어간다.
  const screenCycle = { tablet: "night", night: "book", book: "tablet" };
  const windowCycle = { open: "sheer", sheer: "blackout", blackout: "open" };
  const screenPatch = { tablet: { screen: "tablet", nightShift: false }, night: { screen: "tablet", nightShift: true }, book: { screen: "book" } };
  const windowPatch = { open: { window: true }, sheer: { window: false, blackout: false }, blackout: { window: false, blackout: true } };

  // ── 상태 바꾸기 ──
  // continuous: 슬라이더처럼 연달아 들어오는 변경. 끄는 동안에는 '직전'이 끌기 시작한 때의 값에 머문다.
  function commit(patch, options) {
    ghost.keep(result, Boolean(options && options.continuous));
    state = Object.assign({}, state, patch);
    result = evaluate(state);
    render();
  }

  function toggleSource(key) {
    if (key === "screen") commit(screenPatch[screenCycle[screenMode(state)]]);
    else if (key === "window") commit(windowPatch[windowCycle[windowMode(state)]]);
    else commit({ [key]: !state[key] });
  }

  // ── 조절 요소 묶기 ──
  const switches = {};
  ["ceiling", "lamp", "mood"].forEach((key) => {
    switches[key] = bindSwitch(document.getElementById("lt-sw-" + key), {
      words: ["꺼짐", "켜짐"],
      onChange: (on) => commit({ [key]: on }),
    });
  });
  const screenSeg = bindSegmented(document.getElementById("lt-seg-screen"), { onChange: (value) => commit(screenPatch[value]) });
  const windowSeg = bindSegmented(document.getElementById("lt-seg-window"), { onChange: (value) => commit(windowPatch[value]) });
  // 끄는 동안(onInput)은 '직전'이 끌기 시작한 때의 값에 머물고, 손을 떼면(onChange) 그 끌기가 끝났다고 알린다.
  const hoursSlider = bindSlider(document.getElementById("lt-hours"), {
    format: formatDuration,
    onInput: (value) => commit({ hours: value }, { continuous: true }),
    onChange: () => ghost.settle(),
  });
  const brightnessSlider = bindSlider(document.getElementById("lt-brightness"), {
    format: (value) => value + "%",
    // 꺼졌을 때 값 자리에 적히는 이유("종이책")가 가장 긴 글자다.
    widest: "종이책",
    onInput: (value) => commit({ brightness: value }, { continuous: true }),
    onChange: () => ghost.settle(),
  });
  const repeatSwitch = bindSwitch(document.getElementById("lt-repeat"), {
    words: ["하룻밤", "반복"],
    onChange: (on) => commit({ repeatNights: on }),
  });

  // 이름표와 그림 속 물건은 같은 단추다. 한쪽에 올리면 다른 쪽이 함께 밝아져 둘이 같은 것임을 알린다.
  const pins = {};
  const leads = {};
  const over = WWS.overlay(svg);
  Array.from(root.querySelectorAll(".pin")).forEach((button) => {
    const key = button.dataset.source;
    pins[key] = button;
    button.addEventListener("click", () => toggleSource(key));
  });
  function buildLeads() {
    sourceOrder.forEach((key) => {
      const at = pinAt[key].lead;
      const g = create("g", { class: "pin-lead", "data-source": key });
      g.append(
        create("path", { d: "M" + at.x + " " + at.from + " V" + at.to }),
        create("circle", { class: "pin-lead__end", cx: at.x, cy: at.from, r: 2.4 })
      );
      leadsEl.append(g);
      leads[key] = g;
    });
  }
  function bindHot() {
    Array.from(svg.querySelectorAll(".lt-hit")).forEach((hit) => {
      const key = hit.dataset.source;
      const hot = (on) => { pins[key].classList.toggle("is-hot", on); leads[key].classList.toggle("is-hot", on); };
      hit.addEventListener("click", () => toggleSource(key));
      hit.addEventListener("pointerenter", () => hot(true));
      hit.addEventListener("pointerleave", () => hot(false));
      pins[key].addEventListener("pointerenter", () => hot(true));
      pins[key].addEventListener("pointerleave", () => hot(false));
      pins[key].addEventListener("focus", () => hot(true));
      pins[key].addEventListener("blur", () => hot(false));
    });
  }

  const presetButtons = Array.from(root.querySelectorAll("[data-preset]"));
  presetButtons.forEach((button) => {
    button.addEventListener("click", () => commit(presets[button.dataset.preset]));
  });

  // 해보기: 그 깨달음이 보이는 상태를 장면에 걸고, 봐야 할 것을 짚고, 그것이 화면 밖이면 그리로 굴린다(WWS.bindTry).
  // 짚을 것은 먼저 적은 것이 주인공이다. 좁은 화면에서는 계기반의 큰 숫자가 없으므로 붙어 다니는 결과 줄의 칸을 함께 넣는다
  // (지금 화면에 없는 것은 공용 도구가 알아서 뺀다).
  const stripCell = (name) => root.querySelector('.strip [data-delta="' + name + '"]').parentElement;
  const tryPoints = {
    tabletOnly: () => [document.getElementById("lt-compare"), stripCell("medi")],
    evening: () => [chartEl.querySelector(".lt-lane"), stripCell("delay"), document.getElementById("lt-read-delay")],
    repeat: () => [document.getElementById("lt-repeat-label"), stripCell("delay"), document.getElementById("lt-read-delay")],
  };
  const tryButtons = Array.from(root.querySelectorAll("[data-try]"));
  tryButtons.forEach((button) => {
    bindTry(button, {
      apply: () => commit(tries[button.dataset.try]),
      points: tryPoints[button.dataset.try],
      // 키보드로 누른 사람이 이어 갈 수 있게 초점을 해설 문장으로 옮긴다(그 문장이 읽힌다).
      focus: statusEl,
    });
  });

  // ── 빛살 (한 번 만들고, 굵기만 바꾼다) ──
  const rays = {};
  function buildRays() {
    const defs = create("defs");
    raysEl.append(defs);
    sourceOrder.forEach((key) => {
      const from = rayFrom[key];
      const dx = from.x - eye.x;
      const dy = from.y - eye.y;
      const length = Math.hypot(dx, dy);
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      // 눈 쪽이 진하고 광원 쪽으로 갈수록 옅어진다. 빛이 '도착하는 곳'이 눈이라는 것을 보이려는 것이다.
      // data-source를 달아야 정지점이 그 광원의 색(--tone)을 물려받는다.
      [["soft", "lt-ray__stop", 0.8, 0.3], ["core", "lt-ray__stop lt-ray__stop--hot", 0.95, 0.45]].forEach(([name, cls, near, far]) => {
        const gradient = create("linearGradient", { id: "lt-g-ray-" + name + "-" + key, "data-source": key, x1: 0, y1: 0, x2: 1, y2: 0 });
        gradient.append(create("stop", { offset: 0, class: cls, "stop-opacity": near }), create("stop", { offset: 1, class: cls, "stop-opacity": far }));
        defs.append(gradient);
      });
      const group = create("g", { class: "lt-ray", "data-source": key, transform: "translate(" + eye.x + " " + eye.y + ") rotate(" + angle.toFixed(2) + ")" });
      const wedge = "M0 0 L" + length.toFixed(1) + " -0.5 L" + length.toFixed(1) + " 0.5 Z";
      // 흐르는 마디는 빛살의 쐐기 안에서만 보인다. 가두지 않으면 가는 빛살(스탠드, 가로등)에서는
      // 마디가 빛살보다 굵어서 빛살이 점선으로 보인다. 굵기가 곧 값이라는 약속이 깨진다.
      const clip = create("clipPath", { id: "lt-c-ray-" + key });
      const clipWedge = create("path", { d: wedge });
      clip.append(clipWedge);
      defs.append(clip);
      // 겉빛은 번지게, 속빛은 가늘고 또렷하게. 쐐기 하나만 그리면 도해의 화살표처럼 보인다.
      const soft = create("path", { class: "lt-ray__beam lt-ray__soft", d: wedge, fill: "url(#lt-g-ray-soft-" + key + ")" });
      const blurred = create("g", { filter: "url(#lt-f-ray)" });
      blurred.append(soft);
      const core = create("path", { class: "lt-ray__beam lt-ray__core", d: wedge, fill: "url(#lt-g-ray-core-" + key + ")" });
      const flow = create("path", { class: "lt-ray__flow", d: "M" + length.toFixed(1) + " 0 L10 0", "clip-path": "url(#lt-c-ray-" + key + ")" });
      group.append(blurred, core, flow);
      raysEl.append(group);
      rays[key] = { group, soft, core, flow, clipWedge };
    });
    // 빛이 모이는 자리. 모델의 럭스는 전부 이 눈높이에서 잰 값이다. 얼굴을 가리지 않게 작게 둔다.
    raysEl.append(
      create("circle", { class: "lt-eyepoint__halo", cx: eye.x, cy: eye.y, r: 9 }),
      create("circle", { class: "lt-eyepoint", cx: eye.x, cy: eye.y, r: 3.4 })
    );
  }

  // ── 이름표 자리 ──
  // 넓은 그림: 위아래 가장자리에 적고 지시선으로 가리킨다.  좁은 그림: 물건 위의 점만 남긴다.
  function placePins(narrow) {
    over.setView(narrow ? narrowView : sceneBox);
    leadsEl.style.display = narrow ? "none" : "";
    sourceOrder.forEach((key) => {
      const pin = pins[key];
      pin.classList.toggle("pin--dot", narrow);
      if (narrow) pin.removeAttribute("data-align"); else pin.dataset.align = pinAt[key].align;
      over.place(pin, narrow ? pinAt[key].dot : pinAt[key].label);
    });
    // 주석은 머리 뒤(왼쪽)로 뻗는다. 그림이 좁아져 왼쪽 끝에서 잘리면 감춘다.
    // 반대쪽으로 뒤집지 않는 것은 얼굴 앞이 빛살이 모이는 자리이기 때문이다. 같은 값은 결과 줄에 있다.
    over.place(eyeNote, eyeNoteAt, { fit: "hide" });
  }

  // ── 그리기 ──
  function render() {
    renderScene();
    renderRail();
    renderControls();
    renderStatus();
    renderPrevious();
    drawChart();
    renderTable();
  }

  function renderScene() {
    const mode = screenMode(state);
    const wMode = windowMode(state);
    sceneEl.dataset.screen = mode;
    sceneEl.dataset.window = wMode;
    // 읽을 수 없을 만큼 어두우면 책을 든 채 눈을 감는다. 어둠이 사람에게도 일어나는 일이어야 한다.
    sceneEl.dataset.asleep = String(state.screen === "book" && result.roomLux < readingLux);
    root.classList.toggle("is-night", mode === "night");

    // 화면 밝기를 내리면 그림 속 화면의 빛도 약해져야 한다. 조작하면 장면에 보여야 한다.
    const screenGlow = mode === "book" ? 0 : 0.3 + 0.7 * (state.brightness / 100);
    root.style.setProperty("--on-ceiling", state.ceiling ? 1 : 0);
    root.style.setProperty("--on-lamp", state.lamp ? 1 : 0);
    root.style.setProperty("--on-mood", state.mood ? 1 : 0);
    root.style.setProperty("--on-screen", screenGlow.toFixed(3));
    root.style.setProperty("--on-window", result.parts.window.level.toFixed(3));
    // 창유리 구멍: 일반 커튼은 뒤에서 비치는 빛으로 은은하게 밝고, 암막은 방의 불만 받는다.
    root.style.setProperty("--lt-hole", { open: 1, sheer: 0.42, blackout: 0 }[wMode]);

    // 방을 채우는 빛: 밝기는 roomLux의 0.45제곱(마지막 한 등에서 비로소 깜깜), 색은 켜진 광원들의 합.
    const glows = sourceOrder.map((key) => ({
      color: token(key === "screen" && state.nightShift ? nightShift.glow : sources[key].glow),
      weight: result.parts[key].roomLux,
    }));
    const roomColor = mixColors(glows, token("--lt-ambient"));
    fillRect.style.fill = roomColor;
    fillRect.style.opacity = (result.roomGlow * room.fillShare).toFixed(3);
    root.style.setProperty("--lt-lit", result.roomGlow.toFixed(3));
    root.style.setProperty("--lt-room-color", roomColor);

    // 멜라토닌의 보랏빛. 분비율 30% 아래에서는 보이지 않고, 돌아올수록 빠르게 짙어진다.
    const aura = Math.pow(clamp((result.release - 0.3) / 0.7, 0, 1), 1.5);
    root.style.setProperty("--lt-aura", (aura * 0.9).toFixed(3));
    root.style.setProperty("--lt-arrive", clamp(result.medi / maxMelanopic, 0, 1).toFixed(3));

    sourceOrder.forEach((key) => {
      const medi = result.parts[key].medi;
      const width = medi > 0.05 ? Math.max(ray.minWidth, medi * ray.widthPerMedi) : 0;
      rays[key].soft.style.transform = "scaleY(" + width.toFixed(2) + ")";
      rays[key].clipWedge.setAttribute("transform", "scale(1 " + Math.max(width, 0.01).toFixed(2) + ")");
      rays[key].core.style.transform = "scaleY(" + Math.max(width * ray.coreShare, Math.min(width, 1)).toFixed(2) + ")";
      rays[key].group.style.opacity = width > 0 ? 1 : 0;
      rays[key].flow.style.setProperty("--flow", medi > 0.5 ? clamp(0.25 + medi / 90, 0, 0.8).toFixed(2) : 0);
    });

    // 이름표: 상태를 점의 채움과 낱말 하나로 적는다.
    ["ceiling", "lamp", "mood"].forEach((key) => {
      pins[key].classList.toggle("is-on", state[key]);
      pins[key].setAttribute("aria-pressed", String(state[key]));
      pins[key].querySelector(".pin__state").textContent = state[key] ? "켜짐" : "꺼짐";
    });
    // 여러 단계를 도는 단추는 "이름, 지금 상태. 누르면 무엇으로 바뀌는지"를 이름으로 읽어 준다.
    const cycleLabel = (name, now, next) => name + ", " + now + ". 누르면 " + josa(next, "으로/로") + " 바뀝니다.";
    pins.screen.classList.toggle("is-on", mode !== "book");
    pins.screen.querySelector(".pin__name").textContent = mode === "book" ? "종이책" : "아이패드";
    pins.screen.querySelector(".pin__state").textContent = mode === "book" ? "" : screenWords[mode];
    pins.screen.setAttribute("aria-label", cycleLabel("아이패드", screenWords[mode], screenWords[screenCycle[mode]]));
    pins.window.classList.toggle("is-on", result.parts.window.level > 0);
    pins.window.querySelector(".pin__state").textContent = windowWords[wMode];
    pins.window.setAttribute("aria-label", cycleLabel("창밖 가로등", windowWords[wMode], windowWords[windowCycle[wMode]]));

    // 그림 속 주석은 가리킬 것이 있을 때만 남는다. 눈의 고리(빛이 모이는 자리)도 주석과 함께 있을 때만 보인다.
    eyeNote.dataset.shown = String(result.medi >= 0.5);
    sceneEl.dataset.arrive = String(result.medi >= 0.5);
    setOut("medi-note", String(Math.round(result.medi)));
  }

  function renderRail() {
    setOut("release", String(Math.round(result.release * 100)));
    document.getElementById("lt-meter-release").style.setProperty("--value", (result.release * 100).toFixed(1) + "%");

    const delayMinutes = Math.round(result.delayHours * 60);
    const noDelay = result.delayHours < chartLayout.minDelayHours;
    setOut("delay", noDelay ? "없음" : delayMinutes + "분");
    setOut("delay-unit", noDelay ? "" : "뒤로");
    setOut("delay-short", noDelay ? "없음" : delayMinutes + "분");

    setOut("chance", Math.round(result.chance * 100) + "%");
    setOut("latency", "약 " + Math.round(result.latency) + "분");
    setOut("rem", result.remLoss < 0.5 ? "없음" : "약 " + Math.round(result.remLoss) + "%");
    setOut("room", String(Math.round(result.roomLux)));
    setOut("medi", String(Math.round(result.medi)));

    // 두 막대는 단위가 다르다. 둘 다 "처음 저녁 거실의 몇 %인가"로 맞춰 같은 눈금에 놓고, 그 비율을 값 옆에 적는다.
    // 무드등까지 켜면 처음보다 조금 밝아진다(104%). 막대는 가득에서 멈추고 숫자가 넘친 만큼을 말한다.
    compareRatios.forEach(([name, ratio]) => {
      root.querySelector('[data-bar="' + name + '"]').style.setProperty("--v", (clamp(ratio(result), 0, 1) * 100).toFixed(2) + "%");
      setOut(name + "-ratio", percent(ratio(result)));
    });

    sourceOrder.forEach((key) => {
      const part = result.parts[key];
      const row = root.querySelector('.lt-src[data-source="' + key + '"]');
      // 다섯 줄 모두 같은 최댓값(가장 밝은 광원의 눈높이 럭스)으로 나눈다. 줄끼리 길이를 견줄 수 있어야 한다.
      row.style.setProperty("--v", ((part.lux / maxEyeLux) * 100).toFixed(2) + "%");
      row.style.setProperty("--sub", ((part.medi / maxEyeLux) * 100).toFixed(2) + "%");
      const shown = String(Math.round(part.medi));
      row.querySelector("[data-src-value]").textContent = shown;
      // 흐리게 하는 기준은 스위치가 아니라 기여가 0인지다. 일반 커튼을 친 창은 아직 빛을 낸다.
      row.classList.toggle("is-off", part.level === 0);
      if (key in shownMedi && shownMedi[key] !== shown) flash(row, "is-changed");
      shownMedi[key] = shown;
    });
    // 이름은 한 벌이다. 장면의 이름표가 종이책이면 목록의 줄도 종이책이다.
    root.querySelector("[data-src-name]").textContent = state.screen === "book" ? "종이책" : "아이패드";
  }

  const compareRatios = [["room", (r) => r.roomLux / baseline.roomLux], ["medi", (r) => r.medi / baseline.medi]];

  const lightsAt = (target) => lightKeys.every((key) => {
    if (!(key in target)) return true;
    // 종이책일 때의 야간 모드, 커튼이 열려 있을 때의 암막은 겉으로 드러나지 않으므로 비교하지 않는다.
    if (key === "nightShift" && state.screen === "book") return true;
    if (key === "blackout" && state.window) return true;
    return state[key] === target[key];
  });

  function renderControls() {
    ["ceiling", "lamp", "mood"].forEach((key) => switches[key].set(state[key]));
    screenSeg.set(screenMode(state));
    windowSeg.set(windowMode(state));
    hoursSlider.set(state.hours);
    repeatSwitch.set(state.repeatNights);
    // 종이책에는 밝기가 없다. 죽은 조작을 살려 두지 않고, 꺼진 이유를 값 자리에 적는다.
    if (state.screen === "book") brightnessSlider.disable("종이책");
    else { brightnessSlider.enable(); brightnessSlider.set(state.brightness); }

    // 지금 장면이 어떤 지름길과 같은 상태인지 표시한다. 지름길은 조명만, 해보기는 상태 전체를 견준다.
    pressed(presetButtons.filter((button) => button.dataset.preset !== "reset"), (button) => lightsAt(presets[button.dataset.preset]));
    pressed(tryButtons, (button) => sameState(state, tries[button.dataset.try]));
  }

  function renderStatus() {
    const status = statusFor(state, result);
    // 아직 아무것도 건드리지 않은 거실에서는 작성자의 초대 문장이 '다음에 해볼 것' 자리를 채운다.
    // "아무것도 건드리지 않은"은 조명만이 아니라 슬라이더와 반복까지 처음 그대로일 때다.
    const hint = status.hint || (status.code === 6 && sameState(state, defaults) ? invitation : "");
    const mainEl = statusEl.querySelector('[data-status="main"]');
    const hintEl = statusEl.querySelector('[data-status="hint"]');
    const joined = status.main + "|" + hint;
    if (joined === lastStatus) return;
    const first = lastStatus === "";
    lastStatus = joined;
    mainEl.textContent = status.main;
    hintEl.textContent = hint;
    hintEl.hidden = !hint;
    // 문장이 바뀌었으면 눈에 띄어야 한다.
    if (!first) flash(statusEl, "is-fresh");
  }

  // 무엇이 바뀌었는지: 직전 값의 눈금, 변화폭, 직전 곡선을 잠깐 남긴다.
  function renderPrevious() {
    const previous = ghost.previous;
    const show = Boolean(previous);
    const meterPrev = root.querySelector("#lt-meter-release .meter__prev");
    meterPrev.classList.toggle("is-shown", show && Math.abs(previous.release - result.release) > prevTickThreshold);
    if (show) meterPrev.style.setProperty("--prev", (previous.release * 100).toFixed(1) + "%");

    // 변화폭은 같은 이름의 자리 모두에 적는다: 계기반의 큰 숫자 곁(넓은 화면)과 결과 줄의 칸(좁은 화면).
    // 견주는 것은 화면에 적힌 글자다(WWS.showDelta). "없음"은 숫자가 아니므로 "없음 → 104분"으로 적힌다.
    const delta = (name, read) => {
      const nodes = root.querySelectorAll('[data-delta="' + name + '"]');
      if (!show) { showDelta(nodes, null); return; }
      const from = read(previous);
      const to = read(result);
      showDelta(nodes, { from: from.value, to: to.value, fromText: from.text, toText: to.text, unit: from.unit });
    };
    delta("release", (r) => ({ value: Math.round(r.release * 100), text: Math.round(r.release * 100) + "%", unit: "%p" }));
    delta("delay", (r) => (r.delayHours < chartLayout.minDelayHours
      ? { value: null, text: "없음", unit: "분" }
      : { value: Math.round(r.delayHours * 60), text: Math.round(r.delayHours * 60) + "분", unit: "분" }));
    delta("medi", (r) => ({ value: Math.round(r.medi), text: String(Math.round(r.medi)), unit: "" }));

    compareRatios.forEach(([name, ratio]) => {
      const tick = root.querySelector('[data-bar="' + name + '"] .bars__prev');
      tick.classList.toggle("is-shown", show && Math.abs(ratio(previous) - ratio(result)) > prevTickThreshold);
      if (show) tick.style.setProperty("--prev", (clamp(ratio(previous), 0, 1) * 100).toFixed(1) + "%");
    });
    legendGhost.hidden = !show;
  }

  // ── 곡선 ──
  // 공용 그래프 도구(WWS.chart)의 조각으로 짓는다. 폭이 바뀌면 통째로 다시 그린다(글자는 언제나 12px).
  const tip = chart.tip(chartEl);
  const reader = chart.hover(chartEl, {
    from: night.start, to: night.end, start: night.bedtime,
    snap: chartLayout.readStep, step: chartLayout.readStep, bigStep: 1,
    toValue: (px) => (chartX ? chartX.invert(px) : night.bedtime),
    format: (hour) => formatClock(hour) + ", 지금 조명 " + percent(result.curve(hour)) + ", 완전한 어둠 " + percent(reference(hour)),
    onChange: () => drawChart(),
  });

  function drawChart() {
    if (!chartEl.clientWidth) return;
    const narrow = chartEl.clientWidth < chartLayout.narrowBelow;
    const L = narrow ? chartLayout.narrow : chartLayout.wide;
    const fr = chart.frame(chartEl, { height: narrow ? L.height : WWS.pageFill(chartEl, L.height, L.fillMax), margin: L });
    const { plot } = fr;
    const x = chart.scale(night.start, night.end, plot.left, plot.right);
    const y = chart.scale(0, chartLayout.yMax, plot.bottom, plot.top);
    const previous = ghost.previous;
    const draw = (fn) => chart.linePath(fn, night.start, night.end, chartLayout.sampleStep, x, y);
    const text = (attrs, content) => fr.add("text", attrs, content);
    chartX = x;
    fr.svg.style.setProperty("--tone", "var(--d-clock)");

    // 띠: 언제 빛을 봤는지, 언제부터 누웠는지
    const bedX = x(night.bedtime);
    const exposureStart = Math.max(night.start, night.bedtime - state.hours);
    chart.band(fr, { from: x(exposureStart), to: bedX, tone: "var(--d-wake)" });
    chart.band(fr, { from: bedX, to: plot.right, className: "c-band--night", cap: false });

    chart.axisY(fr, { scale: y, ticks: [0, 0.5, 1], format: percent });
    chart.axisX(fr, { scale: x, ticks: chart.hourTicks(night.start, night.end, L.hourStep) });

    // 곡선: 기준(회색 점선) → 바꾸기 직전(제 색의 가늘고 옅은 실선) → 지금(실선과 옅은 면).
    // 면은 기준 곡선 아래까지만 칠한다. 새벽에 실선이 점선 위로 올라가는 구간까지 칠하면
    // "지금 조명이 멜라토닌을 더 낸다"로 읽힌다(곡선을 통째로 민 부산물이다).
    const under = (hour) => Math.min(result.curve(hour), reference(hour));
    fr.add("path", { class: "c-area", d: chart.areaPath(under, night.start, night.end, chartLayout.sampleStep, x, y, 0) });
    fr.add("path", { class: "c-base", d: draw(reference) });
    if (previous) fr.add("path", { class: "c-ghost", d: draw(previous.curve) });
    fr.add("path", { class: "c-line", d: draw(result.curve) });

    // 취침 시각: 두 곡선을 견주는 기준. 띠의 이름은 곡선이 지나가지 않는 그림 위쪽 줄에 적는다.
    fr.add("line", { class: "c-refline", x1: bedX, x2: bedX, y1: plot.top - 6, y2: plot.bottom });
    text({ class: "c-strong", x: bedX, y: plot.top - 12, "text-anchor": "middle" }, "취침 " + formatHour(night.bedtime));
    text({ class: "c-quiet", x: bedX - 40, y: plot.top - 12, "text-anchor": "end" }, "빛 노출 " + formatDuration(state.hours));
    text({ class: "c-quiet", x: bedX + 40, y: plot.top - 12 }, "취침 후");

    // 세로 간격 = 덜 나온 양. 이 숫자가 곧 100 − 분비율이다.
    const refY = y(reference(night.bedtime));
    const curY = y(result.curve(night.bedtime));
    const midY = (refY + curY) / 2;
    const others = previous ? [reference, result.curve, previous.curve] : [reference, result.curve];
    let gapBox = null;   // 간격의 숫자가 놓인 자리. 값 읽기 말풍선이 이것을 덮지 않게 한다.
    if (result.suppression >= chartLayout.minGapSuppression) {
      fr.add("line", { class: "c-gap", x1: bedX, x2: bedX, y1: refY, y2: curY });
      // 그림 속 주석: 이 간격이 무엇에 견준 것인지 그림이 스스로 말한다. 자리가 비어 있을 때만 단다.
      // 세로축의 %는 "어둠의 최고치"가 기준이고 간격의 %는 "같은 시각의 어둠"이 기준이라, 말해 주지 않으면 두 숫자가 어긋나 보인다.
      const spot = !narrow && result.suppression >= chartLayout.minNoteSuppression
        ? chartLayout.noteSpots.find((at) => chart.clear({ x: bedX + at.dx - 6 - chartLayout.noteWidth, y: midY + at.dy - 20, width: chartLayout.noteWidth, height: 40 }, others, x, y))
        : null;
      if (spot) chart.note(fr, { x: bedX, y: midY, dx: spot.dx, dy: spot.dy, anchor: "end", lines: ["같은 시각의 어둠보다", "덜 나온 양"] });
      // 주석이 없으면(좁은 폭, 빈자리 없음) 숫자가 기준을 함께 적는다.
      const label = (spot ? "" : "어둠보다 ") + "−" + Math.round(result.suppression * 100) + "%";
      const labelWidth = spot ? chartLayout.gapLabelWidth.short : chartLayout.gapLabelWidth.long;
      // 숫자는 곡선이 지나가지 않는 쪽에 적는다. 좁은 폭에서 오른쪽에 두면 실선에 닿았다.
      const right = chart.clear({ x: bedX + 6, y: midY - 9, width: labelWidth, height: 18 }, [result.curve], x, y);
      text({ class: "c-strong c-halo", x: bedX + (right ? 9 : -9), y: midY + 4, "text-anchor": right ? "start" : "end" }, label);
      gapBox = { x: right ? bedX + 6 : bedX - 9 - labelWidth, y: midY - 12, width: labelWidth + 6, height: 24 };
    }
    fr.add("circle", { class: "c-dot c-dot--ref", cx: bedX, cy: refY, r: 4 });
    fr.add("circle", { class: "c-dot", cx: bedX, cy: curY, r: 4.5 });

    // 곡선 이름: 기준은 위, 지금은 아래. 좁은 폭에서는 버리고 범례에 맡긴다.
    // "지금 조명"은 직전 곡선이나 기준선이 지나가지 않는 자리를 찾아 적는다.
    if (!narrow) {
      const labelHourRef = 24.4;
      text({ class: "c-halo", x: x(labelHourRef), y: y(reference(labelHourRef)) - 9, "text-anchor": "middle" }, "완전한 어둠");
      const blockers = previous ? [reference, previous.curve] : [reference];
      const spotFor = (hour) => ({ x: x(hour) - 30, y: y(result.curve(hour)) + 7, width: 60, height: 16 });
      const hour = chartLayout.nowLabelHours.find((at) => chart.clear(spotFor(at), blockers, x, y)) || chartLayout.nowLabelHours[0];
      text({ class: "c-strong c-halo", x: x(hour), y: y(result.curve(hour)) + 19, "text-anchor": "middle" }, "지금 조명");
    }

    // 가로 간격 = 늦게 나온 시간. 두 곡선이 저마다 절반까지 오른 시각을 아래 줄로 내려 잇는다.
    const laneY = plot.bottom + chartLayout.laneOffset;
    const onsetRef = night.onset;
    const onsetNow = night.onset + result.delayHours;
    const lane = fr.layer("lt-lane");
    const delayed = result.delayHours >= chartLayout.minDelayHours;
    // 내림선은 가로축 눈금 글자의 높이를 건너뛴다. 이어 그으면 "21시", "23시" 글자 위를 선이 가로지른다.
    const [tickTop, tickBottom] = chartLayout.tickBand;
    const drop = (px, fromY) => [
      create("line", { class: "c-ext", x1: px, x2: px, y1: fromY, y2: plot.bottom + tickTop }),
      create("line", { class: "c-ext", x1: px, x2: px, y1: plot.bottom + tickBottom, y2: laneY }),
    ];
    lane.append(
      ...drop(x(onsetRef), y(reference(onsetRef))),
      ...drop(x(onsetNow), y(result.curve(onsetNow))),
      create("line", { class: "c-gap", x1: x(onsetRef), x2: x(onsetNow), y1: laneY, y2: laneY }),
      create("circle", { class: "c-dot c-dot--ref", cx: x(onsetRef), cy: y(reference(onsetRef)), r: 3 }),
      create("circle", { class: "c-dot", cx: x(onsetNow), cy: y(result.curve(onsetNow)), r: 3 }),
      create("circle", { class: "c-dot c-dot--ref", cx: x(onsetRef), cy: laneY, r: 4 }),
      create("circle", { class: "c-dot", cx: x(onsetNow), cy: laneY, r: 4.5 }),
      create("text", { x: x(onsetRef) - 10, y: laneY + 4, "text-anchor": "end" }, "분비 시작 " + formatClock(onsetRef))
    );
    const nowLabel = create("text", { class: "c-strong", x: x(onsetNow) + 11, y: laneY + 4 },
      delayed ? formatClock(onsetNow) + " · 분비 시작 " + Math.round(result.delayHours * 60) + "분 지연" : "지연 없음");
    lane.append(nowLabel);
    // 좁은 그림에서 지연이 길면 이 글자의 오른쪽 끝이 그림 밖으로 나간다(320px, 4시간 + 반복에서 19px).
    // 점의 왼쪽으로 뒤집을 자리는 없다: 거기에는 기준 점과 "분비 시작 21:24"가 있어 서로 덮는다.
    // 그래서 한 줄 내려 그림의 오른쪽 끝에 맞춘다. 폭은 어림하지 않고 잰다(글꼴마다 다르다).
    if (x(onsetNow) + 11 + nowLabel.getComputedTextLength() > fr.width) {
      nowLabel.setAttribute("x", fr.width);
      nowLabel.setAttribute("y", laneY + 4 + chartLayout.laneDrop);
      nowLabel.setAttribute("text-anchor", "end");
    }

    // 값 읽기: 십자선 + 한 상자에 두 곡선 값
    const hour = reader.value;
    if (hour === null) { tip.hide(); return; }
    const hx = x(hour);
    fr.add("line", { class: "c-cross", x1: hx, x2: hx, y1: plot.top, y2: plot.bottom });
    fr.add("circle", { class: "c-dot c-dot--ref", cx: hx, cy: y(reference(hour)), r: 4 });
    fr.add("circle", { class: "c-dot", cx: hx, cy: y(result.curve(hour)), r: 4 });
    tip.show(hx, plot.top + 26, formatClock(hour), [
      { key: "line", tone: "var(--d-clock)", name: "지금 조명", value: percent(result.curve(hour)) },
      { key: "ref", name: "완전한 어둠", value: percent(reference(hour)) },
    ], { avoid: gapBox });
  }

  // 말풍선만이 값을 읽는 길이 되지 않게 "표로 보기"에도 같은 값을 둔다.
  function renderTable() {
    const rows = [];
    for (let hour = night.start; hour <= night.end; hour += 1) {
      rows.push([formatHour(hour), percent(reference(hour)), percent(result.curve(hour))]);
    }
    chart.table(document.getElementById("lt-table"), {
      caption: "시각별 멜라토닌 (완전한 어둠의 최고치를 100%로)",
      columns: ["시각", "완전한 어둠", "지금 조명"],
      rows,
      // 시각이 열한 개, 계열이 둘이다. 세로로 세우면 좁고 긴 표 옆이 통째로 비므로 가로축과 같은 방향으로 눕힌다.
      across: true,
    });
  }

  // ── 시작 ──
  buildRays();
  buildLeads();
  bindHot();
  const narrowQuery = window.matchMedia(narrowView.query);
  placePins(narrowQuery.matches);
  narrowQuery.addEventListener("change", (event) => placePins(event.matches));
  render();
  observeWidth(chartEl, () => drawChart());
  WWS.onPageFill(chartEl, () => drawChart());
  // 지연 글자의 자리는 글자 폭을 재서 정한다. 웹 글꼴이 늦게 실리면 폭이 달라지므로 실린 뒤에 한 번 더 그린다
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => drawChart());
})();
