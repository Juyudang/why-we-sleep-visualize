// 03 밤사이 뇌 청소 — 깨어 있는 동안 쌓인 용해성 Aβ가 밤사이 얼마나 빠지는지를 뇌 단면의 색으로 읽는 장면.
// 순수 모델(simulate · readoutAt)과, 그 결과를 뇌 단면 · 계기반 · 시간 그래프에 옮기는 그리기로 이뤄진다.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 공용 파일이 옛 캐시로 떴으면 여기서 멈춘다(모든 페이지 스크립트의 첫머리가 같다).
  if (!WWS || !(WWS.version >= 4)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const {
    clamp, lerp, create, el, formatDuration, formatDelta,
    bindSlider, bindSegmented, bindTry, pressed, sameState, showDelta, observeWidth,
    token, flash, chart,
  } = WWS;

  // ══ 모델 상수 ═══════════════════════════════════════════════
  // 작성자가 체감을 재며 맞춘 값이다. 한 글자도 바꾸지 않는다(검증 벡터가 이 값에 묶여 있다).
  // 각성의 생성률을 1.00으로 정규화한 상대 계수이며, 사람에게서 측정된 제거율이 아니다.
  const production = { wake: 1.0, n1: 0.8, n2: 0.6, n3: 0.4, rem: 0.75 };
  const clearance = { wake: 0.5, n1: 0.65, n2: 0.85, n3: 1.0, rem: 0.7 };

  // dA/dt = responseScale × (P_s − k_s·A). 단계마다 평형값 P/k가 있어 아래로 발산하지 않고,
  // "밤 초반 급감 → 후반 둔화"가 클램프 없이 나온다. 평형: 각성 2.00 / N1 1.23 / N2 0.71 / N3 0.40 / 렘 1.07.
  // P와 k에 같은 수를 곱하면 평형은 그대로 두고 반응 속도만 늦춘다. 0.2는 수면시간과 수면 교란이 둘 다 결과를 바꾸는 지점이다.
  const responseScale = 0.2;

  // 응집·침착 층. 용해성 Aβ가 문턱 위에 머문 만큼 쌓이고 절대 줄지 않는다.
  // 하룻밤으로는 거의 움직이지 않고 며칠 반복해야 보이는 속도다("하룻밤에 플라크가 사라진다"는 오해를 막는 장치).
  const aggregation = { threshold: 1.35, rate: 0.006 };

  // 밤 초반 사이클에 N3가 몰리고 뒤로 갈수록 렘수면이 길어지도록 사이클 번호에 따라 비중을 옮긴다.
  const night = { cycleHours: 1.5, onsetHours: 0.12, n3Start: 0.44, n3Drop: 0.15, remStart: 0.07, remGrow: 0.09, remMax: 0.36 };

  // 수면 교란 단계. n3Scale은 깊은 잠이 남는 비율, n2ToN1은 안정된 N2마저 얕은 잠으로 밀리는 비율.
  // 교란된 밤은 N3만 사라지는 것이 아니라 밤 전체가 얕아지므로 두 축을 함께 움직인다(Ju et al., Brain 2017).
  const disruptions = [
    { label: "정상", n3Scale: 1.0, n2ToN1: 0.0, arousals: 0, arousalHours: 0 },
    { label: "1단계", n3Scale: 0.62, n2ToN1: 0.2, arousals: 1, arousalHours: 0.07 },
    { label: "2단계", n3Scale: 0.32, n2ToN1: 0.45, arousals: 2, arousalHours: 0.1 },
    { label: "3단계", n3Scale: 0.08, n2ToN1: 0.7, arousals: 3.2, arousalHours: 0.14 },
  ];

  const dayStartClock = 7;      // 하루의 시작(시뮬레이션 0시 = 오전 7시)
  const bedtimeClock = 23;      // 취침은 23시 고정. 총 수면시간은 기상 시각을 옮긴다
  const dt = 0.02;              // 적분 간격(시간). 시각은 0.02를 되풀이해 더한다(칸 번호 × 0.02가 아니다)
  const initialAmyloid = 0.95;
  const baseSpeed = { single: 2.6, repeat: 14 };   // 옛 화면의 재생 빠르기(시간/초). 지금은 '전체를 지나는 데 걸리는 시간'의 기준으로만 쓴다
  const seedBase = { start: 9301, perLevel: 733, perNight: 37 };   // 설정이 같으면 같은 밤이 나오게 하는 씨앗 식
  const bedtimeHour = bedtimeClock - dayStartClock;                 // 시뮬레이션 시각으로 16

  // 뇌 단면의 색을 정하는 수준. 용해성 Aβ가 색을 올리고, 침착은 내려가지 않는 바닥을 만든다.
  // 0.28은 잘 쉰 뇌도 완전히 검지는 않게 하려는 바닥이다.
  const brainTone = { floor: 0.28, solubleFull: 2.2, solubleGain: 0.62, plaqueFull: 0.5, plaqueGain: 0.4 };
  // 뇌척수액 흐름의 세기: 제거가 생성을 이만큼 앞서면 가득 찬 것으로 본다.
  const flowFull = 0.8;

  const stageKeys = ["wake", "n1", "n2", "n3", "rem"];
  // 판독값에 적는 이름. 문장에서는 "렘수면"으로 쓴다(REM은 그래프의 줄 이름에만 남긴다).
  const stageLabels = { wake: "각성", n1: "N1 · 얕은 잠", n2: "N2", n3: "N3 · 깊은 잠", rem: "렘수면" };

  const defaults = { sleepHours: 8, disruption: 0, days: 1 };
  const baselineSettings = defaults;   // 비교 기준: 정상으로 8시간(하룻밤이면 아침 1.02, 7일이면 침착 15.8)

  // ══ 화면 상수 ═══════════════════════════════════════════════
  // 여기부터는 모델이 아니라 '어떻게 보이느냐'를 정하는 값이다. 바꿔도 검증 벡터는 달라지지 않는다.

  // 뇌 단면의 색표에서 각 색(--am-pet-0 … 10)이 놓이는 자리. 색 자체는 CSS의 :root에 있다.
  const petStops = [0, 0.12, 0.24, 0.34, 0.44, 0.54, 0.64, 0.74, 0.84, 0.92, 1];
  // 모델의 수준(0.55~1.23)을 색표의 자리(0~1)로 옮기는 꺾은선 [수준, 자리].
  // 잘 잔 아침은 파랑, 교란 3단계의 아침은 연두, 취침 직전은 주황, 7일 누적은 빨강·분홍에 닿게 잡았다.
  // 하룻밤에 쓰는 구간(0.55~0.80)에 색표의 절반을 주어, 교란을 한 단계 올릴 때마다 색이 눈에 띄게 달라진다.
  const toneKnots = [[0.28, 0.05], [0.548, 0.36], [0.8, 0.8], [1.0, 0.95], [1.25, 1]];

  // 뇌 단면 그림. 좌표는 240×300의 논리 좌표(앞이 위). 윤곽선은 작성자가 그린 것을 그대로 쓴다.
  const brainArt = {
    width: 240, height: 300, midX: 120, midY: 150, halfWidth: 108, halfHeight: 138,
    grid: 2,                 // 논리 좌표 1이 격자 몇 칸인가(선명도)
    seed: 19470628,          // 옛 화면이 얼룩에 쓰던 씨앗을 이어 쓴다
    // 윤곽(앞이 위). 가로:세로가 약 0.78로 실제 축면 단면에 가깝고, 가장 넓은 곳이 가운데보다 조금 뒤(두정엽 쪽)에 있다
    outline: "M 120 12 C 156 12 188 32 206 70 C 220 100 228 138 228 170 C 228 210 216 248 190 270 C 172 284 146 288 120 288 C 94 288 68 284 50 270 C 24 248 12 210 12 170 C 12 138 20 100 34 70 C 52 32 84 12 120 12 Z",
    cortexWidth: 6.4,        // 피질 띠의 두께. 고랑을 따라 접힌다
    cortexSoft: 1.3,         // 피질과 백질의 경계를 푸는 폭
    blur: 2,                 // 격자 칸 수. 고랑이 뭉개지지 않을 만큼만 번지게
    spill: { radius: 9, crisp: 0.78, glow: 0.42 },   // PET처럼 밝은 곳이 주변으로 번지는 몫
    mottle: { cell: 24, fineCell: 9, depth: 0.3, fineShare: 0.35, white: 0.18 },   // 얼룩: 굵은 칸 · 잔 칸의 크기, 피질에서의 깊이, 백질에서의 깊이
    whiteFade: 26,           // 백질이 피질 곁에서 속으로 들어가며 어두워지는 거리
    // 고랑 [각도(앞 0° · 옆 90° · 뒤 180°), 깊이, 굽이, 가지(0이면 없음. 부호가 갈라지는 쪽)].
    // 양쪽에 같은 목록을 쓰되 씨앗으로 조금씩 흔들어 좌우가 똑같지 않게 한다
    sulci: [[8, 10, 2, 0], [17, 18, -5, 0.8], [26, 10, 3, 0], [35, 22, -6, -0.9], [44, 12, 4, 0], [53, 19, -4, 0.8], [62, 11, 3, 0], [71, 16, -4, -0.7],
      [97, 13, 4, 0], [106, 20, -5, -0.8], [115, 10, 3, 0], [124, 23, -6, 0.9], [133, 12, 4, 0], [142, 19, -4, -0.8], [151, 11, 3, 0], [160, 17, -4, 0.7], [168, 11, 2, 0], [175, 8, 0, 0]],
    sulcusJitter: { angle: 4, depth: 4, bend: 6 },
    sulcusMouth: 3.1, sulcusTip: 0.9, branchAt: 0.55, branchLength: 0.45,
    sylvian: { angle: 84, depth: 38, bend: 5, mouth: 4.2, tip: 1.8, insulaFront: 19, insulaBack: 25, insulaBow: 7 },
    fissure: { front: [5, 81], back: [295, 211], mouth: 3.4, tip: 1.3 },
    // 뇌실과 깊은 회백질(오른쪽 반구. 왼쪽은 거울상)
    frontalHorn: "M 123.6 125 C 124.2 110 129.6 96 146.4 88 C 146.4 100 139.2 114 131.4 127 Z",
    occipitalHorn: "M 134.4 178 C 146.4 184 157.2 199 164.4 219 C 152.4 212 142.8 199 132.6 187 Z",
    thirdVentricle: { x: 120, y: 150, rx: 2, ry: 12 },
    caudate: { x: 144, y: 111, rx: 7, ry: 12.5, turn: 0.42 },
    putamen: "M 154.8 118 C 165.6 121 172.8 132 174 144 C 174 154 169.2 162 162 165 C 156 158 148.8 148 147.6 140 C 147.6 131 150 123 154.8 118 Z",
    thalamus: "M 124.8 150 C 133.2 146 147.6 151 151.2 161 C 153.6 171 145.2 178 135.6 177 C 128.4 175 123.6 165 124.8 150 Z",
    skull: 1.07,             // 두개골 안쪽 선: 윤곽선을 이만큼 키운 자리. 그 사이가 뇌척수액이 도는 틈이다
    csfRing: 1.035,
  };
  // 조직별 밝기(피질을 1로). 회백질이 밝고 백질이 어둡고 뇌실은 비어 보인다.
  const tissue = { cortex: 1, striatum: 0.68, thalamus: 0.58, white: 0.36, ventricle: 0.03 };

  // 뇌척수액 흐름의 그림. 세기(0~1)는 모델이 준다.
  const flowArt = {
    quiet: 0.02,             // 이보다 약하면 흐르지 않는 것으로 그린다
    ringWidth: 4.2, ringRest: 0.1, ringGain: 0.42,
    dash: [3, 8], dashSpeed: 15,
    streakLength: 0.4, streakSpeed: 0.5, streakWidth: 1.2, streakGlow: 3.4,
    stillPhase: 0.42,        // 움직임 줄이기에서 멈춰 그리는 자리
  };
  // 흐름을 낱말로도 적는다(색과 움직임만으로 알리지 않는다). [이 값 이하, 낱말]
  const flowWords = [[0.02, "거의 없음", "none"], [0.33, "약함", "weak"], [0.75, "보통", "mid"], [Infinity, "강함", "strong"]];

  // 재생: 낮은 빠르게, 밤은 천천히. seconds는 1배속으로 처음부터 끝까지 가는 데 걸리는 시간,
  // nightSlowdown은 밤의 한 시간이 낮의 몇 시간만큼 길게 흐르는가, unit은 문지르기 한 칸(시간).
  const playTempo = {
    single: { seconds: 14, nightSlowdown: 3, unit: 0.25 },
    week: { seconds: 20, nightSlowdown: 2, unit: 1 },
  };
  // 재생은 기본으로 되풀이한다. 한 번 보고 멈추면 조절을 바꿀 때마다 재생을 다시 눌러야 하는데, 이 장면은
  // 틀어 둔 채로 수면시간을 바꿔 가며 색이 달라지는 것을 보는 것이 본래 쓰임이다. 재생 막대의 '반복' 단추로 끈다.
  const loopPlay = { byDefault: true, holdSeconds: 0.9 };   // holdSeconds: 끝(아침)에 머물렀다가 처음으로 돌아가는 시간
  const scrubBigSteps = 4;   // Shift+방향키 · PageUp/Down이 옮기는 칸 수
  const ghostHoldMs = 6000;  // 직전 곡선과 변화폭이 남아 있는 시간

  // 그래프의 세로 범위는 조작해도 움직이지 않게 고정한다. 모델이 낼 수 있는 값을 모두 담는다:
  // 용해성 Aβ 0.95~1.98, 응집·침착(×100) 최대 51.8, 생성·제거 최대 1.90, 하룻밤 깊은 잠 최대 78분.
  const plotRange = {
    amyloid: [0.8, 2], amyloidTicks: [1, 1.5, 2],
    plaque: [0, 60], plaqueTicks: [0, 20, 40, 60],
    rate: [0, 2.1], rateTicks: [0, 1, 2],
    deepMinutes: [0, 90], deepTicks: [0, 30, 60, 90],
  };
  const meterFull = { amyloid: 2, plaque: 60, rate: 2 };
  // 시간 그래프의 치수(픽셀)
  const plotSize = {
    top: 18, gap: 22, axis: 24,
    stageRow: 13,
    below: { amyloid: 124, amyloidWeek: 84, plaque: 132 },
    low: { rate: 168, nightly: 132, wideFrom: 700, wideGain: 40, fillMax: 400 },   // 아래 그림: 폭이 wideFrom 이상이면 wideGain만큼 더 높게
    weekAmyloidShare: 0.36,
    margin: { left: 38, right: 16, rightLabeled: 46 },
    curveSamples: 56,
    labelClear: { x: 72, y: 15, line: 13 },   // 두 글자(아침 · 정상)가 겹치지 않는 최소 간격
  };
  const mapSize = { row: 17, top: 4, bottom: 24, left: 42, right: 6 };

  // ══ 모델 ═══════════════════════════════════════════════════
  // 선형 합동 생성기. 곱이 2^53을 넘지 않아 배정밀도로 정확하다.
  function makeRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 4294967296;
    };
  }

  // 잠든 시각부터 90분 사이클을 되풀이하며 N2 → N3 → N2 → 렘 순으로 놓고,
  // 교란 단계에 따라 사이사이에 짧은 각성(또는 얕은 잠)을 끼운다. 기상 시각을 넘으면 잘라낸다.
  function buildSleepSegments(start, duration, disruption, random) {
    const segments = [];
    const end = start + duration;
    let cursor = start;

    const push = (stage, length) => {
      if (cursor >= end || length <= 0) return;
      segments.push({ stage, start: cursor, end: Math.min(end, cursor + length) });
      cursor += length;
    };
    // 사이클 한 칸이 끝날 때마다 확률적으로 잠이 얕아지거나 잠깐 깬다. 난수를 뽑는 순서가 곧 밤의 모양이다.
    const maybeArousal = () => {
      if (disruption.arousals <= 0) return;
      if (random() >= disruption.arousals / 4) return;
      push(random() < 0.6 ? "wake" : "n1", disruption.arousalHours * (0.6 + random() * 0.9));
    };

    push("n1", night.onsetHours);
    for (let index = 0; cursor < end; index += 1) {
      const n3Full = Math.max(0, night.n3Start - night.n3Drop * index);
      const n3Share = n3Full * disruption.n3Scale;
      const remShare = Math.min(night.remMax, night.remStart + night.remGrow * index);
      const n2Full = Math.max(0.12, 1 - n3Full - remShare);
      const n2Share = n2Full * (1 - disruption.n2ToN1);
      // 깎여나간 깊은 잠과 밀려난 N2가 모두 얕은 잠으로 간다.
      const n1Share = (n3Full - n3Share) * 0.75 + n2Full * disruption.n2ToN1;

      push("n2", night.cycleHours * n2Share * 0.55);
      push("n1", night.cycleHours * n1Share * 0.5);
      maybeArousal();
      push("n3", night.cycleHours * n3Share);
      push("n1", night.cycleHours * n1Share * 0.5);
      maybeArousal();
      push("n2", night.cycleHours * n2Share * 0.45);
      maybeArousal();
      push("rem", night.cycleHours * remShare);
      maybeArousal();
    }
    return segments;
  }

  const totalHoursOf = (settings) => {
    const lastSleepEnd = (settings.days - 1) * 24 + bedtimeHour + settings.sleepHours;
    return Math.max(settings.days * 24, Math.ceil(lastSleepEnd + 2));
  };

  // 수면 구간 사이를 각성으로 메워 끊기지 않는 하나의 시간표로 만든다.
  function buildTimeline(settings, totalHours) {
    const disruption = disruptions[settings.disruption];
    const sleeps = [];
    const sleepWindows = [];
    for (let day = 0; day < settings.days; day += 1) {
      const start = day * 24 + bedtimeHour;
      // 밤마다 새 생성기를 쓴다. 설정이 같으면 언제나 같은 밤이 나온다.
      const random = makeRandom(seedBase.start + settings.disruption * seedBase.perLevel + day * seedBase.perNight);
      const segments = buildSleepSegments(start, settings.sleepHours, disruption, random);
      segments.forEach((segment) => sleeps.push(segment));
      sleepWindows.push({ start, end: start + settings.sleepHours, segments });
    }
    const timeline = [];
    let cursor = 0;
    sleeps.forEach((segment) => {
      if (segment.start > cursor) timeline.push({ stage: "wake", start: cursor, end: segment.start });
      timeline.push(segment);
      cursor = segment.end;
    });
    if (cursor < totalHours) timeline.push({ stage: "wake", start: cursor, end: totalHours });
    return { timeline, sleepWindows };
  }

  // 적분. 기록은 값을 갱신한 '뒤'의 것이고, 제거 속도만 갱신 '전'의 A로 계산된 값이다(옛 화면과 칸 단위로 같다).
  // options.summaryOnly: 지도처럼 결과(기상 칸과 끝 칸)만 필요할 때는 기록을 남기지 않는다. 적분 자체는 한 줄도 다르지 않다.
  function simulate(settings, options) {
    const summaryOnly = Boolean(options && options.summaryOnly);
    const totalHours = totalHoursOf(settings);
    const { timeline, sleepWindows } = buildTimeline(settings, totalHours);
    const capacity = summaryOnly ? 0 : Math.ceil(totalHours / dt) + 4;
    // 첫 밤의 기상 칸. "아침에 남은 용해성 Aβ"가 이 칸의 값이다.
    const wakeIndex = Math.round((bedtimeHour + settings.sleepHours) / dt);
    let wake = null;
    const hours = new Float64Array(capacity);
    const stages = new Uint8Array(capacity);
    const productions = new Float64Array(capacity);
    const removals = new Float64Array(capacity);
    const amyloids = new Float64Array(capacity);
    const plaques = new Float64Array(capacity);
    const deeps = new Float64Array(capacity);

    let amyloid = initialAmyloid;
    let plaque = 0;
    let deepSleep = 0;
    let index = 0;
    let count = 0;
    // 시각은 0.02를 되풀이해 더한다. 칸 번호에 0.02를 곱하면 경계 칸의 단계가 달라져 옛 값과 어긋난다.
    for (let hour = 0; hour <= totalHours + 1e-9; hour += dt) {
      while (index < timeline.length - 1 && hour >= timeline[index].end) index += 1;
      const stage = timeline[index].stage;
      const rate = production[stage];
      const removal = clearance[stage] * amyloid;
      amyloid = Math.max(0, amyloid + (rate - removal) * responseScale * dt);
      if (amyloid > aggregation.threshold) plaque += (amyloid - aggregation.threshold) * aggregation.rate * dt;
      if (stage === "n3") deepSleep += dt;

      if (count === wakeIndex) wake = { amyloid, plaque, deepSleep };
      if (!summaryOnly) {
        hours[count] = hour;
        stages[count] = stageKeys.indexOf(stage);
        productions[count] = rate;
        removals[count] = removal;
        amyloids[count] = amyloid;
        plaques[count] = plaque;
        deeps[count] = deepSleep;
      }
      count += 1;
    }
    return {
      settings: { sleepHours: settings.sleepHours, disruption: settings.disruption, days: settings.days },
      totalHours, timeline, sleepWindows, count, summaryOnly,
      wake, end: { amyloid, plaque, deepSleep },
      hour: hours, stage: stages, production: productions, removal: removals, amyloid: amyloids, plaque: plaques, deepSleep: deeps,
    };
  }

  const indexAt = (sim, hour) => clamp(Math.round(hour / dt), 0, sim.count - 1);
  // 기록 칸 그대로(옛 화면이 읽던 값). 검증과 시간 그래프가 쓴다.
  function recordAt(sim, hour) {
    const i = indexAt(sim, hour);
    return {
      index: i, hour: sim.hour[i], stage: stageKeys[sim.stage[i]],
      production: sim.production[i], removal: sim.removal[i], amyloid: sim.amyloid[i], plaque: sim.plaque[i], deepSleep: sim.deepSleep[i],
      level: brainLevel(sim.amyloid[i], sim.plaque[i]),
      flow: clamp((sim.removal[i] - sim.production[i]) / flowFull, 0, 1),
    };
  }

  // 그 시각이 속한 구간. 구간은 [시작, 끝)이다: 기상 시각부터는 각성, 23:00부터는 N1.
  function stageAt(sim, hour) {
    const list = sim.timeline;
    let low = 0;
    let high = list.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (list[mid].start <= hour) low = mid; else high = mid - 1;
    }
    const segment = list[low];
    return segment && hour >= segment.start && hour < segment.end ? segment.stage : "wake";
  }

  function brainLevel(amyloid, plaque) {
    return brainTone.floor
      + clamp(amyloid / brainTone.solubleFull, 0, 1) * brainTone.solubleGain
      + clamp(plaque / brainTone.plaqueFull, 0, 1) * brainTone.plaqueGain;
  }

  // 옛 화면의 시계 표기. 분은 버림이고 두 자리로 채운다(공용 formatClock은 반올림하고 시를 채우지 않아 글자가 달라진다).
  function clockText(hour) {
    const clock = (dayStartClock + hour) % 24;
    const whole = Math.floor(clock);
    const minutes = Math.floor((clock - whole) * 60);
    return String(whole).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
  }
  const dayNumber = (hour) => Math.floor(hour / 24) + 1;

  // 재생 헤드가 놓인 시각의 판독값.
  // 숫자(용해성 Aβ · 응집·침착 · 깊은 잠)는 가장 가까운 기록 칸의 값을 그대로 쓴다.
  // 단계 이름과 방향은 연속 시각이 속한 구간으로 정한다. 옛 화면은 이것까지 기록 칸에서 읽어,
  // 0.02를 되풀이해 더한 시각의 오차에 따라 기상 시각이 "N2 · 빠지는 중"으로 찍히기도 했다.
  function readoutAt(sim, hour) {
    const i = indexAt(sim, hour);
    const stage = stageAt(sim, hour);
    const amyloid = sim.amyloid[i];
    const plaque = sim.plaque[i];
    const deepSleep = sim.deepSleep[i];
    const made = production[stage];
    const removed = clearance[stage] * amyloid;
    const clearing = removed >= made;
    return {
      index: i, hour, stage, amyloid, plaque, deepSleep,
      production: made, removal: removed, clearing,
      level: brainLevel(amyloid, plaque),
      flow: clamp((removed - made) / flowFull, 0, 1),
      text: {
        clock: (sim.settings.days > 1 ? dayNumber(hour) + "일차 " : "") + clockText(hour),
        stage: stageLabels[stage],
        amyloid: amyloid.toFixed(2),
        direction: clearing ? "빠지는 중" : "쌓이는 중",
        plaque: (plaque * 100).toFixed(1),
        deepSleep: formatDuration(deepSleep),
      },
    };
  }

  // 밤별 요약. 평균을 새로 만들지 않고 밤마다의 실제 값을 쓴다(교란 단계에서는 밤마다 씨앗이 달라 값이 흔들린다).
  function nightsOf(sim) {
    let deepBefore = 0;
    return sim.sleepWindows.map((window, at) => {
      const bed = indexAt(sim, window.start);
      const wake = indexAt(sim, window.end);
      const awake = window.segments.filter((segment) => segment.stage === "wake");
      const summary = {
        night: at + 1, start: window.start, end: window.end,
        bedAmyloid: sim.amyloid[bed], wakeAmyloid: sim.amyloid[wake],
        deepSleep: sim.deepSleep[wake] - deepBefore, deepSleepTotal: sim.deepSleep[wake],
        bedPlaque: sim.plaque[bed], wakePlaque: sim.plaque[wake],
        awakeHours: awake.reduce((sum, segment) => sum + (segment.end - segment.start), 0), awakenings: awake.length,
        level: brainLevel(sim.amyloid[wake], sim.plaque[wake]),
      };
      deepBefore = sim.deepSleep[wake];
      return summary;
    });
  }

  // 결과 한 벌: 아침에 남은 용해성 Aβ(첫 밤의 기상 칸), 그때까지 잔 깊은 잠, 그래프 끝의 침착.
  // "아침"은 시계의 07:00이 아니라 기상 시각이다. 07:00으로 재면 4시간 수면은 네 시간을 깨어 있은 값이 되어
  // "8시간 교란이 4시간 정상보다 나쁘다"는 대비가 뒤집힌다.
  function outcomeOf(sim) {
    const { wake, end } = sim;
    return {
      wakeHour: bedtimeHour + sim.settings.sleepHours,
      wakeAmyloid: wake.amyloid, wakeDeepSleep: wake.deepSleep, wakePlaque: wake.plaque,
      wakeLevel: brainLevel(wake.amyloid, wake.plaque),
      endAmyloid: end.amyloid, endPlaque: end.plaque, endDeepSleep: end.deepSleep,
      endLevel: brainLevel(end.amyloid, end.plaque),
      text: {
        wakeClock: clockText(bedtimeHour + sim.settings.sleepHours),
        wakeAmyloid: wake.amyloid.toFixed(2),
        wakeDeepSleep: formatDuration(wake.deepSleep),
        wakePlaque: (wake.plaque * 100).toFixed(1),
        endPlaque: (end.plaque * 100).toFixed(1),
        endDeepSleep: formatDuration(end.deepSleep),
      },
    };
  }

  // 기준과의 차이는 화면에 적힌 두 숫자끼리 뺀다. 내부값으로 빼면 1.38 − 1.02가 +0.35로 적혀 눈앞의 숫자와 어긋난다.
  function shownDifference(text, baseText, digits) {
    const diff = Number(text) - Number(baseText);
    const rounded = Number(diff.toFixed(digits));
    if (rounded === 0) return { value: 0, text: "같음" };
    return { value: rounded, text: (rounded > 0 ? "+" : "−") + Math.abs(rounded).toFixed(digits) };
  }

  const sleepHourSteps = [];
  for (let value = 2; value <= 10 + 1e-9; value += 0.25) sleepHourSteps.push(value);

  const model = {
    production, clearance, responseScale, aggregation, night, disruptions,
    dayStartClock, bedtimeClock, bedtimeHour, dt, initialAmyloid, baseSpeed, brainTone, flowFull,
    stageKeys, stageLabels, defaults, sleepHourSteps,
    makeRandom, buildSleepSegments, totalHoursOf, simulate, recordAt, readoutAt, stageAt, nightsOf, outcomeOf,
    brainLevel, clockText, shownDifference,
  };
  // 검증 스크립트가 화면을 거치지 않고 모델을 대조할 수 있게 내놓는다.
  window.WWS_AMYLOID = model;

  // ══ 화면 ═══════════════════════════════════════════════════
  const root = document.getElementById("am-root");
  if (!root) return;
  const byId = (id) => document.getElementById(id);
  const outCache = {};
  // 같은 값을 여러 자리(레일의 큰 수치, 좁은 화면의 결과 줄, 재생 막대 아래)에 적는다. 이름 하나로 한 번에 쓴다.
  const out = (name) => outCache[name] || (outCache[name] = Array.from(root.querySelectorAll('[data-out="' + name + '"]')));
  const setOut = (name, text) => out(name).forEach((node) => { if (node.textContent !== text) node.textContent = text; });
  const deltaNodes = (name) => root.querySelectorAll('[data-delta="' + name + '"]');
  const percent = (value) => clamp(value * 100, 0, 100).toFixed(2) + "%";

  // ── 색표 ────────────────────────────────────────────────
  // 뇌 단면 · 색 눈금 · 곡선 · 지도 · 견본이 모두 이 표 하나에서 색을 받는다.
  const lut = (() => {
    const stops = petStops.map((at, index) => {
      const hex = token("--am-pet-" + index);
      return { at, rgb: [1, 3, 5].map((from) => parseInt(hex.slice(from, from + 2), 16)) };
    });
    const table = new Uint8ClampedArray(256 * 3);
    for (let index = 0; index < 256; index += 1) {
      const at = index / 255;
      let upper = 1;
      while (upper < stops.length - 1 && stops[upper].at < at) upper += 1;
      const a = stops[upper - 1];
      const b = stops[upper];
      const mix = clamp((at - a.at) / (b.at - a.at), 0, 1);
      for (let channel = 0; channel < 3; channel += 1) table[index * 3 + channel] = lerp(a.rgb[channel], b.rgb[channel], mix);
    }
    return table;
  })();
  const colorAt = (tone) => {
    const at = Math.round(clamp(tone, 0, 1) * 255) * 3;
    return "rgb(" + lut[at] + " " + lut[at + 1] + " " + lut[at + 2] + ")";
  };
  // 모델의 수준 → 색표의 자리
  function toneOf(level) {
    const knots = toneKnots;
    if (level <= knots[0][0]) return knots[0][1];
    for (let at = 1; at < knots.length; at += 1) {
      if (level <= knots[at][0]) {
        const [x0, y0] = knots[at - 1];
        const [x1, y1] = knots[at];
        return y0 + ((level - x0) / (x1 - x0)) * (y1 - y0);
      }
    }
    return knots[knots.length - 1][1];
  }
  const toneWords = [[0.45, "낮은 편"], [0.62, "중간"], [0.82, "높은 편"], [Infinity, "매우 높음"]];
  const wordFor = (list, value) => list.find((entry) => value <= entry[0]);

  // ── 뇌 단면 ──────────────────────────────────────────────
  // 손으로 그린 해부 윤곽(고랑 · 뇌실 · 깊은 회백질)을 한 번 격자로 굽고, 그 뒤로는 색만 다시 입힌다.
  // 격자의 값은 "그 자리가 얼마나 밝게 빛나는 조직인가"(피질 1, 백질 0.38, 뇌실 0.04)이고,
  // 여기에 지금의 색 자리를 곱해 색표에서 색을 찾는다. 그래서 피질이 가장 먼저, 가장 뜨겁게 달아오른다.
  const quadAt = (a, c, b, t) => [
    (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0],
    (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1],
  ];

  function buildBrainField() {
    const art = brainArt;
    const k = art.grid;
    const W = art.width * k;
    const H = art.height * k;
    const size = W * H;
    const board = document.createElement("canvas");
    board.width = W;
    board.height = H;
    const pen = board.getContext("2d", { willReadFrequently: true });
    // 색을 정하지 않고 그리면 불투명한 먹으로 칠해진다. 그 불투명도만 읽어 마스크로 쓴다.
    const mask = (drawing) => {
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, W, H);
      pen.setTransform(k, 0, 0, k, 0, 0);
      drawing(pen);
      const data = pen.getImageData(0, 0, W, H).data;
      const alpha = new Float32Array(size);
      for (let at = 0; at < size; at += 1) alpha[at] = data[at * 4 + 3] / 255;
      return alpha;
    };
    const both = (g, drawing) => {
      drawing(g);
      g.save();
      g.translate(art.width, 0);
      g.scale(-1, 1);
      drawing(g);
      g.restore();
    };
    const oval = (g, shape) => { g.beginPath(); g.ellipse(shape.x, shape.y, shape.rx, shape.ry, shape.turn || 0, 0, Math.PI * 2); g.fill(); };

    const hullPath = new Path2D(art.outline);
    const hull = mask((g) => g.fill(hullPath));
    // 가운데에서 그 각도로 나아가 윤곽선에 닿는 거리. 고랑을 표면에서부터 파기 위해 잰다.
    const edgeRadius = (dx, dy) => {
      let r = 24;
      for (; r < 170; r += 0.5) {
        const x = Math.round((art.midX + dx * r) * k);
        const y = Math.round((art.midY + dy * r) * k);
        if (x < 0 || y < 0 || x >= W || y >= H || hull[y * W + x] < 0.5) break;
      }
      return r;
    };

    // 고랑: 표면에서 안쪽으로 파고드는 가는 틈. 뇌척수액이 이 틈을 따라 들어온다.
    const random = makeRandom(art.seed);
    const cuts = [];
    const jitter = art.sulcusJitter;
    [1, -1].forEach((side) => {
      const along = (degrees) => {
        const angle = (degrees * Math.PI) / 180;
        return [Math.sin(angle) * side, -Math.cos(angle)];
      };
      const dig = (degrees, depth, bend, mouth, tip, fork) => {
        const [dx, dy] = along(degrees);
        const r = edgeRadius(dx, dy);
        const start = [art.midX + dx * (r + 2.5), art.midY + dy * (r + 2.5)];
        const end = [art.midX + dx * (r - depth), art.midY + dy * (r - depth)];
        const ctrl = [(start[0] + end[0]) / 2 - dy * bend * side, (start[1] + end[1]) / 2 + dx * bend * side];
        const cut = { start, ctrl, end, mouth, tip, flows: true };
        cuts.push(cut);
        if (fork) {
          // 깊은 고랑은 중간에서 한 번 갈라진다. 곧은 가시만 나란하면 톱니바퀴처럼 보인다.
          const from = quadAt(start, ctrl, end, art.branchAt);
          const turn = fork * side;
          const bx = -dx * Math.cos(turn) + dy * Math.sin(turn);
          const by = -dx * Math.sin(turn) - dy * Math.cos(turn);
          const reach = depth * art.branchLength;
          cuts.push({
            start: from, ctrl: [from[0] + bx * reach * 0.5 - dx * 1.5, from[1] + by * reach * 0.5 - dy * 1.5], end: [from[0] + bx * reach, from[1] + by * reach],
            mouth: lerp(mouth, tip, art.branchAt), tip: tip * 0.9, flows: false,
          });
        }
        return cut;
      };
      art.sulci.forEach(([degrees, depth, bend, fork]) => {
        dig(degrees + (random() - 0.5) * jitter.angle, depth + (random() - 0.5) * jitter.depth, bend + (random() - 0.5) * jitter.bend, art.sulcusMouth, art.sulcusTip, fork);
      });
      // 실비우스 고랑과 그 바닥의 섬엽. 이 높이의 단면에서 가장 깊은 틈이다. 섬엽은 바깥으로 배가 부른 활 모양이다.
      const sylvian = dig(art.sylvian.angle + (random() - 0.5) * 2, art.sylvian.depth, art.sylvian.bend, art.sylvian.mouth, art.sylvian.tip, 0);
      const floor = sylvian.end;
      cuts.push({
        start: [floor[0] - 4 * side, floor[1] - art.sylvian.insulaFront],
        ctrl: [floor[0] + art.sylvian.insulaBow * side, floor[1] + 1],
        end: [floor[0] - 2 * side, floor[1] + art.sylvian.insulaBack],
        mouth: art.sylvian.tip * 0.8, tip: art.sylvian.tip * 0.7, flows: false,
      });
    });
    // 두 반구 사이의 틈(앞과 뒤). 가운데는 뇌량이 이어 준다.
    [art.fissure.front, art.fissure.back].forEach(([from, to]) => {
      cuts.push({ start: [art.midX, from], ctrl: [art.midX + 0.8, (from + to) / 2], end: [art.midX, to], mouth: art.fissure.mouth, tip: art.fissure.tip, flows: true });
    });
    const carve = (g, cut) => {
      const steps = 10;
      const left = [];
      const right = [];
      for (let at = 0; at <= steps; at += 1) {
        const t = at / steps;
        const p = quadAt(cut.start, cut.ctrl, cut.end, t);
        const before = quadAt(cut.start, cut.ctrl, cut.end, Math.max(0, t - 0.03));
        const after = quadAt(cut.start, cut.ctrl, cut.end, Math.min(1, t + 0.03));
        const length = Math.hypot(after[0] - before[0], after[1] - before[1]) || 1;
        const nx = -(after[1] - before[1]) / length;
        const ny = (after[0] - before[0]) / length;
        const half = lerp(cut.mouth, cut.tip, t) / 2;
        left.push([p[0] + nx * half, p[1] + ny * half]);
        right.push([p[0] - nx * half, p[1] - ny * half]);
      }
      g.beginPath();
      left.concat(right.reverse()).forEach((p, at) => { if (at) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(cut.end[0], cut.end[1], cut.tip / 2, 0, Math.PI * 2);
      g.fill();
    };
    const carved = mask((g) => cuts.forEach((cut) => carve(g, cut)));
    const ventricles = mask((g) => {
      both(g, (h) => { h.fill(new Path2D(art.frontalHorn)); h.fill(new Path2D(art.occipitalHorn)); });
      oval(g, art.thirdVentricle);
    });
    const striatum = mask((g) => both(g, (h) => { oval(h, art.caudate); h.fill(new Path2D(art.putamen)); }));
    const thalamus = mask((g) => both(g, (h) => h.fill(new Path2D(art.thalamus))));

    // 표면(윤곽 바깥 + 고랑)까지의 거리. 이 거리가 피질 두께보다 짧은 곳이 피질이다 → 띠가 고랑을 따라 접힌다.
    const far = 1e6;
    const distance = new Float32Array(size);
    const inside = new Uint8Array(size);
    for (let at = 0; at < size; at += 1) {
      inside[at] = hull[at] > 0.5 && carved[at] < 0.5 ? 1 : 0;
      distance[at] = inside[at] ? far : 0;
    }
    const diagonal = Math.SQRT2;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const at = y * W + x;
        if (!distance[at]) continue;
        let best = distance[at];
        if (x > 0) best = Math.min(best, distance[at - 1] + 1);
        if (y > 0) {
          best = Math.min(best, distance[at - W] + 1);
          if (x > 0) best = Math.min(best, distance[at - W - 1] + diagonal);
          if (x < W - 1) best = Math.min(best, distance[at - W + 1] + diagonal);
        }
        distance[at] = best;
      }
    }
    for (let y = H - 1; y >= 0; y -= 1) {
      for (let x = W - 1; x >= 0; x -= 1) {
        const at = y * W + x;
        if (!distance[at]) continue;
        let best = distance[at];
        if (x < W - 1) best = Math.min(best, distance[at + 1] + 1);
        if (y < H - 1) {
          best = Math.min(best, distance[at + W] + 1);
          if (x < W - 1) best = Math.min(best, distance[at + W + 1] + diagonal);
          if (x > 0) best = Math.min(best, distance[at + W - 1] + diagonal);
        }
        distance[at] = best;
      }
    }

    // 얼룩: 굵은 격자와 잔 격자의 난수를 부드럽게 이어 붙인다. 고르게 칠하면 그림이 아니라 도형처럼 보인다.
    const ease = (t) => t * t * (3 - 2 * t);
    const noise = (cellSize) => {
      const cell = cellSize * k;
      const columns = Math.ceil(W / cell) + 2;
      const lattice = [];
      for (let at = 0; at < columns * (Math.ceil(H / cell) + 2); at += 1) lattice.push(random());
      return (x, y) => {
        const gx = x / cell;
        const gy = y / cell;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const fx = ease(gx - ix);
        const fy = ease(gy - iy);
        const from = iy * columns + ix;
        return lerp(lerp(lattice[from], lattice[from + 1], fx), lerp(lattice[from + columns], lattice[from + columns + 1], fx), fy);
      };
    };
    const coarse = noise(art.mottle.cell);
    const fine = noise(art.mottle.fineCell);
    const mottleAt = (x, y) => lerp(coarse(x, y), fine(x, y), art.mottle.fineShare);

    const ribbon = art.cortexWidth * k;
    const soft = art.cortexSoft * k;
    let value = new Float32Array(size);
    let alpha = new Float32Array(size);
    for (let y = 0; y < H; y += 1) {
      // 뒤통수 쪽 피질은 조금 덜 밝게(아밀로이드가 덜 쌓이는 곳). 앞뒤 차이가 있어야 방향이 읽힌다.
      const v = (y / k - art.midY) / art.halfHeight;
      const back = clamp((v - 0.7) / 0.28, 0, 1);
      for (let x = 0; x < W; x += 1) {
        const at = y * W + x;
        if (!inside[at]) continue;
        alpha[at] = 1;
        if (ventricles[at] > 0.5) { value[at] = tissue.ventricle; continue; }
        const grain = mottleAt(x, y);
        const side = Math.abs(x / k - art.midX) / art.halfWidth;
        const band = Math.exp(-((v - 0.02) / 0.13) * ((v - 0.02) / 0.13)) * clamp((side - 0.55) / 0.3, 0, 1);
        const cortex = tissue.cortex * (1 - 0.2 * back - 0.1 * band) * (1 - art.mottle.depth * grain);
        // 백질은 피질 곁에서 밝고 속으로 갈수록 어둡다. 한 가지 색으로 칠하면 종이를 오려 붙인 것처럼 보인다.
        const depth = clamp((distance[at] - ribbon) / (art.whiteFade * k), 0, 1);
        const white = tissue.white * lerp(1.3, 0.72, depth) * (1 - art.mottle.white * grain);
        const deep = striatum[at] > 0.5 ? tissue.striatum * (1 - art.mottle.white * grain) : thalamus[at] > 0.5 ? tissue.thalamus * (1 - art.mottle.white * grain) : white;
        const share = ease(clamp((ribbon + soft - distance[at]) / (2 * soft), 0, 1));
        value[at] = lerp(deep, cortex, share);
      }
    }
    const blurred = (source, radius) => {
      const win = radius * 2 + 1;
      const pass = new Float32Array(size);
      const result = new Float32Array(size);
      for (let y = 0; y < H; y += 1) {
        const row = y * W;
        let sum = 0;
        for (let x = -radius; x <= radius; x += 1) sum += source[row + clamp(x, 0, W - 1)];
        for (let x = 0; x < W; x += 1) {
          pass[row + x] = sum / win;
          sum += source[row + Math.min(W - 1, x + radius + 1)] - source[row + Math.max(0, x - radius)];
        }
      }
      for (let x = 0; x < W; x += 1) {
        let sum = 0;
        for (let y = -radius; y <= radius; y += 1) sum += pass[clamp(y, 0, H - 1) * W + x];
        for (let y = 0; y < H; y += 1) {
          result[y * W + x] = sum / win;
          sum += pass[Math.min(H - 1, y + radius + 1) * W + x] - pass[Math.max(0, y - radius) * W + x];
        }
      }
      return result;
    };
    // 또렷한 그림에, 크게 번진 그림을 조금 섞는다. 밝은 피질이 주변으로 스며 PET 영상처럼 부드러워진다.
    const crisp = blurred(blurred(value, art.blur), art.blur);
    const glow = blurred(blurred(value, art.spill.radius), art.spill.radius);
    for (let at = 0; at < size; at += 1) value[at] = crisp[at] * art.spill.crisp + glow[at] * art.spill.glow;
    alpha = blurred(alpha, 1);
    // 번지면 봉우리가 낮아진다. 가장 밝은 피질이 다시 1이 되게 맞춰, 색 눈금의 '지금'이 가장 뜨거운 자리의 색과 같게 한다.
    let peak = 0;
    for (let at = 0; at < size; at += 1) if (value[at] > peak) peak = value[at];
    const opacity = new Uint8ClampedArray(size);
    for (let at = 0; at < size; at += 1) {
      value[at] /= peak;
      opacity[at] = clamp(alpha[at] * 1.6, 0, 1) * 255;
    }
    return { width: W, height: H, value, opacity, cuts, hullPath };
  }

  function makeBrain(node) {
    const art = brainArt;
    const field = buildBrainField();
    const image = document.createElement("canvas");
    image.width = field.width;
    image.height = field.height;
    const imagePen = image.getContext("2d");
    const pixels = imagePen.createImageData(field.width, field.height);
    const skullColor = token("--line-3");
    // 흐름의 색은 '제거'의 청록을 밝힌 것이다. 씻어내는 것이 곧 제거다.
    const csfColor = WWS.mixColors([{ color: token("--d-clear"), weight: 2 }, { color: token("--text-1"), weight: 3 }], token("--text-1"));
    const streaks = field.cuts.filter((cut) => cut.flows).map((cut, at) => ({ cut, offset: (at * 0.618) % 1, speed: 0.8 + ((at * 0.37) % 0.5) }));
    let tone = -1;
    let flow = 0;
    let phase = flowArt.stillPhase;
    let surface = null;

    function paint() {
      const data = pixels.data;
      const { value, opacity } = field;
      for (let at = 0, to = value.length; at < to; at += 1) {
        const from = ((value[at] * tone * 255 + 0.5) | 0) * 3;
        const put = at * 4;
        data[put] = lut[from];
        data[put + 1] = lut[from + 1];
        data[put + 2] = lut[from + 2];
        data[put + 3] = opacity[at];
      }
      imagePen.putImageData(pixels, 0, 0);
    }
    const grown = (ctx, factorX, factorY, drawing) => {
      ctx.save();
      ctx.translate(art.midX, art.midY);
      ctx.scale(factorX, factorY);
      ctx.translate(-art.midX, -art.midY);
      drawing();
      ctx.restore();
    };
    function draw() {
      if (!surface || tone < 0) return;
      const { ctx, width, height } = surface;
      if (!width || !height) return;
      ctx.clearRect(0, 0, width, height);
      const fit = Math.min(width / art.width, height / art.height);
      ctx.save();
      ctx.translate((width - art.width * fit) / 2, (height - art.height * fit) / 2);
      ctx.scale(fit, fit);
      const flowing = flow > flowArt.quiet;

      // 뇌와 두개골 사이의 틈. 뇌척수액이 여기를 돈다. 흐름이 셀수록 밝아진다.
      ctx.lineJoin = "round";
      ctx.strokeStyle = csfColor;
      ctx.globalAlpha = flowArt.ringRest + flowArt.ringGain * flow;
      ctx.lineWidth = flowArt.ringWidth;
      grown(ctx, art.csfRing, art.csfRing * 0.99, () => ctx.stroke(field.hullPath));
      ctx.globalAlpha = 1;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, art.width, art.height);

      ctx.strokeStyle = skullColor;
      ctx.lineWidth = 1.1;
      grown(ctx, art.skull, art.skull * 0.985, () => ctx.stroke(field.hullPath));

      if (flowing) {
        // 틈을 도는 점선과, 고랑을 타고 안으로 드는 줄기. 멈춘 화면에서도 같은 자리에 그려져 "씻기는 중"이 읽힌다.
        ctx.strokeStyle = csfColor;
        ctx.lineCap = "round";
        ctx.globalAlpha = 0.25 + 0.7 * flow;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(flowArt.dash);
        ctx.lineDashOffset = -phase * flowArt.dashSpeed;
        grown(ctx, art.csfRing, art.csfRing * 0.99, () => ctx.stroke(field.hullPath));
        ctx.setLineDash([]);
        streaks.forEach((streak) => {
          const head = (phase * flowArt.streakSpeed * streak.speed + streak.offset) % 1;
          const tail = Math.max(0, head - flowArt.streakLength);
          const strength = flow * Math.sin(Math.PI * head);
          if (strength < 0.02) return;
          const { cut } = streak;
          const parts = 6;
          for (let at = 0; at < parts; at += 1) {
            const a = quadAt(cut.start, cut.ctrl, cut.end, lerp(tail, head, at / parts));
            const b = quadAt(cut.start, cut.ctrl, cut.end, lerp(tail, head, (at + 1) / parts));
            // 머리 쪽이 밝고 꼬리로 갈수록 흐려진다. 넓고 옅은 번짐 위에 가는 심을 얹는다.
            const fade = (at + 1) / parts;
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
            ctx.globalAlpha = strength * fade * 0.28;
            ctx.lineWidth = flowArt.streakGlow;
            ctx.stroke();
            ctx.globalAlpha = strength * fade;
            ctx.lineWidth = flowArt.streakWidth;
            ctx.stroke();
          }
        });
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }
    // WWS.canvas는 만들자마자 크기를 맞추고 onResize를 부른다. 그때는 아직 돌려받은 것이 없으므로 인자로 받는다.
    WWS.canvas(node, { onResize: (fitted) => { surface = fitted; draw(); } });
    const ticker = WWS.loop((dt) => { phase += dt; draw(); });
    // 흐름이 있을 때만, 움직임을 줄이지 않았을 때만 돈다. 재생이 멈춰 있어도 그 시각의 뇌는 씻기는 중이다.
    function sync() {
      const moving = flow > flowArt.quiet && !WWS.prefersReducedMotion() && !document.hidden;
      if (moving && !ticker.running) ticker.start();
      if (!moving && ticker.running) { ticker.stop(); phase = flowArt.stillPhase; }
    }
    document.addEventListener("visibilitychange", sync);
    return {
      update(nextTone, nextFlow) {
        const repaint = Math.abs(nextTone - tone) > 0.0015;
        if (repaint) { tone = nextTone; paint(); }
        const reflow = nextFlow !== flow;
        flow = nextFlow;
        sync();
        if ((repaint || reflow) && !ticker.running) draw();
      },
      get animating() { return ticker.running; },
    };
  }

  // ── 상태 ────────────────────────────────────────────────
  const state = Object.assign({}, defaults);     // 조절부가 정하는 것
  const view = { hour: 0 };                      // 재생 헤드(시뮬레이션 시각). 설정을 바꿔도 지킨다
  let sim = null;
  let outcome = null;
  let mix = null;
  let warp = null;
  let parked = true;       // 아침에 세워 둔 채인가. 그때의 재생은 처음(07:00)부터다
  let playNote = "idle";   // 재생이 실제로 겪은 일: idle | playing | paused | ended
  let pendingHour = null;
  const baseline = {};     // 기간(1 · 7)마다 한 번만 만든다
  const mapData = {};
  const spanKey = () => (state.days > 1 ? "week" : "single");
  const tempo = () => playTempo[spanKey()];
  const isBaseline = () => state.sleepHours === baselineSettings.sleepHours && state.disruption === baselineSettings.disruption;
  const baseOf = (days) => {
    if (!baseline[days]) {
      const baseSim = simulate({ sleepHours: baselineSettings.sleepHours, disruption: baselineSettings.disruption, days });
      baseline[days] = { sim: baseSim, outcome: outcomeOf(baseSim), nights: nightsOf(baseSim) };
    }
    return baseline[days];
  };

  // 밤의 구성: 첫 밤을 단계별로 얼마나 보냈는가(시간).
  function mixOf(run) {
    const sums = { n3: 0, n2: 0, rem: 0, n1: 0, wake: 0 };
    run.sleepWindows[0].segments.forEach((segment) => { sums[segment.stage] += segment.end - segment.start; });
    return sums;
  }

  // 낮을 빠르게, 밤을 천천히: 재생 테이프(0~1)와 시뮬레이션 시각 사이의 꺾은선.
  function buildWarp() {
    const slow = tempo().nightSlowdown;
    const knots = [{ hour: 0, weight: 0 }];
    let weight = 0;
    let cursor = 0;
    sim.sleepWindows.forEach((night) => {
      weight += night.start - cursor;
      knots.push({ hour: night.start, weight });
      weight += (night.end - night.start) * slow;
      knots.push({ hour: night.end, weight });
      cursor = night.end;
    });
    weight += sim.totalHours - cursor;
    knots.push({ hour: sim.totalHours, weight });
    const between = (key, other, at) => {
      for (let index = 1; index < knots.length; index += 1) {
        if (at <= knots[index][key] || index === knots.length - 1) {
          const a = knots[index - 1];
          const b = knots[index];
          const span = b[key] - a[key];
          return span > 0 ? a[other] + ((at - a[key]) / span) * (b[other] - a[other]) : b[other];
        }
      }
      return knots[knots.length - 1][other];
    };
    return {
      toHour: (at) => (at >= 1 ? sim.totalHours : between("weight", "hour", at * weight)),
      toTape: (hour) => (hour >= sim.totalHours ? 1 : between("hour", "weight", hour) / weight),
    };
  }

  // 재생과 그래프를 만들기 전에 첫 밤을 계산해 둔다(둘 다 전체 길이를 읽는다).
  sim = simulate(state);
  outcome = outcomeOf(sim);
  mix = mixOf(sim);
  warp = buildWarp();

  // ── 재생 ────────────────────────────────────────────────
  const tapeOptions = {
    from: 0, to: 1, duration: playTempo.single.seconds,
    // 움직임 줄이기에서는 끝없이 도는 재생을 기본으로 켜지 않는다(단추로 켤 수는 있다).
    loop: loopPlay.byDefault && !WWS.prefersReducedMotion(), loopHold: loopPlay.holdSeconds,
    onUpdate(at) {
      // 손으로 옮긴 시각은 꺾은선을 왕복시키지 않고 그대로 쓴다. 왕복하면 07:00이 06:59:59.99…가 되어
      // 기상 시각의 단계가 '각성'이 아니라 마지막 수면 단계로 읽힌다.
      view.hour = pendingHour === null ? warp.toHour(at) : pendingHour;
      pendingHour = null;
      if (sim) renderNow();
    },
    onEnd() { playNote = "ended"; renderStatus(); },
  };
  const tape = WWS.playback(tapeOptions);
  function seek(hour) {
    pendingHour = clamp(hour, 0, sim.totalHours);
    tape.seek(warp.toTape(pendingHour));
  }
  function userSeek(hour) {
    parked = false;
    tape.pause();
    seek(hour);
  }
  function play() {
    // 아침에 세워 둔 화면에서 누른 재생은 하루의 처음부터 흐른다. 아침에서 이어 가면 두 시간 만에 끝난다.
    if (parked && !tape.ended) seek(0);
    parked = false;
    tape.play();
  }
  // 재생 막대와 그래프의 문지르기는 '칸'으로 센다(하룻밤 15분, 7일 1시간). 전체 길이가 설정에 따라 달라지므로
  // 범위를 그때그때 읽게 한다.
  const player = {
    get from() { return 0; },
    get to() { return sim.totalHours / tempo().unit; },
    get time() { return view.hour / tempo().unit; },
    get playing() { return tape.playing; },
    get ended() { return tape.ended; },
    get rate() { return tape.rate; },
    get loop() { return tape.loop; },
    setLoop(on) { tape.setLoop(on); },
    play,
    pause() { tape.pause(); },
    toggle() { if (tape.playing) tape.pause(); else play(); },
    seek(steps) { parked = false; seek(steps * tempo().unit); },
    setRate(rate) { tape.setRate(rate); },
    on(listener) { tape.on(() => listener(player)); },
  };

  // ── 글자 ────────────────────────────────────────────────
  const dayWord = (hour) => (state.days > 1 ? dayNumber(hour) + "일차" : hour < 24 - dayStartClock ? "첫날" : "다음 날");
  const whenText = (hour) => (state.days > 1 ? dayNumber(hour) + "일차 " : hour < 24 - dayStartClock ? "" : "다음 날 ") + clockText(hour);
  const speech = (hour) => {
    const now = readoutAt(sim, hour);
    return whenText(hour) + ", " + now.text.stage + ", 용해성 Aβ " + now.text.amyloid + ", " + now.text.direction;
  };
  const settingText = (settings) => formatDuration(settings.sleepHours) + " · " + (settings.disruption ? "교란 " + disruptions[settings.disruption].label : "정상");

  // ── 시간 그래프 ───────────────────────────────────────────
  const stageRows = [
    { key: "wake", label: "각성" },
    { key: "rem", label: "REM", tone: "var(--stage-rem)", bar: true },
    { key: "n1", label: "N1" },
    { key: "n2", label: "N2" },
    { key: "n3", label: "N3", tone: "var(--stage-deep)", bar: true },
  ];
  let gradientCount = 0;
  const subFrame = (fr, top, bottom) => Object.assign({}, fr, {
    plot: { left: fr.plot.left, right: fr.plot.right, width: fr.plot.width, top, bottom, height: bottom - top },
  });
  // 기록 칸을 화면 폭에 맞게 솎는다. 하룻밤 1,301칸 · 7일 8,501칸을 다 그리면 한 픽셀에 여러 점이 겹친다.
  function sampled(run, series, x, y, width) {
    // 기준이나 직전의 밤이 지금 밤보다 길면(기상이 늦으면) 그 선이 가로축 오른쪽 끝을 넘는다. 지금 가로축의 끝에서 끊는다.
    const count = Math.min(run.count, sim.count);
    const stride = Math.max(1, Math.floor(count / (width * 1.5)));
    const points = [];
    for (let at = 0; at < count; at += stride) points.push([x(run.hour[at]), y(series[at])]);
    const last = count - 1;
    if ((last % stride) !== 0) points.push([x(run.hour[last]), y(series[last])]);
    return points;
  }
  // 머리띠 없는 띠는 직접 그린다. 공용 chart.band에 cap: false를 주면 묶음 안에 "null"이라는 글자 마디가 남는다.
  const plainBand = (sub, from, to, className, tone) => sub.add("rect", {
    class: "c-band " + className, x: Math.min(from, to), y: sub.plot.top, width: Math.abs(to - from), height: sub.plot.height, style: tone ? "--tone: " + tone : null,
  });
  const nightBands = (sub, x) => sim.sleepWindows.forEach((night) => plainBand(sub, x(night.start), x(night.end), "c-band--night"));
  const deepBands = (sub, x, cap) => sim.timeline.forEach((segment) => {
    if (segment.stage !== "n3") return;
    if (cap) chart.band(sub, { from: x(segment.start), to: x(segment.end), tone: "var(--stage-deep)", className: "am-deep" });
    else plainBand(sub, x(segment.start), x(segment.end), "am-deep", "var(--stage-deep)");
  });
  const panelTitle = (sub, text) => sub.add("text", { class: "c-quiet", x: sub.plot.left, y: sub.plot.top - 7 }, text);

  const panels = {
    // 수면 단계 띠. 아래의 곡선과 같은 가로축이라, N3 막대 바로 밑에서 곡선이 가장 가파르게 떨어진다.
    stages(sub, x) {
      nightBands(sub, x);
      chart.hypnogram(sub, {
        segments: sim.timeline.map((segment) => ({ from: segment.start, to: segment.end, stage: segment.stage })),
        rows: stageRows, x, top: sub.plot.top, rowHeight: sub.plot.height / stageRows.length, labelX: sub.plot.left - 8,
      });
      const night = sim.sleepWindows[0];
      // 두 시간만 자는 밤에는 두 낱말이 붙는다. 그때는 양쪽으로 벌려 적는다.
      const tight = x(night.end) - x(night.start) < 34;
      sub.add("text", { class: "c-quiet", x: x(night.start), y: sub.plot.top - 7, "text-anchor": tight ? "end" : "middle" }, "취침");
      sub.add("text", { class: "c-quiet", x: x(night.end), y: sub.plot.top - 7, "text-anchor": tight ? "start" : "middle" }, "기상");
    },

    // 용해성 Aβ. 선의 색은 그 시각의 뇌 단면 색이다(같은 색표).
    amyloid(sub, x, context) {
      const { plot } = sub;
      const single = state.days === 1;
      const y = chart.scale(plotRange.amyloid[0], plotRange.amyloid[1], plot.bottom, plot.top);
      const threshold = y(aggregation.threshold);
      nightBands(sub, x);
      if (single) deepBands(sub, x, false);
      chart.axisY(sub, { scale: y, ticks: plotRange.amyloidTicks, format: (value) => value.toFixed(1), baseline: false });
      panelTitle(sub, "용해성 Aβ 농도");
      // 문턱 위에 머문 넓이가 곧 응집·침착으로 넘어가는 몫이다.
      const points = sampled(sim, sim.amyloid, x, y, plot.width);
      const over = points.map((p) => [p[0], Math.min(p[1], threshold)]);
      sub.add("path", { class: "c-area am-over", d: chart.area(over, threshold) });
      sub.add("line", { class: "c-refline", x1: plot.left, x2: plot.right, y1: threshold, y2: threshold });
      if (context.base) sub.add("path", { class: "c-base", d: chart.line(sampled(context.base.sim, context.base.sim.amyloid, x, y, plot.width)) });
      if (context.ghost) sub.add("path", { class: "c-ghost", d: chart.line(sampled(context.ghost.sim, context.ghost.sim.amyloid, x, y, plot.width)) });

      gradientCount += 1;
      const id = "am-heat-" + gradientCount;
      const gradient = create("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: plot.left, x2: plot.right, y1: 0, y2: 0 });
      for (let at = 0; at <= plotSize.curveSamples; at += 1) {
        const record = recordAt(sim, (sim.totalHours * at) / plotSize.curveSamples);
        gradient.append(create("stop", { offset: (at / plotSize.curveSamples).toFixed(4), "stop-color": colorAt(toneOf(record.level)) }));
      }
      const defs = create("defs");
      defs.append(gradient);
      sub.svg.append(defs);
      sub.add("path", { class: "am-curve", d: chart.line(points), stroke: "url(#" + id + ")" });

      // 아침(기상 시각)의 점. 하룻밤이면 값을 곁에 적는다. 왼쪽 아래가 언제나 비어 있다(곡선은 왼쪽 위에서 내려온다).
      // 그림이 낮으면 글자가 가로축을 넘으므로 축 바로 위에서 멈춘다.
      // 글자가 문턱 점선에 걸리면 점선 아래로 내린다(점선이 글자를 가로지르면 숫자가 지워진 것처럼 보인다).
      const offLine = (at) => (at - plotSize.labelClear.line < threshold && threshold < at + 4 ? threshold + plotSize.labelClear.line + 3 : at);
      const labelSpot = (hour, value) => ({ x: x(hour) - 9, y: Math.min(offLine(y(value) + 17), plot.bottom - 5) });
      const ownSpot = single ? labelSpot(sim.sleepWindows[0].end, recordAt(sim, sim.sleepWindows[0].end).amyloid) : null;
      if (context.base && single) {
        const baseWake = recordAt(context.base.sim, context.base.outcome.wakeHour);
        sub.add("circle", { class: "c-dot c-dot--ref", cx: x(baseWake.hour), cy: y(baseWake.amyloid), r: 3.5 });
        // 기준의 값도 적는다. 두 글자가 겹칠 만큼 가까우면 적지 않는다(같은 숫자가 계기반에 있다).
        const spot = labelSpot(baseWake.hour, baseWake.amyloid);
        if (Math.abs(spot.y - ownSpot.y) >= plotSize.labelClear.y || Math.abs(spot.x - ownSpot.x) >= plotSize.labelClear.x) {
          sub.add("text", { class: "c-quiet c-halo", x: spot.x, y: spot.y, "text-anchor": "end" }, "정상 " + baseWake.amyloid.toFixed(2));
        }
      }
      sim.sleepWindows.forEach((night) => {
        const wake = recordAt(sim, night.end);
        sub.add("circle", { class: "c-dot", cx: x(night.end), cy: y(wake.amyloid), r: single ? 4.5 : 3, style: "--tone: " + colorAt(toneOf(wake.level)) });
        if (single) sub.add("text", { class: "c-strong c-halo", x: ownSpot.x, y: ownSpot.y, "text-anchor": "end" }, "아침 " + wake.amyloid.toFixed(2));
      });
    },

    // 응집·침착 누적(7일). 세로 범위는 고정이다. 범위가 자료를 따라 늘면 두 배 차이가 같은 높이로 보인다.
    plaque(sub, x, context) {
      const { plot } = sub;
      const y = chart.scale(plotRange.plaque[0], plotRange.plaque[1], plot.bottom, plot.top);
      const scaled = (run) => sampled(run, run.plaque, x, (value) => y(value * 100), plot.width);
      nightBands(sub, x);
      chart.axisY(sub, { scale: y, ticks: plotRange.plaqueTicks, baseline: false });
      panelTitle(sub, "응집·침착 누적 (줄어들지 않는다)");
      if (context.base) sub.add("path", { class: "c-base", d: chart.line(scaled(context.base.sim)) });
      if (context.ghost) sub.add("path", { class: "c-ghost", d: chart.line(scaled(context.ghost.sim)) });
      const points = scaled(sim);
      const group = sub.layer("am-plaque");
      group.setAttribute("style", "--tone: var(--d-alcohol)");
      group.append(create("path", { class: "c-area", d: chart.area(points, y(0)) }), create("path", { class: "c-line", d: chart.line(points) }));
      // 끝값을 선 끝에 적는다. 기준과 가까우면 벌린다.
      const labels = [{ y: y(outcome.endPlaque * 100), text: outcome.text.endPlaque, strong: true }];
      if (context.base) labels.push({ y: y(context.base.outcome.endPlaque * 100), text: context.base.outcome.text.endPlaque, strong: false });
      chart.dodge(labels, 15, [plot.top + 6, plot.bottom]).forEach((label) => {
        sub.add("text", { class: (label.strong ? "c-strong" : "c-quiet") + " c-num", x: plot.right + 7, y: label.y + 4 }, label.text);
      });
    },

    // 생성과 제거. 두 선의 간격이 그 시각에 쌓이거나 빠지는 빠르기다.
    rate(sub, x) {
      const { plot } = sub;
      const y = chart.scale(plotRange.rate[0], plotRange.rate[1], plot.bottom, plot.top);
      nightBands(sub, x);
      deepBands(sub, x, true);
      chart.axisY(sub, { scale: y, ticks: plotRange.rateTicks, baseline: false });
      const made = sampled(sim, sim.production, x, y, plot.width);
      const removed = sampled(sim, sim.removal, x, y, plot.width);
      // 두 선 사이를 칠한다: 제거가 앞서는 곳은 청록(빠지는 몫), 생성이 앞서는 곳은 주황(쌓이는 몫).
      // 화면의 y는 아래로 갈수록 크므로, 값이 큰 쪽이 min이다.
      const between = (upper, lower) => chart.line(upper) + upper.slice().reverse().map((p, at) => "L" + p[0].toFixed(1) + " " + lower[upper.length - 1 - at][1].toFixed(1)).join("") + "Z";
      const draining = removed.map((p, at) => [p[0], Math.min(p[1], made[at][1])]);
      const piling = made.map((p, at) => [p[0], Math.min(p[1], removed[at][1])]);
      sub.add("path", { class: "c-area am-gap", style: "--tone: var(--d-clear)", d: between(draining, made) });
      sub.add("path", { class: "c-area am-gap", style: "--tone: var(--d-heat)", d: between(piling, removed) });
      sub.add("path", { class: "c-line", style: "--tone: var(--d-heat)", d: chart.line(made) });
      sub.add("path", { class: "c-line", style: "--tone: var(--d-clear)", d: chart.line(removed) });
      const last = sim.count - 1;
      chart.dodge([{ y: y(sim.production[last]), text: "생성" }, { y: y(sim.removal[last]), text: "제거" }], 15, [plot.top + 6, plot.bottom]).forEach((label) => {
        sub.add("text", { class: "c-strong", x: plot.right + 7, y: label.y + 4 }, label.text);
      });
    },

    // 밤마다 잔 깊은 잠(7일). 평균을 내지 않고 밤마다의 값을 그대로 세운다(교란 단계에서는 밤마다 다르다).
    nightly(sub, x, context) {
      const { plot } = sub;
      const y = chart.scale(plotRange.deepMinutes[0], plotRange.deepMinutes[1], plot.bottom, plot.top);
      chart.axisY(sub, { scale: y, ticks: plotRange.deepTicks, format: (value) => value + "분", baseline: false });
      const nights = nightsOf(sim);
      nights.forEach((night, at) => {
        const minutes = night.deepSleep * 60;
        const left = x(night.start);
        const width = Math.max(2, x(night.end) - left);
        sub.add("rect", { class: "am-bar", x: left, y: y(minutes), width, height: Math.max(1, plot.bottom - y(minutes)) });
        // 첫 밤과 마지막 밤에만 값을 적는다. 일곱 개를 다 적으면 막대보다 글자가 많아진다(나머지는 표에 있다).
        if (at === 0 || at === nights.length - 1) {
          sub.add("text", { class: "c-strong c-halo", x: left + width / 2, y: y(minutes) - 6, "text-anchor": "middle" }, formatDuration(night.deepSleep));
        }
      });
      if (context.base) {
        const level = y(context.base.nights[0].deepSleep * 60);
        sub.add("line", { class: "c-base", x1: plot.left, x2: plot.right, y1: level, y2: level });
      }
    },
  };

  // 가로축. 하룻밤은 4시간마다 시계 시각을, 7일은 날마다 "n일차"를 적는다.
  function timeAxis(sub, x, kind) {
    const { plot } = sub;
    if (state.days === 1) {
      const every = plot.width < 330 ? 8 : 4;
      const ticks = [];
      for (let hour = 0; hour <= sim.totalHours + 1e-9; hour += every) ticks.push({ value: hour, label: clockText(hour) });
      chart.axisX(sub, { scale: x, ticks });
      // 07:00이 두 번 나온다. 자정에 금을 긋고 그 뒤가 다음 날임을 적는다.
      const midnight = x(24 - dayStartClock);
      sub.add("line", { class: "c-grid", x1: midnight, x2: midnight, y1: plot.top, y2: plot.bottom });
      // 글자는 빈 쪽에 둔다. 농도 그림의 아래쪽은 아침의 점과 그 값이 앉는 자리이고, 생성·제거 그림의 위쪽은 깊은 잠의 띠가 선 자리다.
      sub.add("text", { class: "c-quiet", x: midnight + 5, y: kind === "rate" ? plot.bottom - 6 : plot.top + 12 }, "다음 날");
      return;
    }
    const g = sub.layer("c-axis-x");
    g.append(create("line", { class: "c-axis", x1: plot.left, x2: plot.right, y1: plot.bottom, y2: plot.bottom }));
    const roomy = x(24) - x(0) >= 40;
    for (let day = 0; day * 24 <= sim.totalHours + 1e-9; day += 1) {
      const at = x(day * 24);
      g.append(create("line", { class: "c-axis", x1: at, x2: at, y1: plot.bottom, y2: plot.bottom + 5 }));
      // 여덟째 눈금은 "8일차"가 아니라 일곱 밤을 지난 아침이다. 이름을 붙이지 않고 눈금만 둔다.
      if (day < state.days) g.append(create("text", { class: "c-num", x: x(day * 24 + 12), y: plot.bottom + 17, "text-anchor": "middle" }, roomy ? day + 1 + "일차" : String(day + 1)));
    }
  }

  // 그래프 하나(컨테이너 하나). 무엇을 쌓을지는 layout()이 그때의 기간과 폭을 보고 정한다.
  function makeTimeline(container, layout) {
    let x = null;
    let nowMark = null;
    const cross = chart.hover(container, {
      mode: "scrub", from: 0, to: player.to, step: 1, bigStep: scrubBigSteps,
      toValue: (px) => (x ? x.invert(px) / tempo().unit : player.time),
      format: (steps) => speech(steps * tempo().unit),
      onChange: (steps) => userSeek(steps * tempo().unit),
    });
    function draw() {
      if (!container.clientWidth) { x = null; nowMark = null; return; }
      const plan = layout(container);
      const height = plotSize.top + plan.parts.reduce((sum, part) => sum + part.height, 0) + plotSize.gap * (plan.parts.length - 1) + plotSize.axis;
      const fr = chart.frame(container, { height, margin: { top: plotSize.top, bottom: plotSize.axis, left: plotSize.margin.left, right: plan.labeled ? plotSize.margin.rightLabeled : plotSize.margin.right } });
      x = chart.scale(0, sim.totalHours, fr.plot.left, fr.plot.right);
      const previous = keeper.previous;
      const context = {
        base: isBaseline() ? null : baseOf(state.days),
        ghost: previous && previous.state.days === state.days && !sameState(previous.state, state) ? previous : null,
      };
      let top = plotSize.top;
      let sub = null;
      let kind = "";
      plan.parts.forEach((part) => {
        sub = subFrame(fr, top, top + part.height);
        kind = part.kind;
        panels[kind](sub, x, context);
        top += part.height + plotSize.gap;
      });
      timeAxis(sub, x, kind);
      nowMark = chart.nowLine(subFrame(fr, plotSize.top, fr.height - plotSize.axis), { grip: true, at: x(view.hour) });
      // 기간이나 수면시간이 바뀌면 전체 길이(칸 수)가 달라진다. 값 읽기의 범위를 새 길이에 맞춘다
      cross.range({ to: player.to });
      cross.set(player.time);
    }
    return {
      draw,
      setNow() {
        if (!nowMark || !x) return;
        nowMark.move(x(view.hour));
        cross.set(player.time);
      },
    };
  }

  const axisIn = byId("am-axis-in");
  const axisBelow = byId("am-axis-below");
  const chartLow = byId("am-chart");
  const stageHeight = plotSize.stageRow * stageRows.length;
  const timelines = [
    // 넓은 화면: 장면 안, 뇌 옆. 높이는 장면이 남긴 만큼이다.
    makeTimeline(axisIn, (node) => {
      const room = Math.max(120, Math.floor(node.clientHeight) - plotSize.top - plotSize.gap - plotSize.axis);
      if (state.days === 1) return { parts: [{ kind: "stages", height: stageHeight }, { kind: "amyloid", height: Math.max(48, room - stageHeight) }], labeled: false };
      const upper = Math.round(room * plotSize.weekAmyloidShare);
      return { parts: [{ kind: "amyloid", height: upper }, { kind: "plaque", height: room - upper }], labeled: true };
    }),
    // 좁은 화면: 장면 바로 아래, 재생 막대 위
    makeTimeline(axisBelow, () => (state.days === 1
      ? { parts: [{ kind: "stages", height: stageHeight }, { kind: "amyloid", height: plotSize.below.amyloid }], labeled: false }
      : { parts: [{ kind: "amyloid", height: plotSize.below.amyloidWeek }, { kind: "plaque", height: plotSize.below.plaque }], labeled: true })),
    // 아래 그림: 폭이 넉넉하면 조금 더 높게 그린다(넓적하게 눌린 그림은 두 선의 간격이 읽히지 않는다).
    makeTimeline(chartLow, (node) => {
      const gain = node.clientWidth >= plotSize.low.wideFrom ? plotSize.low.wideGain : 0;
      // 쪽 넘김 화면에서는 이 그림이 한 쪽을 채운다(fillMax까지). 틀의 위 여백과 축은 그림 높이에 들지 않으므로 빼고 셈한다
      const edge = plotSize.top + plotSize.axis;
      const fill = (base) => WWS.pageFill(node, base + edge, plotSize.low.fillMax + edge) - edge;
      return state.days === 1
        ? { parts: [{ kind: "rate", height: fill(plotSize.low.rate + gain) }], labeled: true }
        : { parts: [{ kind: "nightly", height: fill(plotSize.low.nightly + gain) }], labeled: false };
    }),
  ];
  const drawTimelines = () => timelines.forEach((timeline) => timeline.draw());

  // ── 그리기: 재생 헤드가 움직일 때마다 ─────────────────────────
  const brain = makeBrain(byId("am-brain"));
  const brainNode = byId("am-brain");
  const dirEl = byId("am-dir");
  const flowEl = byId("am-flow");
  const markNow = byId("am-mark-now");
  const markWake = byId("am-mark-wake");
  const markBase = byId("am-mark-base");
  const barOf = (name) => root.querySelector('[data-bar="' + name + '"]');
  const rateBars = { production: barOf("production"), removal: barOf("removal") };
  let lastBrainLabel = "";

  function renderNow() {
    const now = readoutAt(sim, view.hour);
    const tone = toneOf(now.level);
    setOut("now-day", dayWord(view.hour));
    setOut("now-clock", clockText(view.hour));
    setOut("now-stage", now.text.stage);
    setOut("now-direction", now.text.direction);
    dirEl.dataset.dir = now.clearing ? "down" : "up";
    setOut("now-amyloid", now.text.amyloid);
    setOut("now-plaque", now.text.plaque);
    setOut("now-deep", now.text.deepSleep);
    setOut("now-production", now.production.toFixed(2));
    setOut("now-removal", now.removal.toFixed(2));
    rateBars.production.style.setProperty("--v", percent(now.production / meterFull.rate));
    rateBars.removal.style.setProperty("--v", percent(now.removal / meterFull.rate));

    const flow = wordFor(flowWords, now.flow);
    setOut("flow-word", flow[1]);
    flowEl.dataset.flow = flow[2];
    markNow.style.setProperty("--at", tone.toFixed(4));
    // '지금'이 '아침' 눈금과 겹치면 아침의 글자를 거둔다(첫 화면이 바로 그 자리다).
    markWake.dataset.near = String(Math.abs(tone - Number(markWake.dataset.at)) < 0.09);
    brain.update(tone, now.flow);
    timelines.forEach((timeline) => timeline.setNow());

    // 그림의 설명도 따라 바뀐다. 재생 중에는 시각을 빼고 단계 · 방향 · 수준이 바뀔 때만 고쳐 적는다.
    const facts = now.text.stage + ", " + now.text.direction + ", 색 수준 " + wordFor(toneWords, tone)[1] + ", 뇌척수액 흐름 " + flow[1];
    const label = "뇌 단면의 아밀로이드 축적 상태. " + (tape.playing ? "" : whenText(view.hour) + ", ") + facts;
    if (label !== lastBrainLabel) { lastBrainLabel = label; brainNode.setAttribute("aria-label", label); }
  }

  // ── 그리기: 설정이 바뀔 때 ───────────────────────────────────
  const statusEl = byId("am-status");
  const statusMain = statusEl.querySelector('[data-status="main"]');
  const statusHint = statusEl.querySelector('[data-status="hint"]');
  const meterMain = byId("am-meter-main");
  const swatch = byId("am-swatch");
  let lastStatus = "";

  // 결과 세 칸. 하룻밤이면 아침에 남은 용해성 Aβ가, 7일이면 응집·침착이 주인공이다.
  function resultOf(run, result) {
    const base = baseOf(run.settings.days);
    if (run.settings.days === 1) {
      return {
        main: { label: "아침에 남은 용해성 Aβ", text: result.text.wakeAmyloid, value: result.wakeAmyloid, digits: 2, full: meterFull.amyloid, tone: colorAt(toneOf(result.wakeLevel)),
          baseText: base.outcome.text.wakeAmyloid, baseValue: base.outcome.wakeAmyloid, baseLabel: "정상으로 8시간 잔 아침" },
        side: { label: "밤새 잔 깊은 잠(N3)", text: result.text.wakeDeepSleep, minutes: Math.round(result.wakeDeepSleep * 60) },
        third: { label: "아침까지 응집·침착", text: result.text.wakePlaque, value: result.wakePlaque * 100, digits: 1 },
        level: result.wakeLevel, baseLevel: base.outcome.wakeLevel,
      };
    }
    return {
      main: { label: "7일 뒤 응집·침착", text: result.text.endPlaque, value: result.endPlaque * 100, digits: 1, full: meterFull.plaque, tone: "var(--d-alcohol)",
        baseText: base.outcome.text.endPlaque, baseValue: base.outcome.endPlaque * 100, baseLabel: "정상으로 8시간씩 잔 7일" },
      side: { label: "일곱 밤의 깊은 잠(N3)", text: result.text.endDeepSleep, minutes: Math.round(result.endDeepSleep * 60) },
      third: { label: "첫 아침에 남은 용해성 Aβ", text: result.text.wakeAmyloid, value: result.wakeAmyloid, digits: 2 },
      level: result.endLevel, baseLevel: base.outcome.endLevel,
    };
  }

  function renderOutcome() {
    const result = resultOf(sim, outcome);
    const diff = shownDifference(result.main.text, result.main.baseText, result.main.digits);
    setOut("main-label", result.main.label);
    setOut("main", result.main.text);
    setOut("main-base", result.main.baseLabel + " " + result.main.baseText);
    setOut("main-diff", diff.value === 0 ? "같음" : diff.text);
    setOut("main-diff-short", diff.value === 0 ? "기준과 같음" : "기준 " + diff.text);
    setOut("side-label", result.side.label);
    setOut("side", result.side.text);
    setOut("third-label", result.third.label);
    setOut("third", result.third.text);
    setOut("readouts-note", state.days === 1
      ? "아침은 잠에서 깬 때입니다(이 밤은 " + outcome.text.wakeClock + "). 취침은 23:00으로 고정했습니다."
      : "응집·침착은 용해성 Aβ가 문턱(1.35) 위에 머문 만큼 쌓이고, 줄어들지 않습니다.");
    setOut("night-word", state.days === 1 ? "오늘 밤" : "매일 밤");
    setOut("night-span", "23:00 취침 · " + outcome.text.wakeClock + " 기상");
    meterMain.style.setProperty("--value", percent(result.main.value / result.main.full));
    meterMain.style.setProperty("--base", percent(result.main.baseValue / result.main.full));
    meterMain.style.setProperty("--tone", result.main.tone);
    swatch.style.setProperty("--swatch", colorAt(toneOf(result.level)));
    // 색 눈금의 두 눈금: 이 밤의 아침(7일이면 7일 뒤)과, 정상으로 8시간 잔 기준.
    const wakeTone = toneOf(result.level);
    markWake.dataset.at = wakeTone.toFixed(4);
    markWake.style.setProperty("--at", wakeTone.toFixed(4));
    markWake.firstElementChild.textContent = state.days === 1 ? "아침" : "7일 뒤";
    markBase.style.setProperty("--at", toneOf(result.baseLevel).toFixed(4));
  }

  const mixRows = ["n3", "n2", "rem", "n1", "wake"];
  function renderMix() {
    mixRows.forEach((key) => {
      setOut("mix-" + key, formatDuration(mix[key]));
      barOf("mix-" + key).style.setProperty("--v", percent(mix[key] / state.sleepHours));
    });
    const asleep = state.sleepHours - mix.wake;
    // 7일이면 교란이 있는 밤은 밤마다 조금씩 다르다. 그래서 '첫 밤'이라고 밝혀 적는다.
    setOut("mix-word", state.days === 1 ? "이 밤의 구성" : "첫 밤의 구성");
    setOut("mix-note", "잠자리 " + formatDuration(state.sleepHours) + (mix.wake > 1 / 120 ? " · 실제로 잔 " + formatDuration(asleep) : ""));
  }

  // 해설 문장: 재생 헤드가 아니라 '이 밤이 어떤 밤인가'를 말한다. 둘째 줄은 재생이 실제로 겪은 일만 알린다.
  function statusText() {
    const length = formatDuration(state.sleepHours);
    const base = baseOf(state.days).outcome;
    if (state.days === 1) {
      const value = outcome.text.wakeAmyloid;
      const diff = shownDifference(value, base.text.wakeAmyloid, 2);
      const gap = Math.abs(diff.value).toFixed(2);
      const versus = diff.value === 0 ? "정상으로 8시간 잔 아침과 같습니다." : "정상으로 8시간 잔 아침보다 " + gap + (diff.value > 0 ? " 높습니다." : " 낮습니다.");
      if (isBaseline()) return "정상으로 8시간을 잔 밤입니다. 낮 동안 " + recordAt(sim, bedtimeHour).amyloid.toFixed(2) + "까지 오른 용해성 Aβ가 아침에는 " + WWS.josa(value, "으로/로") + " 내려옵니다.";
      if (state.disruption === 0) return length + " 자고 " + outcome.text.wakeClock + "에 깬 밤입니다. 아침에 남은 용해성 Aβ는 " + value + ", " + versus;
      return "잠자리에 있은 시간은 " + length + "인데 깊은 잠(N3)은 " + outcome.text.wakeDeepSleep + "뿐입니다. 아침에 남은 용해성 Aβ는 " + value + ", " + versus;
    }
    const value = outcome.text.endPlaque;
    if (isBaseline()) return "정상으로 8시간씩 일곱 밤을 잤습니다. 응집·침착은 " + value + "까지 쌓였고, 한번 쌓인 것은 줄어들지 않습니다.";
    const diff = shownDifference(value, base.text.endPlaque, 1);
    const versus = diff.value === 0 ? "정상으로 8시간씩 잔 7일과 같습니다." : "정상으로 8시간씩 잔 7일보다 " + Math.abs(diff.value).toFixed(1) + (diff.value > 0 ? " 많습니다." : " 적습니다.");
    return length + "씩" + (state.disruption ? " 교란 " + disruptions[state.disruption].label + "로" : "") + " 일곱 밤을 잤습니다. 응집·침착이 " + value + "까지 쌓여, " + versus;
  }
  const playHints = {
    idle: "재생을 누르면 뇌 단면의 색이 실시간으로 달아올랐다 식습니다.",
    playing: "그래프 위를 끌면 원하는 시각으로 바로 이동합니다.",
    paused: "일시정지 상태입니다.",
    ended: "끝까지 재생했습니다. 처음부터를 눌러 다시 볼 수 있습니다.",
  };
  function renderStatus() {
    // "응집·침착"은 한 낱말이다. 가운뎃점에서 줄이 갈리지 않게 붙임표(U+2060)를 끼운다.
    const main = statusText().replace(/응집·침착/g, "응집\u2060·\u2060침착");
    const hint = playHints[playNote];
    if (statusMain.textContent !== main) statusMain.textContent = main;
    if (statusHint.textContent !== hint) statusHint.textContent = hint;
    // 문장이 바뀐 때에만 깜박인다. 같은 문장을 다시 쓰는 것은 알릴 일이 아니다.
    if (main !== lastStatus) { if (lastStatus) flash(statusEl, "is-fresh"); lastStatus = main; }
  }

  // 직전 값: 무엇이 얼마나 달라졌는지 6초 동안 남긴다. 기간을 바꾼 때는 견줄 수 없으므로 남기지 않는다.
  function renderPrevious() {
    const previous = keeper.previous;
    const comparable = previous && previous.state.days === state.days;
    const now = resultOf(sim, outcome);
    const was = comparable ? resultOf(previous.sim, previous.outcome) : null;
    showDelta(deltaNodes("main"), was && { from: was.main.value, to: now.main.value, digits: now.main.digits, fromText: was.main.text, toText: now.main.text });
    showDelta(deltaNodes("side"), was && { from: was.side.minutes, to: now.side.minutes, unit: "분", fromText: was.side.text, toText: now.side.text });
    showDelta(deltaNodes("third"), was && { from: was.third.value, to: now.third.value, digits: now.third.digits, fromText: was.third.text, toText: now.third.text });
    const mark = meterMain.querySelector(".meter__prev");
    const moved = Boolean(was) && was.main.text !== now.main.text;
    if (moved) mark.style.setProperty("--prev", percent(was.main.value / now.main.full));
    mark.classList.toggle("is-shown", moved);
    mixRows.forEach((key) => {
      const prevMark = root.querySelector('[data-prev="mix-' + key + '"]');
      const changed = Boolean(was) && formatDuration(previous.mix[key]) !== formatDuration(mix[key]);
      // 직전 막대는 지금의 눈금(지금 밤의 길이)에 놓는다. 눈금이 다르면 자리가 뜻을 잃는다.
      if (changed) prevMark.style.setProperty("--prev", percent(previous.mix[key] / state.sleepHours));
      prevMark.classList.toggle("is-shown", changed);
    });
    byId("am-legend-ghost").hidden = !(was && !sameState(previous.state, state));
    byId("am-legend-base").hidden = isBaseline();
  }

  // ── 지도: 낼 수 있는 모든 밤의 아침 ───────────────────────────
  const mapEl = byId("am-map");
  function mapOf(days) {
    if (!mapData[days]) {
      mapData[days] = sleepHourSteps.map((sleepHours) => disruptions.map((level, disruption) => {
        const result = outcomeOf(simulate({ sleepHours, disruption, days }, { summaryOnly: true }));
        return days === 1 ? { text: result.text.wakeAmyloid, level: result.wakeLevel } : { text: result.text.endPlaque, level: result.endLevel };
      }));
    }
    return mapData[days];
  }
  function renderMap() {
    if (!mapEl.clientWidth) return;
    const data = mapOf(state.days);
    const rows = disruptions.length;
    const fr = chart.frame(mapEl, { height: mapSize.top + rows * mapSize.row + mapSize.bottom, margin: { top: mapSize.top, bottom: mapSize.bottom, left: mapSize.left, right: mapSize.right } });
    const { plot } = fr;
    const column = plot.width / data.length;
    data.forEach((cells, at) => cells.forEach((cell, row) => {
      fr.add("rect", { class: "am-cell", x: plot.left + at * column, y: plot.top + row * mapSize.row, width: column, height: mapSize.row, fill: colorAt(toneOf(cell.level)) });
    }));
    disruptions.forEach((level, row) => fr.add("text", { class: "c-quiet", x: plot.left - 8, y: plot.top + (row + 0.5) * mapSize.row + 4, "text-anchor": "end" }, level.label));
    for (let hours = 2; hours <= 10; hours += 2) {
      const at = plot.left + (sleepHourSteps.indexOf(hours) + 0.5) * column;
      fr.add("line", { class: "c-axis", x1: at, x2: at, y1: plot.bottom, y2: plot.bottom + 4 });
      fr.add("text", { class: "c-num", x: at, y: plot.bottom + 17, "text-anchor": "middle" }, hours + "시간");
    }
    // 기준(정상으로 8시간)과 지금 설정의 자리
    const ring = (settings, className) => {
      const at = sleepHourSteps.indexOf(settings.sleepHours);
      if (at < 0) return;
      fr.add("rect", { class: className, x: plot.left + at * column - 1, y: plot.top + settings.disruption * mapSize.row - 1, width: column + 2, height: mapSize.row + 2 });
    };
    if (!isBaseline()) ring(baselineSettings, "am-ring am-ring--base");
    ring(state, "am-ring");
    setOut("map-note", (state.days === 1 ? "칸의 색 = 그 밤을 지난 아침의 뇌" : "칸의 색 = 그 밤을 7일 되풀이한 뒤의 뇌") + ". 칸을 누르면 그 밤으로 바뀝니다.");
    const here = data[sleepHourSteps.indexOf(state.sleepHours)][state.disruption];
    mapEl.setAttribute("aria-label", "총 수면시간 2~10시간(가로)과 수면 교란 네 단계(세로)에 따른 " + (state.days === 1 ? "아침의 색" : "7일 뒤의 색") + " 지도. 지금 설정 "
      + settingText(state) + ": " + (state.days === 1 ? "아침에 남은 용해성 Aβ " : "7일 뒤 응집·침착 ") + here.text + ". 값은 아래 표에 있습니다.");
    chart.table(byId("am-map-table"), {
      caption: state.days === 1 ? "총 수면시간 × 수면 교란 — 아침에 남은 용해성 Aβ" : "총 수면시간 × 수면 교란 — 7일 뒤 응집·침착",
      columns: ["총 수면시간"].concat(disruptions.map((level) => level.label)),
      rows: data.map((cells, at) => [formatDuration(sleepHourSteps[at])].concat(cells.map((cell) => cell.text))),
      across: true,
    });
  }

  // 지도의 칸을 누르거나 끌면 그 밤으로 바뀐다. 슬라이더와 단계 선택의 지름길이다(키보드로는 그 둘을 쓴다).
  function pickNight(event) {
    const box = mapEl.getBoundingClientRect();
    const column = (box.width - mapSize.left - mapSize.right) / sleepHourSteps.length;
    const at = clamp(Math.floor((event.clientX - box.left - mapSize.left) / column), 0, sleepHourSteps.length - 1);
    const row = clamp(Math.floor((event.clientY - box.top - mapSize.top) / mapSize.row), 0, disruptions.length - 1);
    commit({ sleepHours: sleepHourSteps[at], disruption: row }, { continuous: true });
  }
  let picking = false;
  mapEl.addEventListener("pointerdown", (event) => {
    // 손가락은 누른 순간이 아니라 뗀 순간(click)에 고른다. 누른 순간에 고르면 지도를 스치며 화면을 넘기다가 밤이 바뀐다.
    if (event.button || event.pointerType === "touch") return;
    picking = true;
    if (mapEl.setPointerCapture) mapEl.setPointerCapture(event.pointerId);
    pickNight(event);
  });
  mapEl.addEventListener("pointermove", (event) => { if (picking) pickNight(event); });
  ["pointerup", "pointercancel"].forEach((type) => mapEl.addEventListener(type, () => {
    if (!picking) return;
    picking = false;
    keeper.settle();
  }));
  mapEl.addEventListener("click", (event) => { pickNight(event); keeper.settle(); });

  // "표로 보기": 하룻밤이면 한 시간마다의 판독값, 7일이면 밤마다의 요약.
  function renderTable() {
    if (state.days === 1) {
      const rows = [];
      for (let hour = 0; hour <= sim.totalHours + 1e-9; hour += 1) {
        const now = readoutAt(sim, hour);
        rows.push([whenText(hour), now.text.stage, now.production.toFixed(2), now.removal.toFixed(2), now.text.amyloid, now.text.plaque, now.text.deepSleep]);
      }
      chart.table(byId("am-table"), {
        caption: "한 시간마다의 값 — " + settingText(state),
        columns: ["시각", { name: "수면 단계", text: true }, "생성", "제거", "용해성 Aβ", "응집·침착", { name: "여기까지 잔 깊은 잠(N3)", text: true }],
        rows, across: true,
      });
      return;
    }
    chart.table(byId("am-table"), {
      caption: "밤마다의 값 — " + settingText(state) + " · 7일",
      columns: ["밤", "기상", "아침에 남은 용해성 Aβ", { name: "그날 밤 깊은 잠(N3)", text: true }, { name: "밤사이 깬 시간", text: true }, "아침까지 응집·침착"],
      rows: nightsOf(sim).map((night) => [night.night + "일차 밤", clockText(night.end), night.wakeAmyloid.toFixed(2), formatDuration(night.deepSleep), formatDuration(night.awakeHours), (night.wakePlaque * 100).toFixed(1)]),
    });
  }

  function renderCaptions() {
    const single = state.days === 1;
    setOut("chart-name", single ? "생성과 제거" : "밤마다 잔 깊은 잠(N3)");
    setOut("chart-note", single ? "상대 속도 · 각성의 생성을 1로" : "막대 하나가 하룻밤");
    setOut("chart-say", single
      ? "깊은 잠(N3)에서 생성이 줄고 제거가 늘어 두 값의 차이가 가장 커집니다."
      : "오래 자도 N3가 없으면 Aβ가 잘 빠지지 않는 것을 밤마다의 깊은 잠과 위의 응집·침착 누적에서 함께 확인할 수 있습니다.");
    chartLow.setAttribute("aria-label", (single ? "생성과 제거 그래프" : "밤마다 잔 깊은 잠 그래프") + ". 끌거나 방향키로 시각을 옮깁니다");
  }

  // ── 지름길과 해보기 ─────────────────────────────────────────
  const presets = {
    restless: { sleepHours: 8, disruption: 3, days: 1 },
    shortDeep: { sleepHours: 4, disruption: 0, days: 1 },
    nap: { sleepHours: 2, disruption: 0, days: 1 },
    reset: defaults,
  };
  const tries = {
    gap: { state: defaults, hour: bedtimeHour + 0.75 },                       // 첫 깊은 잠의 한가운데(23:45)
    night: { state: defaults, hour: bedtimeHour, play: true },
    depth: { state: { sleepHours: 8, disruption: 3, days: 1 }, hour: "wake" },
    week: { state: { sleepHours: 8, disruption: 3, days: 7 }, hour: "end" },
  };
  const presetButtons = root.querySelectorAll("[data-preset]");
  const tryButtons = root.querySelectorAll("[data-try]");
  function renderPressed() {
    pressed(Array.from(presetButtons).filter((button) => button.dataset.preset !== "reset"), (button) => sameState(state, presets[button.dataset.preset]));
    pressed(Array.from(tryButtons).filter((button) => !tries[button.dataset.try].play), (button) => {
      const target = tries[button.dataset.try];
      // 기본 설정을 쓰는 해보기는 시각까지 맞아야 '지금 이 상태'다. 그러지 않으면 첫 화면에서부터 눌린 것처럼 보인다.
      return sameState(state, target.state) && (typeof target.hour !== "number" || Math.abs(view.hour - target.hour) < 1e-6);
    });
  }

  // ── 바꾸기 ───────────────────────────────────────────────
  const keeper = WWS.ghost(ghostHoldMs, () => { renderPrevious(); drawTimelines(); });
  const transportEl = byId("am-transport");
  let transport = null;   // 재생 막대의 묶음. 아래에서 묶은 뒤부터 범위를 고칠 수 있다

  function rebuild() {
    sim = simulate(state);
    outcome = outcomeOf(sim);
    mix = mixOf(sim);
    warp = buildWarp();
    tapeOptions.duration = tempo().seconds;
    // 손잡이의 범위를 먼저 넓혀 둔다. 뒤에 하면 새 시각이 옛 범위에 잘린다.
    if (transport) transport.range();
    // 보던 시각은 지킨다. 전체 길이가 줄어 범위를 벗어난 때에만 끝으로 당긴다.
    seek(Math.min(view.hour, sim.totalHours));
  }
  function renderState() {
    root.dataset.span = spanKey();
    sleepSlider.set(state.sleepHours);
    disruptionSeg.set(state.disruption);
    spanSeg.set(state.days);
    renderOutcome();
    renderMix();
    renderStatus();
    renderPrevious();
    renderCaptions();
    drawTimelines();
    renderMap();
    renderTable();
    renderNow();
    renderPressed();
  }
  // 상태를 바꾸는 길은 이것 하나다. 바꾸기 '전에' 지금 결과를 직전 값으로 맡긴다.
  function commit(patch, options) {
    const next = Object.assign({}, state, patch);
    if (sameState(state, next)) return false;
    keeper.keep({ state: Object.assign({}, state), sim, outcome, mix }, Boolean(options && options.continuous));
    Object.assign(state, next);
    rebuild();
    renderState();
    return true;
  }
  // 지름길과 해보기는 설정과 함께 볼 시각도 정한다.
  function show(target, hour, autoplay) {
    tape.pause();
    commit(target);
    const at = hour === "wake" ? bedtimeHour + state.sleepHours : hour === "end" ? sim.totalHours : hour;
    seek(at);
    parked = hour === "wake";
    playNote = "idle";
    if (autoplay) { playNote = "playing"; tape.play(); }
    renderStatus();
    renderPressed();
  }

  const sleepSlider = bindSlider(byId("am-sleep"), {
    format: formatDuration,
    onInput: (value) => commit({ sleepHours: value }, { continuous: true }),
    onChange: () => keeper.settle(),
  });
  const disruptionSeg = bindSegmented(byId("am-disruption"), (value) => commit({ disruption: Number(value) }));
  const spanSeg = bindSegmented(byId("am-span"), (value) => commit({ days: Number(value) }));
  presetButtons.forEach((button) => button.addEventListener("click", () => show(presets[button.dataset.preset], "wake")));

  const firstShown = (nodes) => nodes.find((node) => node && node.getClientRects().length);
  const stripCell = (name) => { const node = root.querySelector('.strip [data-out="' + name + '"]'); return node ? node.closest("div") : null; };
  const tryPoints = {
    gap: () => [byId("am-chart"), root.querySelector(".am-rates")],
    night: () => [firstShown([axisIn, axisBelow]), byId("am-brain-box")],
    depth: () => [firstShown([byId("am-read-main"), stripCell("main")]), byId("am-brain-box"), byId("am-mix")],
    week: () => [firstShown([byId("am-read-main"), stripCell("main")]), firstShown([axisIn, axisBelow])],
  };
  tryButtons.forEach((button) => {
    const name = button.dataset.try;
    bindTry(button, { apply: () => show(tries[name].state, tries[name].hour, tries[name].play), points: tryPoints[name] });
  });

  // ── 시작 ────────────────────────────────────────────────
  // 색 눈금: 뇌 단면과 같은 표를 위(높음)에서 아래(낮음)로 칠한다.
  (() => {
    const bar = byId("am-scale-bar");
    const pen = bar.getContext("2d");
    const strip = pen.createImageData(1, 256);
    for (let row = 0; row < 256; row += 1) {
      const from = (255 - row) * 3;
      strip.data.set([lut[from], lut[from + 1], lut[from + 2], 255], row * 4);
    }
    pen.putImageData(strip, 0, 0);
  })();

  transport = WWS.bindTransport(transportEl, player, { step: 1, bigStep: scrubBigSteps, format: (steps) => whenText(steps * tempo().unit) });
  // 재생이 실제로 겪은 일만 둘째 줄에 적는다: 멈췄을 때 "일시정지", 재생으로 끝에 닿았을 때 "끝까지".
  let wasPlaying = false;
  tape.on(() => {
    if (tape.playing !== wasPlaying) {
      if (tape.playing) playNote = "playing";
      else if (playNote !== "ended") playNote = "paused";
      wasPlaying = tape.playing;
      renderStatus();
      renderNow();
    } else if (playNote === "ended" && !tape.ended) {
      // 끝에서 다른 시각으로 옮겼다. "끝까지 재생했습니다"는 이제 사실이 아니다.
      playNote = "idle";
      renderStatus();
    }
    renderPressed();
  });

  // 첫 화면은 그 밤을 지난 아침이다. "오늘 밤 이렇게 자면 내일 아침 뇌는 어떤가"에 먼저 답한다.
  seek(outcome.wakeHour);
  parked = true;
  renderState();
  [axisBelow, chartLow].forEach((node, at) => observeWidth(node, () => timelines[at + 1].draw()));
  WWS.onPageFill(chartLow, () => timelines[2].draw());
  observeWidth(mapEl, renderMap);
  // 장면 안의 시간축은 폭뿐 아니라 높이도 장면을 따라 바뀐다.
  if ("ResizeObserver" in window) new ResizeObserver(() => timelines[0].draw()).observe(axisIn);

  // 검증 스크립트가 격자에 없는 시각(15.9시 = 22:53)에도 재생 헤드를 놓을 수 있게 한다.
  model.screen = {
    seek: userSeek,
    show,
    get hour() { return view.hour; },
    get state() { return Object.assign({}, state); },
    get playing() { return tape.playing; },
  };
})();
