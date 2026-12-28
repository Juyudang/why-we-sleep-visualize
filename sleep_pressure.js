// 01 아데노신과 수면압력
// Borbély의 2-프로세스 모형: 깨어 있는 동안 차오르는 아데노신(과정 S)과, 시계에 따라 혼자 도는 각성 신호(과정 C).
// 조작 상태 → 며칠치 결과를 내는 순수 함수(simulate · summarize · readAt)와, 그 결과를 그림에 옮기는 그리기로 나뉜다.
// 난수가 없다. 같은 입력이면 언제나 같은 결과다. 이 장면은 "그래프가 곧 장면"이라 무대의 장면 칸에 곡선을 그린다.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 공용 파일이 옛 캐시로 떴으면 여기서 멈춘다(모든 페이지 스크립트의 첫머리가 같다).
  if (!WWS || !(WWS.version >= 4)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const {
    clamp, create, el, formatDuration, formatHour, prefersReducedMotion,
    bindSlider, bindSegmented, bindSwitch, bindTry, pressed, sameState, showDelta, observeWidth, flash, chart,
  } = WWS;
  const $ = (id) => document.getElementById(id);
  const blank = "—";

  // ══ 모델 상수 ═══════════════════════════════════════════════
  // 작성자가 "기본값이 23시쯤 잠들어 7시쯤 깨도록" 맞춘 값이다. 한 글자도 다시 맞추지 않는다.
  const model = {
    step: 0.1,          // 한 칸 = 6분
    dayStart: 7,        // 시간축 0 = 1일차 아침 7시
    tail: 14,           // 기록이 끝난 뒤에도 이만큼 더 돌린다. 마지막 밤이 언제 끝나는지 알아야 길이를 적을 수 있다
    minBout: 0.6,       // 이보다 짧은 잠은 깨우지 않는다. 문턱 근처에서 잠·깸이 떨리는 것을 막는 장치
    ceiling: 1,         // 깨어 있을 때 아데노신이 다가가는 천장 = 100%
    spanFloor: 0.02,    // 졸림 지수의 분모(두 문턱의 간격)가 이 아래로 내려가지 않게 한다. 문턱이 뒤집혀도 나눗셈이 터지지 않는다
    forcedEps: 1e-6,    // 강제수면의 시작·끝 판정에만 쓰는 허용오차(아래 simulate의 주석)
    mean: 0.473, amplitude: 0.199, troughPhase: 1.0452, norm: 1.00374,
    harmonics: [0.97, 0.22, 0.07, 0.03, 0.001],   // 저녁까지 완만히 오르다 새벽에 급락하는 비대칭 파형
  };
  // 슬라이더에 적히는 단위 그대로다(%와 %p는 계산할 때 100으로 나눈다).
  const defaults = { riseTau: 18.2, fallTau: 4.2, initial: 9, period: 24.2, trough: 5, onset: 0, wakeDepth: 20, sleepLimit: 9, autoSleep: true, days: 3 };
  const dayRange = { min: 2, max: 10 };

  // ══ 화면 상수 ═══════════════════════════════════════════════
  const view = {
    windowHours: 24,    // 한 화면에 보이는 시간(처음 값)
    windowMin: 12,      // 이보다 더 당기면 곡선이 거의 직선이라 두 힘이 만나는 모양이 사라진다
    // 확대 · 축소 단추가 밟는 계단. 전체 기간보다 긴 칸은 빼고, 끝에 전체 기간을 붙여 쓴다(zoomStops)
    windowStops: [12, 24, 48, 72, 96, 120, 168],
    // 휠 한 칸(마우스는 100, 트랙패드 핀치는 1~20)이 창 길이를 몇 배로 바꾸는가. 마우스 한 칸이 3배씩 뛰지 않게 한 번에 쓸 양을 묶는다
    wheelZoomRate: 0.01, wheelZoomCap: 30,
    wheelLinePx: 33,    // 줄 단위로 알리는 휠(파이어폭스의 마우스)을 픽셀로 어림하는 값
    pinchMinPx: 24,     // 두 손가락이 이보다 붙으면 비율이 튄다. 이 거리 밑으로는 재지 않는다
    zoomHintMs: 1300,   // 창 길이를 그림 위에 잠깐 적어 두는 시간
    now: 15,            // 첫날 22:00. 기본값에서 잠들기 한 시간쯤 전이다. 두 곡선이 만나는 자리가 '지금' 선에 가리지 않고 바로 앞에 보인다
    scrubStep: 0.05,    // 재생 막대의 한 칸 = 3분
    keyStep: 0.1,       // 그림 위 방향키 한 칸 = 6분(모델의 한 칸)
    keyBigStep: 1,
    glideMs: 320,       // '지금'을 끌어 놓은 뒤 창이 제자리를 찾아가는 시간
  };
  const playHoursPerSecond = 1.5;   // 사흘을 48초에 지난다
  const napGrid = 0.5;              // 강제수면의 경계는 30분에 붙는다
  const napLengthDefault = 2;
  const night = { from: 22, to: 6 };
  const ghostHoldMs = 6000;         // 직전 곡선 · 직전 값 · 범례 항목이 함께 남아 있는 시간(사이트 공통)
  const emphasisHoldMs = 900;       // 만지던 곡선의 강조가 마지막 입력 뒤 풀리기까지
  const slop = { mouse: 3, touch: 8 };   // 이만큼 움직여야 '끌기'다. 그 안이면 '누르기'
  // 졸림 지수의 눈금. 밤샘이면 450을 넘고 문턱을 뒤집으면 −300 아래로 내려간다. 평소(−100~100)가 눌리지 않게
  // 가운데는 넉넉히, 양 끝은 눌러 그린다(낮잠 직후의 −70까지는 가운데에 든다). 눈금 값은 조작해도 움직이지 않는다.
  const drowsyAxis = { min: -350, low: -100, mid: 100, max: 500, share: { below: 0.08, body: 0.6 }, ticks: [0, 100, 300, 500], deepTick: -100 };
  const sceneLayout = {
    narrowBelow: 560,
    // 위 여백에는 '지금'의 판독 두 줄이 앉는다
    margin: { top: 52, right: 18, bottom: 44, left: 46 },
    marginNarrow: { top: 50, right: 8, bottom: 42, left: 40 },
    // 낮은 휴대전화(세로 760px 미만)에서는 위에 붙어 다니는 그림이 230px도 안 된다. 그 높이에 두 칸을 넣으면
    // 둘 다 읽히지 않으므로 위 칸(두 곡선이 만나는 자리)만 그린다. 졸림 지수는 '지금' 판독의 숫자로 남는다.
    compactBelow: 232,
    marginCompact: { top: 48, right: 8, bottom: 26, left: 40 },
    gap: 32, gapNarrow: 24,               // 두 칸 사이: 아래 칸의 이름이 앉는 자리
    drowsyShare: 0.33, drowsyMin: 56, drowsyMax: 150,
    bandLabelMin: 44, bandTimesMin: 112,  // 잠든 띠에 길이 · 시각을 적을 수 있는 최소 폭
    noteCharPx: 12.4, noteAsciiPx: 7.4,   // 명조 13px 글자 폭 어림(주석이 곡선을 덮는지 미리 재 본다)
    pinDrop: 30,                          // 강제수면 띠의 글자 밑, 지우기 단추가 앉는 높이
    flagLead: 7,                          // 판독의 왼쪽 끝이 '지금' 선보다 이만큼 앞에서 시작한다(손잡이 구슬 위에 글머리가 온다)
    drowsyFewTicksBelow: 84,              // 아래 칸이 이보다 낮으면 눈금을 셋(0 · 100 · 500)만 적는다
    // 가로축: 한 화면의 눈금이 이 개수를 넘지 않는 가장 촘촘한 간격을 고른다. 창을 넓히면 간격이 2 → 3 → 6 → 12 → 24시간으로 성겨진다.
    // 12 · 24 · 48시간 창에서는 작성자가 정해 둔 간격(넓은 화면 2 · 3 · 6시간, 좁은 화면 3 · 6 · 12시간)이 그대로 나온다.
    tickSteps: [1, 2, 3, 6, 12, 24, 48], ticksMost: 10, ticksMostNarrow: 5,
    tickNoonFrom: 12,                     // 간격이 이 이상이면 눈금을 정오 · 자정에 맞춘다(여러 날을 볼 때 07시 · 19시보다 읽기 쉽다)
    zoomGap: 10,                          // '지금'의 판독과 확대 · 축소 단추 사이
    dayLabelMin: 46,                      // "n일차"가 서로 닿지 않는 최소 간격. 하루가 이보다 좁으면 하루씩 건너 적는다
  };
  // rowMax · barMax: 쪽 넘김 화면에서 그림이 한 쪽을 채울 때 줄이 벌어질 수 있는 한도와 막대의 굵기 한도.
  // 줄은 벌어져도 막대는 조금만 굵어진다(막대가 줄을 따라 굵어지면 길이보다 덩어리가 먼저 읽힌다)
  const daysLayout = { rowHeight: 24, rowMax: 56, barInset: 6, barMax: 20, margin: { top: 34, right: 18, bottom: 30, left: 58 }, marginNarrow: { top: 34, right: 10, bottom: 30, left: 48 }, narrowBelow: 520, axisFrom: 12, meanLabelGap: 118, hitPx: 14, timeLabelWidth: 40 };
  const rulerLayout = { height: 52, inset: 8, track: 20, labelMin: 40 };

  // ══ 모델 ═════════════════════════════════════════════════════
  // 과정 C: 각성 신호. 부호를 뒤집어야 '각성'이 된다(뒤집기 전 파형은 잠이 오는 정도라 위아래가 반대다).
  function circadianWave(phase) {
    let sum = 0;
    model.harmonics.forEach((weight, index) => { sum += weight * Math.sin((index + 1) * phase); });
    return -sum / model.norm;
  }
  function circadianAt(hour, settings) {
    // 사용자가 고른 시계 시각에 최저점이 오도록 위상을 맞춘다.
    const troughHour = (settings.trough - model.dayStart + 24) % 24;
    const phase = ((hour - troughHour) / settings.period) * Math.PI * 2 + model.troughPhase;
    return model.mean + model.amplitude * circadianWave(phase);
  }
  // 졸림 지수: 깨는 선이 0, 잠드는 선이 100이 되도록 두 문턱 사이를 100등분한 값(작성자가 만든 눈금).
  function drowsyIndex(adenosine, circadian, onset, wakeDepth) {
    const low = circadian - wakeDepth;
    const high = circadian + onset;
    const span = Math.max(model.spanFloor, high - low);
    return ((adenosine - low) / span) * 100;
  }

  // settings = { riseTau, fallTau, initial(%), period, trough(시), onset(%p), wakeDepth(%p), sleepLimit, autoSleep, days, naps: [{ id, start, end }] }
  function simulate(settings) {
    const step = model.step;
    const eps = model.forcedEps;
    const onset = settings.onset / 100;
    const wakeDepth = settings.wakeDepth / 100;
    const totalHours = settings.days * 24;
    const simHours = totalHours + model.tail;
    const forced = (settings.naps || []).slice().sort((a, b) => a.start - b.start);
    // 시간은 정수 칸이 아니라 hour += 0.1 누적으로 흐른다(아래 for). 그래서 "14.0"이 13.999999999999998로 온다.
    // 허용오차 없이 견주면 강제수면이 끈 시각보다 한 칸(6분) 늦게 시작한다. 강제수면의 경계에만 허용오차를 둔다.
    const forcedAt = (hour) => forced.find((nap) => hour >= nap.start - eps && hour < nap.end - eps) || null;
    const c = { trough: settings.trough, period: settings.period };

    let adenosine = clamp(settings.initial / 100, 0, model.ceiling);
    let sleeping = false;
    let sleepStart = null;
    let reason = "auto";
    let activeForcedId = null;
    const points = [];
    const windows = [];

    // 누적 덧셈을 정수 칸(i / 10)으로 바꾸면 "0.6시간 이상 잤는가", "수면 한계에 닿았는가"의 판정이 한 칸씩 달라져
    // 작성자가 보던 결과와 어긋난다(설정 664가지 중 100가지쯤). 그대로 둔다.
    for (let hour = 0; hour <= simHours + 0.001; hour += step) {
      const circadian = circadianAt(hour, c);
      const nap = forcedAt(hour);

      // ① 잠들지 판정
      if (nap !== null && activeForcedId !== nap.id) {
        if (sleeping && sleepStart !== null) windows.push({ start: sleepStart, end: hour, reason, forcedId: activeForcedId, open: false, residual: adenosine });
        sleeping = true; sleepStart = hour; reason = "forced"; activeForcedId = nap.id;
      } else if (!sleeping && settings.autoSleep && nap === null && adenosine >= circadian + onset) {
        sleeping = true; sleepStart = hour; reason = "auto"; activeForcedId = null;
      }

      // ② 기록. 상태를 기록한 뒤에 한 칸 전진시킨다. 그래야 곡선의 꺾이는 점과 잠든 구간의 경계가 어긋나지 않는다
      if (hour <= totalHours + 0.001) {
        points.push({ t: hour, a: adenosine, c: circadian, onsetLine: circadian + onset, wakeLine: circadian - wakeDepth, drowsy: drowsyIndex(adenosine, circadian, onset, wakeDepth), sleeping });
      }

      // ③ 한 칸 전진
      if (sleeping) adenosine *= Math.exp(-step / settings.fallTau);
      else adenosine += (model.ceiling - adenosine) * (step / settings.riseTau);

      // ④ 깰지 판정
      const nextCircadian = circadianAt(hour + step, c);
      const sleptEnough = sleepStart !== null && hour - sleepStart >= model.minBout;
      const reachedLimit = sleepStart !== null && hour - sleepStart >= settings.sleepLimit;
      const autoWake = sleptEnough && (adenosine <= nextCircadian - wakeDepth || reachedLimit);
      const active = activeForcedId === null ? null : (forced.find((item) => item.id === activeForcedId) || null);
      const forcedWake = reason === "forced" && (active === null || hour + step >= active.end - eps);
      const shouldWake = reason === "forced" ? forcedWake : autoWake;
      if (sleeping && shouldWake) {
        const end = active === null ? hour + step : Math.min(active.end, hour + step);
        // 깰 때 남은 아데노신은 '깬 그 순간'의 값을 적어 둔다. 나중에 기록에서 찾으면 기록 밖(마지막 밤)은 엉뚱한 점을 집는다.
        windows.push({ start: sleepStart, end, reason, forcedId: activeForcedId, open: false, residual: adenosine });
        sleeping = false; sleepStart = null; activeForcedId = null;
      }
    }
    if (sleeping && sleepStart !== null) windows.push({ start: sleepStart, end: simHours, reason, forcedId: activeForcedId, open: true, residual: adenosine });

    // 기록 밖에서 시작한 잠은 버린다. 끝이 넘어가는 것은 남겨야 길이를 제대로 적을 수 있다.
    return { points, windows: windows.filter((item) => item.start < totalHours), totalHours, simHours };
  }

  const pointAt = (sim, hour) => sim.points[clamp(Math.round(hour / model.step), 0, sim.points.length - 1)];

  // ── 시각 표기 ──
  const pad2 = (value) => String(value).padStart(2, "0");
  // 분으로 먼저 반올림한 뒤에 날짜와 시각을 함께 꺼낸다. 따로 반올림하면 자정 직전이 "1일차 00:00"으로 적힌다.
  function splitClock(hour) {
    const minutes = Math.round((model.dayStart + hour) * 60);
    const inDay = ((minutes % 1440) + 1440) % 1440;
    return { day: Math.floor(minutes / 1440) + 1, text: pad2(Math.floor(inDay / 60)) + ":" + pad2(inDay % 60) };
  }
  const clockText = (hour) => splitClock(hour).text;
  const dayClockText = (hour) => { const at = splitClock(hour); return at.day + "일차 " + at.text; };
  // 여러 취침 시각의 평균. 23:50과 00:10처럼 자정을 걸치면 산술평균이 정오로 튀므로 각도로 바꿔 평균 낸 뒤 되돌린다.
  function meanClock(hours) {
    if (!hours.length) return null;
    let sumSin = 0;
    let sumCos = 0;
    hours.forEach((hour) => {
      const angle = (((model.dayStart + hour) % 24) / 24) * Math.PI * 2;
      sumSin += Math.sin(angle);
      sumCos += Math.cos(angle);
    });
    const mean = Math.atan2(sumSin / hours.length, sumCos / hours.length);
    return ((mean / (Math.PI * 2)) * 24 + 24) % 24;
  }
  function wallClockText(clock) {
    if (clock === null) return blank;
    const whole = Math.floor(clock);
    const minutes = Math.round((clock - whole) * 60);
    if (minutes === 60) return pad2((whole + 1) % 24) + ":00";
    return pad2(whole) + ":" + pad2(minutes);
  }
  const percentText = (ratio) => Math.round(ratio * 100) + "%";

  // 기간 전체의 요약. 닫힌 잠(끝난 잠)만 센다.
  function summarize(sim) {
    const closed = sim.windows.filter((item) => !item.open);
    const peak = sim.points.reduce((best, point) => Math.max(best, point.drowsy), -Infinity);
    const out = {
      count: closed.length, countText: closed.length + "번",
      meanLength: null, lengthText: blank, bedClock: null, bedText: blank, wakeClock: null, wakeText: blank,
      residual: null, residualText: blank, peak, peakText: Number.isFinite(peak) ? String(Math.round(peak)) : blank,
    };
    if (!closed.length) return out;
    out.meanLength = closed.reduce((sum, item) => sum + (item.end - item.start), 0) / closed.length;
    out.lengthText = formatDuration(out.meanLength);
    out.bedClock = meanClock(closed.map((item) => item.start));
    out.bedText = wallClockText(out.bedClock);
    out.wakeClock = meanClock(closed.map((item) => item.end));
    out.wakeText = wallClockText(out.wakeClock);
    out.residual = closed.reduce((sum, item) => sum + item.residual, 0) / closed.length;
    out.residualText = percentText(out.residual);
    return out;
  }

  // '지금' 한 순간의 판독. 상태와 남은 시간을 같은 기록 점에서 읽는다
  // (상태는 가까운 점에서, 구간은 '지금'으로 찾으면 "자는 중인데 다음 변화 없음"이 나온다).
  function readAt(sim, hour) {
    const point = pointAt(sim, hour);
    const out = {
      when: dayClockText(hour), clock: clockText(hour), sleeping: point.sleeping, stateText: point.sleeping ? "자는 중" : "깨어 있음",
      adenosineText: percentText(point.a), signalText: percentText(point.c), drowsyText: String(Math.round(point.drowsy)),
      nextLabel: "다음 변화", nextText: point.sleeping ? blank : "당분간 없음", point,
    };
    if (point.sleeping) {
      const current = sim.windows.find((item) => point.t >= item.start - model.forcedEps && point.t < item.end + model.forcedEps);
      if (current) { out.nextLabel = "깨기까지"; out.nextText = formatDuration(current.end - Math.max(hour, current.start)); }
    } else {
      const next = sim.windows.find((item) => item.start > hour);
      if (next) { out.nextLabel = "잠들기까지"; out.nextText = formatDuration(next.start - hour); }
    }
    out.sentence = out.when + ", " + out.stateText + ", 아데노신 " + out.adenosineText + ", 각성 신호 " + out.signalText + ", 졸림 지수 " + out.drowsyText + ", " + out.nextLabel + " " + out.nextText;
    return out;
  }

  // 밤잠(4시간 이상)의 취침 시각이 하루에 몇 시간씩 밀리는가.
  // 밤마다 같은 쪽으로 비슷한 만큼 옮겨 갈 때만 '밀림'이다. 낮잠을 잔 날 하루만 늦어진 것은 밀림이 아니다.
  const drift = { minNights: 3, minSleep: 4, maxSpread: 0.5, maxPerDay: 6 };
  function dailyDrift(sim) {
    const nights = sim.windows.filter((item) => !item.open && item.reason === "auto" && item.end - item.start >= drift.minSleep);
    if (nights.length < drift.minNights) return 0;
    const steps = nights.slice(1).map((item, at) => item.start - nights[at].start - 24);
    const mean = steps.reduce((sum, value) => sum + value, 0) / steps.length;
    const steady = steps.every((value) => Math.abs(value - mean) <= drift.maxSpread);
    return steady && Math.abs(mean) < drift.maxPerDay ? mean : 0;
  }

  // 해설 문장: 진단 한 문장 + 다음에 볼 것 한 문장.
  function statusFor(result, settings) {
    const sim = result.sim;
    const closed = sim.windows.filter((item) => !item.open);
    if (!closed.length) {
      if (!settings.autoSleep) return { main: "잠을 막아 두었습니다. 아데노신은 계속 차오르는데 졸림은 아침마다 한 번씩 내려갑니다.", hint: "아래 칸의 파란 선이 해 뜰 무렵 꺾이는 자리를 지나가 보세요." };
      return { main: "이 기간에는 초록이 잠드는 선에 닿지 못해 한 번도 잠들지 않습니다.", hint: "잠드는 선을 낮추거나 시뮬레이션 길이를 늘려 보세요." };
    }
    const autos = closed.filter((item) => item.reason === "auto");
    const first = closed[0];
    let main;
    let lead = null;
    if (autos.length > settings.days + 1) {
      main = "잠이 " + closed.length + "번으로 쪼개져, 한 번에 평균 " + result.summary.lengthText + "씩 잡니다.";
    } else if (first.reason === "forced") {
      const next = autos.find((item) => item.start >= first.end);
      main = dayClockText(first.start) + "부터 " + formatDuration(first.end - first.start) + " 동안 강제로 재웠습니다.";
      if (next) {
        // 재우지 않았다면 언제 잠들었을지와 견준다. 낮잠이 그날 밤을 얼마나 미루는지가 이 실험의 답이다.
        const plain = simulate(Object.assign({}, settings, { naps: [] })).windows.find((item) => item.reason === "auto" && item.start >= first.start);
        const gap = plain ? next.start - plain.start : 0;
        main += " 그 뒤 첫 잠은 " + (Math.abs(gap) >= model.step - 1e-9 ? "재우지 않았을 때보다 " + formatDuration(Math.abs(gap)) + (gap > 0 ? " 늦은 " : " 이른 ") : "") + dayClockText(next.start) + "에 듭니다.";
      }
    } else {
      // 첫 잠이 짧은 낮잠이면(올빼미형으로 옮기면 첫날 낮에 한 번 존다) 그 뒤의 밤잠을 말한다.
      // 이 문장이 가리키는 자리가 그림에서 주석이 붙는 '만나는 자리'와 같아야 한다.
      lead = autos.find((item) => item.end - item.start >= drift.minSleep) || first;
      main = dayClockText(lead.start) + "에 초록이 잠드는 선을 뚫고 잠들어, " + formatDuration(lead.end - lead.start) + " 뒤 " + clockText(lead.end) + "에 깹니다.";
    }
    const perDay = dailyDrift(sim);
    let hint = "그림 위에서 ‘지금’ 선을 끌거나 재생해, 두 곡선이 만나는 순간을 지나가 보세요.";
    const early = lead ? autos.filter((item) => item.start < lead.start) : [];
    if (early.length === 1) hint = "그보다 앞서 " + dayClockText(early[0].start) + "에 " + formatDuration(early[0].end - early[0].start) + "짜리 짧은 잠이 한 번 있습니다.";
    else if (early.length > 1) hint = "그보다 앞서 짧은 잠이 " + early.length + "번 있습니다.";
    if (Math.abs(perDay) >= 0.3) hint = "취침 시각이 하루에 약 " + formatDuration(Math.abs(perDay)) + "씩 " + (perDay > 0 ? "늦어집니다" : "빨라집니다") + ". 아래 ‘날마다의 잠’에서 막대가 옆으로 밀려 갑니다.";
    else if (!settings.autoSleep) hint = "자동수면이 꺼져 있어, 강제로 재운 구간에서만 잡니다.";
    else if ((settings.naps || []).length) hint = "강제로 재운 구간은 두 번 누르거나 그 위의 지우기 단추로 지웁니다.";
    return { main, hint };
  }

  // ══ 상태 ═════════════════════════════════════════════════════
  const state = Object.assign({}, defaults, { naps: [], napsKey: "", windowHours: view.windowHours, now: view.now });
  let nextNapId = 1;
  let result = null;
  let resultStamp = 0;   // 결과가 새로 나올 때마다 하나씩 오른다(표를 다시 지을지 가릴 때 쓴다)
  let viewStart = 0;     // 보이는 창의 왼쪽 끝(시간)
  let windowAll = false; // '전체'를 골랐는가. 켜져 있으면 기간을 늘릴 때 창도 따라 늘어난다
  const totalHours = () => state.days * 24;
  const napsKeyOf = (naps) => naps.map((nap) => nap.start + "-" + nap.end).join(",");
  const settingsOf = (source) => ({
    riseTau: source.riseTau, fallTau: source.fallTau, initial: source.initial, period: source.period, trough: source.trough,
    onset: source.onset, wakeDepth: source.wakeDepth, sleepLimit: source.sleepLimit, autoSleep: source.autoSleep, days: source.days, naps: source.naps,
  });
  function evaluate(source) {
    const sim = simulate(settingsOf(source));
    return { sim, summary: summarize(sim), days: source.days };
  }

  // 해보기의 목표 상태. 지름길은 '상태 전체'를 정하므로 조절값을 빠짐없이 적는다(napsKey = 강제수면 목록).
  const tries = {
    allNighter: { state: Object.assign({}, defaults, { autoSleep: false, napsKey: "" }), naps: [], view: { windowHours: 48, now: 26 }, group: "threshold" },
    nap: { state: Object.assign({}, defaults, { napsKey: "7-9" }), naps: [[7, 9]], view: { windowHours: 24, now: 16 } },
    owl: { state: Object.assign({}, defaults, { trough: 9, napsKey: "" }), naps: [], view: { windowHours: 24, now: 21 }, group: "clock" },
    freeRun: { state: Object.assign({}, defaults, { period: 25.5, days: 10, napsKey: "" }), naps: [], view: { windowHours: 24, now: 16 }, group: "clock" },
    meet: { state: Object.assign({}, defaults, { napsKey: "", now: 16 }), naps: [], view: { windowHours: 24, now: 16 } },
    evening: { state: Object.assign({}, defaults, { napsKey: "", now: 14 }), naps: [], view: { windowHours: 24, now: 14 } },
    tenDays: { state: Object.assign({}, defaults, { days: 10, napsKey: "" }), naps: [], view: { windowHours: 24, now: 16 } },
  };

  window.WWS_PRESSURE = {
    model, defaults, dayRange, tries, drowsyAxis,
    simulate, summarize, readAt, statusFor, dailyDrift, circadianAt, pointAt,
    format: { clock: clockText, dayClock: dayClockText, duration: formatDuration, wallClock: wallClockText },
    get state() { return JSON.parse(JSON.stringify(state)); },
    get result() { return result; },
    get view() { return { start: viewStart, hours: state.windowHours, all: windowAll }; },
  };

  // 모델만 쓰는 곳(검증 스크립트 등)에서는 여기까지만 필요하다.
  const plotEl = $("sp-plot");
  if (!plotEl) return;

  // ══ 화면 ═════════════════════════════════════════════════════
  const root = $("sp-root");
  const frameEl = plotEl.parentElement;
  const nowEl = $("sp-now");
  const napPinsEl = $("sp-nap-pins");
  const transportEl = $("sp-transport");
  const scrubEl = transportEl.querySelector("[data-scrub]");
  const rulerMapEl = $("sp-ruler-map");
  const statusEl = $("sp-status");
  const daysEl = $("sp-days-plot");
  const legendGhostEl = $("sp-legend-ghost");
  const napListEl = $("sp-nap-list");
  const napCountEl = $("sp-nap-count");
  const napDrawEl = $("sp-nap-draw");
  const napAddEl = $("sp-nap-add");
  const drawHintEl = $("sp-draw-hint");
  const sceneTableEl = $("sp-table-scene");
  const daysTableEl = $("sp-table-days");
  const tryButtons = Array.from(document.querySelectorAll("[data-try]"));
  const outs = (name) => document.querySelectorAll('[data-out="' + name + '"]');
  const deltas = (name) => document.querySelectorAll('[data-delta="' + name + '"]');
  const setOut = (name, text) => outs(name).forEach((node) => { if (node.textContent !== text) node.textContent = text; });

  let frozen = false;        // '지금'을 그림 위에서 끄는 동안에는 창을 붙들어 둔다. 창이 따라 움직이면 손끝 밑의 시각이 달아난다
  let glideFrame = 0;
  let napMode = false;       // 그림을 끌면 '지금'이 아니라 강제수면 구간이 만들어지는 상태
  let napPreview = null;     // 끄는 중인 구간 { start, end }
  let selectedNap = null;    // 눌러서 고른 강제수면의 id
  let emphasisTimer = 0;
  let scene = null;          // 마지막으로 그린 그림의 눈금(포인터 좌표 ↔ 시각)
  const pinSpots = new Map(); // 강제수면 id → 지우기 단추의 자리(그림을 그릴 때 정한다)
  let daysGeo = null;
  let dayRow = daysLayout.rowHeight;     // 지금 그려진 줄의 높이와 막대의 안쪽 여백(쪽 넘김 화면에서는 본래 값보다 크다)
  let dayInset = daysLayout.barInset;

  const ghost = WWS.ghost(ghostHoldMs, () => renderAll());

  // ── 창 ──
  // 창의 왼쪽 끝. 양 끝에서는 '지금'을 가운데 두지 못하므로 창을 고정하고 선만 움직인다(처음과 끝에 빈 공간이 생기지 않게).
  const targetViewStart = () => clamp(state.now - state.windowHours / 2, 0, Math.max(0, totalHours() - state.windowHours));
  function stopGlide() { if (glideFrame) { window.cancelAnimationFrame(glideFrame); glideFrame = 0; } }
  function syncView(glide) {
    if (frozen) return;
    const target = targetViewStart();
    stopGlide();
    if (!glide || prefersReducedMotion() || Math.abs(target - viewStart) < 0.02) { viewStart = target; return; }
    const from = viewStart;
    const began = window.performance.now();
    const tick = (stamp) => {
      const k = clamp((stamp - began) / view.glideMs, 0, 1);
      viewStart = from + (targetViewStart() - from) * (1 - Math.pow(1 - k, 3));
      glideFrame = k < 1 ? window.requestAnimationFrame(tick) : 0;
      drawScene(); paintNow(); placeNapPins(); drawRuler();
    };
    glideFrame = window.requestAnimationFrame(tick);
  }

  // ── 재생 ──
  // WWS.playback은 구간이 고정이라 쓰지 못한다(시뮬레이션 길이가 2~10일로 바뀐다). 같은 약속(끝에서 멈춤,
  // 끝에서 누르면 처음부터, 탭을 떠나면 멈춤)을 지키는 재생을 WWS.loop로 짓고, 재생 막대는 공용 bindTransport에 물린다.
  const player = (() => {
    const listeners = [];
    const emit = () => listeners.forEach((fn) => fn(api));
    const ticker = WWS.loop((dt) => {
      const end = totalHours();
      const next = state.now + dt * playHoursPerSecond;
      if (next >= end) { state.now = end; ticker.stop(); } else state.now = next;
      syncView(false);
      renderTime();
      emit();
    });
    const api = {
      from: 0,
      get to() { return totalHours(); },
      get time() { return state.now; },
      get playing() { return ticker.running; },
      get ended() { return state.now >= totalHours(); },
      play() { if (state.now >= totalHours()) { state.now = 0; syncView(false); renderTime(); } ticker.start(); emit(); },
      pause() { if (!ticker.running) return; ticker.stop(); emit(); announce(); },
      toggle() { if (ticker.running) api.pause(); else api.play(); },
      seek(next) { if (!Number.isFinite(next)) return; state.now = clamp(next, 0, totalHours()); syncView(false); renderTime(); emit(); },
      on(fn) { listeners.push(fn); fn(api); },
      refresh: emit,
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) api.pause(); });
    return api;
  })();

  // 손으로 '지금'을 옮긴다(그림, 방향키, 해보기). 손으로 옮기면 재생은 멈춘다. 손과 재생이 같은 선을 두고 다투지 않게.
  function moveNow(hour, options) {
    const o = options || {};
    player.pause();
    state.now = clamp(Math.round(hour / view.scrubStep) * view.scrubStep, 0, totalHours());
    syncView(Boolean(o.glide));
    renderTime();
    player.refresh();
  }

  // ── 상태 바꾸기 ──
  // patch에는 조절값만 넣는다. naps는 따로(setNaps). 직전 결과를 맡겨 두면 가는 곡선과 변화폭으로 잠깐 남는다.
  function commit(patch, options) {
    const o = options || {};
    const lengthChanges = patch.days !== undefined && patch.days !== state.days;
    if (o.ghost === false || lengthChanges) ghost.clear();   // 길이가 달라진 곡선은 겹쳐 그려도 견줄 수 없다
    else ghost.keep(result, Boolean(o.continuous));
    Object.assign(state, patch);
    state.days = clamp(Math.round(state.days), dayRange.min, dayRange.max);
    if (lengthChanges) {
      // 기간 밖으로 나간 강제수면은 버리고, 걸친 것은 잘라 둔다.
      state.naps = state.naps.filter((nap) => nap.start < totalHours() - 1e-9).map((nap) => Object.assign({}, nap, { end: Math.min(nap.end, totalHours()) }));
      state.windowHours = windowAll ? totalHours() : Math.min(state.windowHours, totalHours());
      state.now = clamp(state.now, 0, totalHours());
    }
    state.napsKey = napsKeyOf(state.naps);
    result = evaluate(state);
    resultStamp += 1;
    if (o.curve) emphasize(o.curve);
    syncView(false);
    renderAll();
  }

  function setNaps(naps, options) {
    state.naps = naps.slice().sort((a, b) => a.start - b.start);
    if (!state.naps.some((nap) => nap.id === selectedNap)) selectedNap = null;
    commit({}, options);
  }
  // 겹치거나 맞닿은 구간은 하나로 합친다. 따로 두면 모델이 뒤 구간을 "새 잠"으로 세어 잠이 둘로 끊긴다.
  function addNap(start, end) {
    let from = clamp(Math.round(Math.min(start, end) / napGrid) * napGrid, 0, totalHours());
    let to = clamp(Math.round(Math.max(start, end) / napGrid) * napGrid, 0, totalHours());
    if (to - from < napGrid - 1e-9) return false;
    const rest = [];
    state.naps.forEach((nap) => {
      if (nap.start <= to + 1e-9 && nap.end >= from - 1e-9) { from = Math.min(from, nap.start); to = Math.max(to, nap.end); } else rest.push(nap);
    });
    rest.push({ id: nextNapId, start: from, end: to });
    nextNapId += 1;
    setNaps(rest);
    return true;
  }
  function removeNap(id) {
    setNaps(state.naps.filter((nap) => nap.id !== id));
    // 마지막 구간을 지우면 번호를 1부터 다시 센다.
    if (!state.naps.length) nextNapId = 1;
  }
  function clearNaps() {
    nextNapId = 1;
    if (state.naps.length) setNaps([]);
  }

  // 지름길 · 해보기: 조절값 전부와 강제수면, 보는 창과 '지금'까지 한 번에 정한다.
  function applyTry(name) {
    const target = tries[name];
    player.pause();
    nextNapId = 1;
    state.naps = target.naps.map((pair) => { const nap = { id: nextNapId, start: pair[0], end: pair[1] }; nextNapId += 1; return nap; });
    selectedNap = null;
    setNapMode(false);
    const patch = Object.assign({}, target.state);
    delete patch.napsKey;
    delete patch.now;
    state.windowHours = target.view.windowHours;
    windowAll = false;
    state.now = target.view.now;
    if (target.group) showGroup(target.group);
    commit(patch);
    player.refresh();
    announce();
  }
  function reset() {
    player.pause();
    nextNapId = 1;
    state.naps = [];
    selectedNap = null;
    setNapMode(false);
    state.windowHours = view.windowHours;
    windowAll = false;
    state.now = view.now;
    showGroup("adenosine");
    commit(Object.assign({}, defaults), { ghost: false });
    player.refresh();
    announce();
  }

  // 만지고 있는 조절이 움직이는 곡선을 도드라지게 한다. 방향키를 연달아 누르는 동안에도 유지되고, 마지막 입력 뒤에 풀린다.
  function emphasize(curve) {
    plotEl.dataset.focus = curve;
    window.clearTimeout(emphasisTimer);
    emphasisTimer = window.setTimeout(() => { delete plotEl.dataset.focus; }, emphasisHoldMs);
  }

  // ── 조절 요소 ──
  const sliderSpecs = [
    { id: "sp-rise", key: "riseTau", curve: "adenosine", format: (value) => value.toFixed(1) + "시간" },
    { id: "sp-fall", key: "fallTau", curve: "adenosine", format: (value) => value.toFixed(1) + "시간" },
    { id: "sp-initial", key: "initial", curve: "adenosine", format: (value) => Math.round(value) + "%" },
    { id: "sp-period", key: "period", curve: "clock", format: (value) => value.toFixed(1) + "시간" },
    { id: "sp-trough", key: "trough", curve: "clock", format: (value) => pad2(value) + ":00" },
    { id: "sp-onset", key: "onset", curve: "threshold", format: (value) => (value >= 0 ? "+" : "") + Math.round(value) + "%p" },
    { id: "sp-wake", key: "wakeDepth", curve: "threshold", format: (value) => Math.round(value) + "%p" },
    { id: "sp-limit", key: "sleepLimit", curve: "threshold", format: (value) => value.toFixed(1) + "시간" },
    { id: "sp-days", key: "days", curve: null, format: (value) => value + "일" },
  ];
  const sliders = {};
  // 방향키는 한 번 누를 때마다 input과 change가 함께 온다. change마다 조작이 끝났다고 치면 직전 곡선의 기준이
  // 한 칸 전으로 따라와 견줄 것이 없다(옛 버그 B11). 마지막 입력 뒤 강조가 풀리는 때(emphasisHoldMs)까지를 한 번의 조작으로 친다.
  let settleTimer = 0;
  sliderSpecs.forEach((spec) => {
    sliders[spec.key] = bindSlider($(spec.id), {
      format: spec.format,
      onInput: (value) => {
        window.clearTimeout(settleTimer);   // 조작이 이어지는 동안에는 끝내지 않는다(끄는 도중에 기준이 바뀌면 안 된다)
        commit({ [spec.key]: value }, { continuous: true, curve: spec.curve });
      },
      onChange: () => {
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => ghost.settle(), emphasisHoldMs);
        if (spec.key === "days") player.refresh();
      },
    });
  });
  const autoSwitch = bindSwitch($("sp-auto"), { words: ["꺼짐", "켜짐"], onChange: (on) => commit({ autoSleep: on }) });
  // ── 확대 · 축소 ──
  // 창은 언제나 '지금'을 가운데 두므로(targetViewStart), 확대 · 축소는 창의 길이만 바꾸면 된다.
  const windowSegEl = $("sp-window");
  const zoomInEl = $("sp-zoom-in");
  const zoomOutEl = $("sp-zoom-out");
  const zoomEl = $("sp-zoom");
  const zoomHintEl = $("sp-zoom-hint");
  let zoomHintTimer = 0;
  const windowText = (hours) => {
    const rounded = Math.round(hours);
    return rounded >= 48 && rounded % 24 === 0 ? rounded / 24 + "일" : rounded + "시간";
  };
  const zoomStops = () => view.windowStops.filter((hours) => hours < totalHours() - 1e-9).concat(totalHours());
  const windowFloor = () => Math.min(view.windowMin, totalHours());
  function syncWindow() {
    const value = windowAll ? "all" : String(state.windowHours);
    windowSeg.set(value);
    // 단추나 손짓으로 정한 길이(72시간, 37시간…)는 묶음에 없다. 그때는 아무 칸도 고르지 않은 채로 둔다(옛 칸이 눌린 채 남지 않게).
    windowSegEl.querySelectorAll("input").forEach((input) => { if (input.value !== value) input.checked = false; });
    zoomInEl.setAttribute("aria-disabled", String(state.windowHours <= windowFloor() + 1e-9));
    zoomOutEl.setAttribute("aria-disabled", String(state.windowHours >= totalHours() - 1e-9));
  }
  // hint: 묶음에 적히지 않는 길이를 그림 위에 잠깐 적는다(단추 · 휠 · 두 손가락 · 글쇠). all: '전체'로 기억할지를 직접 정한다.
  function setWindow(hours, options) {
    const o = options || {};
    const total = totalHours();
    const next = clamp(hours, windowFloor(), total);
    // 손짓으로 끝까지 밀어도 '전체'다. 숫자 칸(48시간)을 직접 고른 것만은 기간과 같아도 그 숫자로 남는다.
    windowAll = o.all !== undefined ? o.all : next >= total - 1e-9;
    state.windowHours = next;
    syncView(false);
    renderTime();
    syncWindow();
    window.clearTimeout(zoomHintTimer);
    zoomHintEl.hidden = true;   // 묶음에서 직접 고르면 안내가 필요 없다. 앞선 손짓의 안내가 남아 있었다면 옛 길이를 말하고 있다
    if (o.hint) {
      const text = "한 화면에 " + windowText(next) + (windowAll ? " · 전체" : "");
      zoomHintEl.textContent = text;
      zoomHintEl.hidden = false;
      // 휠은 한 번 굴릴 때 수십 번 온다. 손이 멈춘 뒤에 한 번만 읽어 준다.
      zoomHintTimer = window.setTimeout(() => { zoomHintEl.hidden = true; liveEl.textContent = text; }, view.zoomHintMs);
    }
  }
  // 단추와 글쇠는 계단을 밟는다. direction: +1 = 축소(더 긴 시간), −1 = 확대
  function zoomStep(direction) {
    const stops = zoomStops();
    const now = state.windowHours;
    const next = direction > 0 ? stops.find((hours) => hours > now + 1e-9) : stops.slice().reverse().find((hours) => hours < now - 1e-9);
    if (next !== undefined) setWindow(next, { hint: true });
  }
  const windowSeg = bindSegmented(windowSegEl, (value) => {
    if (value === "all") setWindow(totalHours(), { all: true });
    else setWindow(Number(value), { all: false });
  });
  zoomInEl.addEventListener("click", () => zoomStep(-1));
  zoomOutEl.addEventListener("click", () => zoomStep(1));
  const groupSeg = bindSegmented($("sp-group"), (value) => showGroup(value));
  const napLengthSeg = bindSegmented($("sp-nap-length"));
  function showGroup(name) {
    groupSeg.set(name);
    document.querySelectorAll(".sp-panel").forEach((panel) => { panel.hidden = panel.dataset.group !== name; });
  }

  // 기간(2~10일)이 바뀌면 손잡이의 범위도 바뀐다. 범위는 공용 재생 막대가 player.to 에서 다시 읽게 한다(range)
  const transport = WWS.bindTransport(transportEl, player, { format: dayClockText, step: view.scrubStep, bigStep: view.keyBigStep });

  function setNapMode(on) {
    napMode = Boolean(on);
    napPreview = null;
    napDrawEl.setAttribute("aria-pressed", String(napMode));
    napDrawEl.textContent = napMode ? "끌어서 정하는 중 · 끝내기" : "그림에 끌어서 정하기";
    plotEl.dataset.mode = napMode ? "nap" : "now";
    drawHintEl.hidden = !napMode;
  }
  // 그림이 화면 밖에 걸쳐 있으면 다 보이게 굴린다. '끌어서 정하기' 단추는 계기반의 맨 아래에 있어서,
  // 누른 뒤에 끌 그림이 위로 잘려 있을 수 있다.
  function showPlot() {
    const box = frameEl.getBoundingClientRect();
    const header = document.querySelector(".site-header");
    const top = (header ? header.getBoundingClientRect().bottom : 0) + 8;
    if (box.top >= top && box.bottom <= window.innerHeight) return;
    const delta = box.top < top ? box.top - top : Math.min(box.bottom - window.innerHeight + 8, box.top - top);
    window.scrollBy({ top: delta, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }
  napDrawEl.addEventListener("click", () => {
    setNapMode(!napMode);
    if (napMode) { player.pause(); WWS.point([plotEl]); showPlot(); }
  });
  napAddEl.addEventListener("click", () => {
    if (napAddEl.getAttribute("aria-disabled") === "true") return;
    player.pause();
    const start = Math.round(state.now / napGrid) * napGrid;
    addNap(start, start + Number(napLengthSeg.value || napLengthDefault));
  });
  $("sp-nap-clear").addEventListener("click", () => clearNaps());
  $("sp-reset").addEventListener("click", reset);

  const tryPoints = {
    allNighter: () => [plotEl.querySelector(".sp-s--drowsy"), statusEl],
    nap: () => [plotEl.querySelector(".sp-asleep--forced"), plotEl.querySelector(".sp-note--onset"), ...outs("bed")],
    owl: () => [plotEl.querySelector(".sp-s--clock"), ...outs("bed")],
    freeRun: () => [daysEl, ...outs("bed")],
    meet: () => [plotEl.querySelector(".sp-note--onset") || plotEl, statusEl],
    evening: () => [nowEl, plotEl.querySelector(".sp-s--clock")],
    tenDays: () => [daysEl, ...outs("residual")],
  };
  tryButtons.forEach((button) => {
    const name = button.dataset.try;
    bindTry(button, { apply: () => applyTry(name), points: tryPoints[name], focus: statusEl });
  });

  // ── 그리기: 두 곡선이 만나는 자리(장면) ──
  const roughWidth = (text) => Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? sceneLayout.noteCharPx : sceneLayout.noteAsciiPx), 0);
  const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

  // 위 곡선이 아래 곡선보다 높은 구간마다 닫힌 도형 하나. 경계는 두 점 사이에서 선이 만나는 자리까지 잇는다
  // (점에서 끊으면 6분 폭의 계단이 생겨 "뚫는 순간"이 뭉툭해진다).
  function areaBetween(points, upper, lower, x, y) {
    const shapes = [];
    let run = null;
    const cut = (p, q) => {
      const dp = upper(p) - lower(p);
      const dq = upper(q) - lower(q);
      const k = dp / (dp - dq);
      const value = upper(p) + (upper(q) - upper(p)) * k;
      return [p.t + (q.t - p.t) * k, value, value];
    };
    points.forEach((point, at) => {
      const inside = upper(point) > lower(point);
      const prev = at ? points[at - 1] : null;
      const was = prev ? upper(prev) > lower(prev) : false;
      if (inside && !was) run = prev ? [cut(prev, point)] : [];
      if (inside) run.push([point.t, upper(point), lower(point)]);
      if (!inside && was) { run.push(cut(prev, point)); shapes.push(run); run = null; }
    });
    if (run) shapes.push(run);
    return shapes.map((shape) => {
      const top = shape.map((p) => x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1));
      const bottom = shape.slice().reverse().map((p) => x(p[0]).toFixed(1) + " " + y(p[2]).toFixed(1));
      return "M" + top.join("L") + "L" + bottom.join("L") + "Z";
    }).join("");
  }
  const pathOf = (points, value, x, y) => chart.line(points.map((point) => [x(point.t), y(value(point))]));

  // 가로축 눈금 간격(시간). 창이 길수록 성겨진다.
  function tickStep(hours, narrow) {
    const most = narrow ? sceneLayout.ticksMostNarrow : sceneLayout.ticksMost;
    const steps = sceneLayout.tickSteps;
    return steps.find((step) => hours / step <= most + 1e-9) || steps[steps.length - 1];
  }
  function drowsyScale(top, bottom) {
    const height = bottom - top;
    const yLow = bottom - height * drowsyAxis.share.below;
    const yMid = yLow - height * drowsyAxis.share.body;
    return (value) => {
      const v = clamp(value, drowsyAxis.min, drowsyAxis.max);
      if (v <= drowsyAxis.low) return bottom - ((v - drowsyAxis.min) / (drowsyAxis.low - drowsyAxis.min)) * (bottom - yLow);
      if (v <= drowsyAxis.mid) return yLow - ((v - drowsyAxis.low) / (drowsyAxis.mid - drowsyAxis.low)) * (yLow - yMid);
      return yMid - ((v - drowsyAxis.mid) / (drowsyAxis.max - drowsyAxis.mid)) * (yMid - top);
    };
  }

  // 창 안의 점만. 양쪽으로 한 점씩 더 떼어야 곡선이 창 가장자리까지 이어진다(클립으로 잘라 낸다).
  function visibleSlice(sim, from, to) {
    const a = clamp(Math.floor(from / model.step) - 1, 0, sim.points.length - 1);
    const b = clamp(Math.ceil(to / model.step) + 2, 1, sim.points.length);
    return sim.points.slice(a, b);
  }

  // 주석을 놓을 빈자리를 찾는다. 후보 자리를 차례로 재 보고, 곡선도 다른 글자도 덮지 않는 첫 자리에 단다.
  function placeNote(fr, spec) {
    const width = Math.max(...spec.lines.map(roughWidth));
    const height = spec.lines.length * 17 + 2;
    for (const option of spec.options) {
      const tx = spec.x + option.dx;
      const ty = spec.y + option.dy;
      const box = { x: option.anchor === "end" ? tx - width : option.anchor === "middle" ? tx - width / 2 : tx, y: ty - height / 2, width, height };
      if (box.x < spec.bounds.left || box.x + width > spec.bounds.right || box.y < spec.bounds.top || box.y + height > spec.bounds.bottom) continue;
      if (spec.taken.some((other) => overlaps(box, other))) continue;
      if (!chart.clear(box, spec.curves, spec.xScale, spec.yScale)) continue;
      spec.taken.push(box);
      return chart.note(fr, { x: spec.x, y: spec.y, dx: option.dx, dy: option.dy, lines: spec.lines, anchor: option.anchor, className: spec.className });
    }
    return null;
  }

  function drawScene() {
    const width = plotEl.clientWidth;
    const height = plotEl.clientHeight;
    if (!width || !height || !result) return;
    const sim = result.sim;
    const narrow = width < sceneLayout.narrowBelow;
    const compact = height < sceneLayout.compactBelow;
    const margin = compact ? sceneLayout.marginCompact : narrow ? sceneLayout.marginNarrow : sceneLayout.margin;
    const fr = chart.frame(plotEl, { height, margin });
    const { plot } = fr;
    const gap = compact ? 0 : narrow ? sceneLayout.gapNarrow : sceneLayout.gap;
    const drowsyHeight = compact ? 0 : clamp(Math.round(plot.height * sceneLayout.drowsyShare), sceneLayout.drowsyMin, sceneLayout.drowsyMax);
    const main = { top: plot.top, bottom: plot.bottom - drowsyHeight - gap };
    const low = { top: plot.bottom - drowsyHeight, bottom: plot.bottom };
    const from = viewStart;
    const to = viewStart + state.windowHours;
    const x = chart.scale(from, to, plot.left, plot.right);
    const yA = chart.scale(0, 1, main.bottom, main.top);
    const yD = drowsyScale(low.top, low.bottom);
    const slice = visibleSlice(sim, from, to);
    const inView = (hour) => hour >= from - 1e-9 && hour <= to + 1e-9;
    scene = { x, plot, main, low, from, to, narrow, compact };
    plotEl.dataset.compact = String(compact);
    // 판독(깃발)과 지우기 단추는 SVG 밖의 HTML이다. 그림 위 여백의 높이를 알려 줘야 같은 자리에 앉는다.
    frameEl.style.setProperty("--sp-top", plot.top + "px");

    // 색이 바닥으로 갈수록 옅어지는 면: 높이 쌓일수록 진해 보여 "쌓인 양"이 부피로 읽힌다.
    const defs = fr.add("defs");
    const fill = create("linearGradient", { id: "sp-g-adenosine", gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: main.top, y2: main.bottom });
    fill.append(create("stop", { offset: 0, class: "sp-stop-a1" }), create("stop", { offset: 1, class: "sp-stop-a0" }));
    const clipMain = create("clipPath", { id: "sp-clip-main" });
    clipMain.append(create("rect", { x: plot.left, y: main.top - 4, width: plot.width, height: main.bottom - main.top + 4 }));
    const clipLow = create("clipPath", { id: "sp-clip-low" });
    clipLow.append(create("rect", { x: plot.left, y: low.top - 4, width: plot.width, height: low.bottom - low.top + 5 }));
    defs.append(fill, clipMain, clipLow);

    // 축과 격자. 세로 눈금은 고정이다.
    chart.axisY(fr, { scale: yA, ticks: narrow || compact ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1], format: (value) => Math.round(value * 100) + "%" });
    const axisD = fr.layer("sp-axis-drowsy");
    const drowsyTicks = compact ? [] : drowsyHeight < sceneLayout.drowsyFewTicksBelow ? [0, drowsyAxis.mid, drowsyAxis.max]
      : drowsyAxis.ticks.concat(drowsyHeight >= 96 ? [drowsyAxis.deepTick] : []);
    drowsyTicks.forEach((value) => {
      const py = yD(value);
      axisD.append(
        // 100 = 잠드는 선, 0 = 깨는 선. 위 칸의 두 점선과 같은 생김새(긴 점선 · 짧은 점선)로 긋는다
        create("line", { class: value === 100 ? "sp-ref sp-ref--sleep" : value === 0 ? "sp-ref sp-ref--wake" : "c-grid", x1: plot.left, x2: plot.right, y1: py, y2: py }),
        create("text", { class: "c-num", x: plot.left - 8, y: py + 4, "text-anchor": "end" }, String(value))
      );
    });
    if (!compact) axisD.append(create("text", { class: "sp-panel-name", x: plot.left, y: low.top - 9 }, "졸림 지수"));
    if (!narrow && !compact) {
      axisD.append(create("text", { class: "c-quiet", x: plot.left + 62, y: low.top - 9 }, "100 = 잠드는 선 · 0 = 깨는 선"));
    }

    const every = tickStep(state.windowHours, narrow);
    // 간격이 반나절 이상이면 눈금의 기준을 축의 처음(아침 7시)이 아니라 정오에 둔다. 하루 간격이면 날마다 정오에 하나씩 찍혀,
    // 그 밑의 밤 선(22~06시) · 자정 선과 번갈아 놓인다.
    const tickBase = every >= sceneLayout.tickNoonFrom ? (12 - model.dayStart + 24) % 24 % every : 0;
    const ticks = [];
    for (let hour = Math.ceil((from - tickBase) / every - 1e-9) * every + tickBase; hour <= to + 1e-9; hour += every) {
      // 낮은 그림에는 날짜 줄이 없다. 하루 간격의 눈금이 전부 "12시"면 며칠째인지 알 길이 없으므로 그때는 날짜를 적는다.
      ticks.push({ value: hour, label: compact && every >= 24 ? splitClock(hour).day + "일차" : formatHour(model.dayStart + hour) });
    }
    chart.axisX(fr, { scale: x, ticks });
    // 밤(22~06시)은 축 바로 아래의 굵은 선으로만 적는다. 그림 안을 칠하면 잠든 띠와 겹쳐 둘 다 흐려진다.
    const timeMarks = fr.layer("sp-time-marks");
    for (let start = night.from - model.dayStart - 24; start < to; start += 24) {
      const a = Math.max(start, from);
      const b = Math.min(start + ((night.to - night.from + 24) % 24), to);
      if (b > a) timeMarks.append(create("line", { class: "sp-night", x1: x(a), x2: x(b), y1: plot.bottom + 2.5, y2: plot.bottom + 2.5 }));
    }
    // 자정마다 세로선과 "n일차". 날짜가 넘어가는 자리를 곡선 뒤에 조용히 깔아 둔다.
    const firstDay = splitClock(from).day;
    // 여러 날을 한 화면에 넣으면 하루의 폭이 이름 한 칸보다 좁아진다. 그때는 이름만 하루씩 건너 적는다(자정 선은 다 긋는다).
    const dayEvery = Math.max(1, Math.ceil(sceneLayout.dayLabelMin / (x(24) - x(0))));
    const dayLabels = [{ px: plot.left, text: firstDay + "일차", anchor: "start", day: firstDay }];
    for (let hour = 24 - model.dayStart; hour < to; hour += 24) {
      if (hour <= from + 1e-9) continue;
      const px = x(hour);
      timeMarks.append(create("line", { class: "sp-midnight", x1: px, x2: px, y1: main.top, y2: plot.bottom }));
      const day = splitClock(hour + 0.01).day;
      dayLabels.push({ px, text: day + "일차", anchor: px > plot.right - 44 ? "end" : "start", day });
    }
    dayLabels.forEach((label, at) => {
      const next = dayLabels[at + 1];
      // 낮은 그림에는 날짜 줄을 둘 자리가 없다(날짜는 '지금' 판독이 적는다).
      if (compact) return;
      // 첫 이름(창의 왼쪽 끝)은 다음 자정이 바짝 붙어 있으면 적지 않는다.
      if (at === 0 && next && next.px - label.px < 52) return;
      if (at > 0 && (label.day - firstDay) % dayEvery !== 0) return;
      timeMarks.append(create("text", { class: "sp-day", x: label.px + (at === 0 ? 0 : label.anchor === "end" ? -5 : 5), y: plot.bottom + 36, "text-anchor": label.anchor }, label.text));
    });

    // 잠든 구간: 두 칸을 꿰는 밝은 띠 + 위쪽의 선. 길이와 시각을 띠 위쪽에 적는다.
    const taken = [];
    pinSpots.clear();
    const bands = fr.layer("sp-bands");
    sim.windows.forEach((item) => {
      if (item.end <= from || item.start >= to) return;
      const left = x(Math.max(item.start, from));
      const right = x(Math.min(item.end, to));
      const forced = item.reason === "forced";
      const g = create("g", { class: "sp-asleep" + (forced ? " sp-asleep--forced" : "") + (forced && item.forcedId === selectedNap ? " is-selected" : "") });
      g.append(
        create("rect", { class: "sp-asleep__fill", x: left, y: main.top, width: Math.max(1, right - left), height: plot.bottom - main.top }),
        create("line", { class: "sp-asleep__cap", x1: left, x2: right, y1: main.top, y2: main.top })
      );
      const span = right - left;
      const length = (forced ? "강제 " : "") + formatDuration(item.end - item.start) + (item.open ? " 넘게" : "");
      const times = clockText(item.start) + " → " + (item.open ? "…" : clockText(item.end));
      const centre = (left + right) / 2;
      if (span >= Math.max(sceneLayout.bandLabelMin, roughWidth(length) * 0.92 + 10)) {
        g.append(create("text", { class: "c-strong c-halo", x: centre, y: main.top + 18, "text-anchor": "middle" }, length));
        const wide = span >= sceneLayout.bandTimesMin && !narrow && !compact;
        if (wide) g.append(create("text", { class: "c-num c-halo", x: centre, y: main.top + 34, "text-anchor": "middle" }, times));
        // 강제수면은 글자 바로 밑에 지우기 단추가 앉는다(placeNapPins). 주석이 그 자리를 덮지 않게 함께 잡아 둔다.
        taken.push({ x: left, y: main.top, width: span, height: (wide ? 40 : 24) + (forced ? sceneLayout.pinDrop : 0) });
        if (forced) pinSpots.set(item.forcedId, { x: centre, y: main.top + (wide ? 40 : 24) + sceneLayout.pinDrop / 2 });
      } else if (forced) {
        pinSpots.set(item.forcedId, { x: centre, y: main.top + sceneLayout.pinDrop / 2 + 4 });
      }
      bands.append(g);
    });
    if (napPreview) {
      const left = x(clamp(napPreview.start, from, to));
      const right = x(clamp(napPreview.end, from, to));
      bands.append(
        create("rect", { class: "sp-preview", x: left, y: main.top, width: Math.max(1, right - left), height: plot.bottom - main.top }),
        create("text", { class: "c-strong c-halo", x: (left + right) / 2, y: main.top + 18, "text-anchor": "middle" }, napPreview.end - napPreview.start >= napGrid ? clockText(napPreview.start) + " → " + clockText(napPreview.end) : "30분부터")
      );
    }

    // 위 칸: 문턱 사이의 띠 → 아데노신 면 → 넘친 몫 → 직전 곡선 → 문턱 → 각성 신호 → 아데노신 선
    const upper = fr.add("g", { class: "sp-upper", "clip-path": "url(#sp-clip-main)" });
    const sClock = create("g", { class: "sp-s sp-s--clock" });
    const sThreshold = create("g", { class: "sp-s sp-s--threshold" });
    const sAdenosine = create("g", { class: "sp-s sp-s--adenosine" });
    sThreshold.append(create("path", { class: "sp-corridor", d: areaBetween(slice, (p) => p.onsetLine, (p) => p.wakeLine, x, yA) }));
    sAdenosine.append(
      create("path", { class: "sp-a-area", fill: "url(#sp-g-adenosine)", d: chart.area(slice.map((p) => [x(p.t), yA(p.a)]), yA(0)) }),
      create("path", { class: "sp-over", d: areaBetween(slice, (p) => p.a, (p) => p.onsetLine, x, yA) })
    );
    const previous = ghost.previous && ghost.previous.days === state.days ? ghost.previous.sim : null;
    const ghosts = create("g", { class: "sp-ghosts" });
    if (previous) {
      const old = visibleSlice(previous, from, to);
      ghosts.append(
        create("path", { class: "c-ghost", style: "--tone: var(--d-clock)", d: pathOf(old, (p) => p.c, x, yA) }),
        create("path", { class: "c-ghost", style: "--tone: var(--d-adenosine)", d: pathOf(old, (p) => p.a, x, yA) })
      );
    }
    sThreshold.append(create("path", { class: "sp-wakeline", d: pathOf(slice, (p) => p.wakeLine, x, yA) }));
    // 잠드는 선은 높이가 0이면 각성 신호와 포개진다. 떨어져 나왔을 때만 따로 긋는다.
    if (state.onset !== 0) sThreshold.append(create("path", { class: "sp-sleepline", d: pathOf(slice, (p) => p.onsetLine, x, yA) }));
    sClock.append(create("path", { class: "c-line", style: "--tone: var(--d-clock)", d: pathOf(slice, (p) => p.c, x, yA) }));
    const aLine = create("path", { class: "c-line sp-a-line", style: "--tone: var(--d-adenosine)", d: pathOf(slice, (p) => p.a, x, yA) });
    upper.append(sThreshold, sAdenosine, ghosts, sClock, aLine);

    // 아래 칸: 졸림 지수. 100을 넘은 몫(잠들어야 할 만큼 졸린 몫)을 옅게 칠한다.
    if (!compact) {
      const lower = fr.add("g", { class: "sp-s sp-s--drowsy", "clip-path": "url(#sp-clip-low)" });
      lower.append(create("path", { class: "sp-d-over", d: areaBetween(slice, (p) => p.drowsy, () => drowsyAxis.mid, x, yD) }));
      if (previous) lower.append(create("path", { class: "c-ghost", style: "--tone: var(--d-pressure)", d: pathOf(visibleSlice(previous, from, to), (p) => p.drowsy, x, yD) }));
      lower.append(create("path", { class: "c-line", style: "--tone: var(--d-pressure)", d: pathOf(slice, (p) => p.drowsy, x, yD) }));
      // 눈금(−350~500)은 움직이지 않으므로, 그 밖으로 나간 값은 가장자리에 붙어 그려진다(밤샘 + 문턱을 좁힌 조합 등).
      // 붙은 선이 진짜 높이처럼 읽히지 않도록, 눈금을 벗어났다는 것과 실제 극값을 그 가장자리에 적는다.
      const seen = slice.filter((p) => p.t >= from && p.t <= to);
      const highest = Math.max(...seen.map((p) => p.drowsy));
      const lowest = Math.min(...seen.map((p) => p.drowsy));
      const off = fr.layer("sp-off");
      if (highest > drowsyAxis.max) off.append(create("text", { class: "c-halo", x: plot.right - 4, y: low.top + 14, "text-anchor": "end" }, "눈금 밖 · 최고 " + Math.round(highest)));
      if (lowest < drowsyAxis.min) off.append(create("text", { class: "c-halo", x: plot.right - 4, y: low.bottom - 7, "text-anchor": "end" }, "눈금 밖 · 최저 " + Math.round(lowest)));
    }

    const nowPx = x(clamp(state.now, from, to));
    const here = pointAt(sim, state.now);
    // 선은 주석 글자보다 먼저 그린다. 선이 글자 위를 지나가면 시각의 숫자가 갈라져 읽힌다.
    // '지금': 세로선 + 세 곡선 위의 점. 값은 전부 선 꼭대기의 판독(HTML) 한곳에 적는다.
    // 점 곁에 값을 적으면 두 곡선이 만나는 자리(이 그림의 주인공)를 글자가 덮는다.
    const now = chart.nowLine(fr, { grip: true, at: nowPx });
    now.node.classList.add("sp-nowline");
    now.node.append(
      create("circle", { class: "c-dot", style: "--tone: var(--d-clock)", cx: 0, cy: yA(here.c), r: 4 }),
      create("circle", { class: "c-dot", style: "--tone: var(--d-adenosine)", cx: 0, cy: yA(here.a), r: 4 })
    );
    if (!compact) now.node.append(create("circle", { class: "c-dot", style: "--tone: var(--d-pressure)", cx: 0, cy: yD(here.drowsy), r: 4 }));

    // 만나는 자리: 잠드는 점과 깨는 점에 고리를 찍는다. '지금'에 가장 가까운 한 쌍에는 명조 주석을 단다.
    const marks = fr.layer("sp-marks");
    const starts = sim.windows.filter((item) => inView(item.start) && item.start > from + 1e-6);
    const ends = sim.windows.filter((item) => !item.open && inView(item.end) && item.end < to - 1e-6);
    // 주석은 '지금'에 가장 가까운 한 쌍에만 단다. 저절로 든 잠이 보이면 그쪽이 먼저다(강제수면은 사람이 정한 자리라 덜 궁금하다).
    const nearest = (list, key) => {
      const autos = list.filter((item) => item.reason === "auto");
      return (autos.length ? autos : list).reduce((best, item) => (best === null || Math.abs(item[key] - state.now) < Math.abs(best[key] - state.now) ? item : best), null);
    };
    const noteStart = nearest(starts, "start");
    const noteEnd = nearest(ends, "end");
    starts.forEach((item) => {
      const cx = x(item.start);
      const cy = yA(pointAt(sim, item.start).a);
      // 이 그림의 주인공: 초록이 잠드는 선을 뚫는 자리. 가장 가까운 하나에만 빛을 두른다.
      if (item === noteStart) marks.append(create("circle", { class: "sp-cross__glow", cx, cy, r: 15 }));
      marks.append(create("circle", { class: "sp-cross" + (item === noteStart ? " sp-cross--lead" : ""), cx, cy, r: item === noteStart ? 5.5 : 4 }));
    });
    ends.forEach((item) => marks.append(create("circle", { class: "sp-cross sp-cross--wake", cx: x(item.end), cy: yA(pointAt(sim, item.end).a), r: item === noteEnd ? 4.5 : 3.5 })));

    const curves = [(hour) => pointAt(sim, hour).a, (hour) => pointAt(sim, hour).c, (hour) => pointAt(sim, hour).wakeLine];
    const bounds = { left: plot.left + 2, right: plot.right - 2, top: main.top + 2, bottom: main.bottom - 2 };
    if (noteStart) {
      const forced = noteStart.reason === "forced";
      const text = (forced ? "여기서 재웁니다" : "여기서 잠듭니다");
      const lines = narrow ? [text, clockText(noteStart.start)] : [text + " · " + clockText(noteStart.start)];
      placeNote(marks, {
        x: x(noteStart.start), y: yA(pointAt(sim, noteStart.start).a), lines, className: "sp-note--onset", bounds, taken, curves, xScale: x, yScale: yA,
        options: [
          { dx: -26, dy: -46, anchor: "end" }, { dx: -26, dy: -70, anchor: "end" }, { dx: -48, dy: -28, anchor: "end" }, { dx: -26, dy: -96, anchor: "end" },
          { dx: -30, dy: 44, anchor: "end" }, { dx: 26, dy: -60, anchor: "start" }, { dx: 30, dy: 50, anchor: "start" }, { dx: -30, dy: 70, anchor: "end" },
        ],
      });
    }
    if (noteEnd) {
      const forced = noteEnd.reason === "forced";
      const text = forced ? "여기서 깨웁니다" : "여기서 깹니다";
      const lines = narrow ? [text, clockText(noteEnd.end)] : [text + " · " + clockText(noteEnd.end)];
      placeNote(marks, {
        x: x(noteEnd.end), y: yA(pointAt(sim, noteEnd.end).a), lines, className: "sp-note--wake", bounds, taken, curves, xScale: x, yScale: yA,
        options: [
          { dx: 24, dy: 30, anchor: "start" }, { dx: -24, dy: 30, anchor: "end" }, { dx: 24, dy: -34, anchor: "start" }, { dx: -24, dy: -34, anchor: "end" },
          { dx: 26, dy: -78, anchor: "start" }, { dx: -26, dy: -78, anchor: "end" }, { dx: 26, dy: -104, anchor: "start" }, { dx: -26, dy: -104, anchor: "end" },
          { dx: 26, dy: -136, anchor: "start" }, { dx: -26, dy: -136, anchor: "end" }, { dx: 30, dy: -170, anchor: "start" }, { dx: -30, dy: -170, anchor: "end" },
        ],
      });
    }
    // 밤샘: 잠든 구간이 하나도 없으면, 졸림이 꺾여 내려가기 시작하는 자리를 짚는다.
    if (!sim.windows.length && !compact) {
      let peakAt = null;
      for (let at = 1; at < slice.length - 1; at += 1) {
        if (slice[at].drowsy > slice[at - 1].drowsy && slice[at].drowsy >= slice[at + 1].drowsy && slice[at].drowsy > drowsyAxis.mid && inView(slice[at].t)) { peakAt = slice[at]; break; }
      }
      if (peakAt) {
        placeNote(marks, {
          x: x(peakAt.t), y: yD(peakAt.drowsy), lines: narrow ? ["여기서부터", "내려갑니다"] : ["졸림은 여기서부터 내려갑니다 · " + clockText(peakAt.t)], className: "sp-note--dip",
          bounds: { left: plot.left + 2, right: plot.right - 2, top: main.bottom - 60, bottom: low.bottom }, taken, curves: [(hour) => pointAt(sim, hour).drowsy], xScale: x, yScale: yD,
          options: [{ dx: 22, dy: -30, anchor: "start" }, { dx: -22, dy: -30, anchor: "end" }, { dx: 26, dy: 34, anchor: "start" }, { dx: -26, dy: 34, anchor: "end" }, { dx: 22, dy: -44, anchor: "start" }],
        });
      }
    }
  }

  // '지금' 선에 붙은 판독. 글자 길이가 바뀌어도 그림을 밀지 않도록 그림 위에 띄워 두고 선을 따라 옮긴다.
  function paintNow() {
    if (!scene || !result) return;
    const read = readAt(result.sim, state.now);
    const set = (name, text) => { const node = nowEl.querySelector('[data-now="' + name + '"]'); if (node.textContent !== text) node.textContent = text; };
    set("when", read.when);
    set("state", read.stateText);
    set("adenosine", read.adenosineText);
    set("signal", read.signalText);
    set("drowsy", read.drowsyText);
    set("next-label", read.nextLabel);
    set("next", read.nextText);
    nowEl.dataset.asleep = String(read.sleeping);
    const px = scene.x(clamp(state.now, scene.from, scene.to));
    // 판독은 선의 꼭대기에서 오른쪽으로 뻗는다. 글자 길이가 달라져도 글머리는 선에 붙어 있다.
    // 오른쪽 끝에서는 그림 밖으로 나가지 않을 만큼만 왼쪽으로 물린다.
    // 오른쪽 위에는 확대 · 축소 단추가 있다(넓은 화면). 판독은 그 앞에서 멈춘다.
    const rightEdge = zoomEl.offsetWidth ? zoomEl.offsetLeft - sceneLayout.zoomGap : frameEl.clientWidth - 2;
    nowEl.style.left = clamp(px - sceneLayout.flagLead, 2, Math.max(2, rightEdge - nowEl.offsetWidth)).toFixed(1) + "px";
    plotEl.setAttribute("aria-valuemin", "0");
    plotEl.setAttribute("aria-valuemax", String(totalHours()));
    plotEl.setAttribute("aria-valuenow", String(Math.round(state.now * 100) / 100));
    plotEl.setAttribute("aria-valuetext", read.sentence);
  }

  // 강제수면 구간마다 지우기 단추를 얹는다. 구간 어디를 눌러도 고를 수 있고, 지우기는 이 단추(또는 Delete)다.
  function placeNapPins() {
    if (!scene) return;
    const visible = state.naps.filter((nap) => pinSpots.has(nap.id));
    const pins = visible.map((nap) => {
      const spot = pinSpots.get(nap.id);
      const label = dayClockText(nap.start) + "부터 " + clockText(nap.end) + "까지의 강제수면 지우기";
      const button = el("button", { class: "sp-nap-pin" + (nap.id === selectedNap ? " is-selected" : ""), type: "button", "data-nap": nap.id, "aria-label": label, title: "이 강제수면 지우기" }, [el("span", { class: "sp-nap-pin__x", "aria-hidden": "true" })]);
      button.style.left = spot.x.toFixed(1) + "px";
      button.style.top = spot.y.toFixed(1) + "px";
      button.addEventListener("click", () => removeNap(nap.id));
      return button;
    });
    const active = document.activeElement && napPinsEl.contains(document.activeElement) ? document.activeElement.dataset.nap : null;
    napPinsEl.replaceChildren(...pins);
    if (active) { const again = napPinsEl.querySelector('[data-nap="' + active + '"]'); if (again) again.focus(); }
  }

  // ── 그리기: 재생 막대의 눈금자(전체 기간) ──
  function drawRuler() {
    const width = rulerMapEl.clientWidth;
    if (!width || !result) return;
    const total = totalHours();
    const svg = create("svg", { width, height: rulerLayout.height, viewBox: "0 0 " + width + " " + rulerLayout.height, "aria-hidden": "true", focusable: "false" });
    // 손잡이는 반지름만큼 안쪽에서 움직인다. 눈금자도 같은 만큼 들여야 손잡이와 시각이 맞는다.
    const x = chart.scale(0, total, rulerLayout.inset, width - rulerLayout.inset);
    const y = rulerLayout.track;
    svg.append(create("rect", { class: "sp-ruler__window", x: x(viewStart), y: y - 11, width: Math.max(2, x(viewStart + state.windowHours) - x(viewStart)), height: 22, rx: 2 }));
    result.sim.windows.forEach((item) => {
      const a = x(item.start);
      const b = x(Math.min(item.end, total));
      svg.append(create("rect", { class: "sp-ruler__sleep" + (item.reason === "forced" ? " sp-ruler__sleep--forced" : ""), x: a, y: y + 4, width: Math.max(1.5, b - a), height: 4 }));
    });
    const perDay = (x(24) - x(0));
    const skip = perDay < rulerLayout.labelMin ? 2 : 1;
    for (let day = 1; day <= state.days + 1; day += 1) {
      // 날짜는 자정에 넘어간다. 1일차의 표시는 아침 7시(축의 처음)에 둔다.
      const hour = day === 1 ? 0 : (day - 1) * 24 - model.dayStart;
      if (hour > total + 1e-9) break;
      svg.append(create("line", { class: "sp-ruler__tick", x1: x(hour), x2: x(hour), y1: y + 11, y2: y + 16 }));
      if ((day - 1) % skip === 0 && x(hour) < width - 30) svg.append(create("text", { class: "sp-ruler__day", x: x(hour) + (day === 1 ? 0 : 3), y: y + 28 }, day + "일차"));
    }
    rulerMapEl.replaceChildren(svg);
  }

  // ── 그리기: 날마다의 잠(여러 날 한눈에) ──
  // 한 줄 = 낮 12시부터 다음 날 낮 12시까지. 밤잠이 줄 한가운데에 놓여, 날마다 얼마나 밀리는지가 막대의 기울기로 보인다.
  const rowOf = (hour) => Math.floor((hour + model.dayStart - daysLayout.axisFrom) / 24) + 1;
  const axisHour = (hour) => ((((hour + model.dayStart - daysLayout.axisFrom) % 24) + 24) % 24) + daysLayout.axisFrom;
  function drawDays() {
    if (!result || !daysEl.clientWidth) return;
    const sim = result.sim;
    const narrow = daysEl.clientWidth < daysLayout.narrowBelow;
    const margin = narrow ? daysLayout.marginNarrow : daysLayout.margin;
    // 첫날 아침(07~12시)은 첫 줄보다 앞이다. 그때 잠든 일이 있을 때만 줄을 하나 더 둔다.
    const firstRow = sim.windows.some((item) => rowOf(item.start) < 1) ? 0 : 1;
    const lastRow = state.days;
    const rows = lastRow - firstRow + 1;
    const edge = margin.top + margin.bottom;
    dayRow = Math.floor((WWS.pageFill(daysEl, edge + rows * daysLayout.rowHeight, edge + rows * daysLayout.rowMax) - edge) / rows);
    dayInset = Math.max(daysLayout.barInset, Math.round((dayRow - daysLayout.barMax) / 2));
    const fr = chart.frame(daysEl, { height: edge + rows * dayRow, margin });
    const { plot } = fr;
    const x = chart.scale(daysLayout.axisFrom, daysLayout.axisFrom + 24, plot.left, plot.right);
    const rowTop = (row) => plot.top + (row - firstRow) * dayRow;

    const back = fr.layer("sp-days-back");
    const nightFrom = night.from;
    const nightTo = night.to + 24;
    back.append(create("rect", { class: "c-band--night", x: x(nightFrom), y: plot.top, width: x(nightTo) - x(nightFrom), height: plot.height }));
    for (let row = firstRow; row <= lastRow + 1; row += 1) {
      const y = rowTop(row);
      back.append(create("line", { class: row === lastRow + 1 ? "c-axis" : "c-grid", x1: plot.left, x2: plot.right, y1: y, y2: y }));
      if (row <= lastRow) back.append(create("text", { class: "c-num", x: plot.left - 10, y: y + dayRow / 2 + 4, "text-anchor": "end" }, row === 0 ? "첫 아침" : row + "일차"));
    }
    [12, 18, 24, 30, 36].forEach((hour) => {
      const px = x(hour);
      back.append(
        create("line", { class: hour === 24 ? "sp-midnight" : "c-grid", x1: px, x2: px, y1: plot.top, y2: plot.bottom }),
        create("text", { class: "c-num", x: px, y: plot.bottom + 18, "text-anchor": hour === 36 ? "end" : hour === 12 ? "start" : "middle" }, hour === 24 ? "자정" : hour === 12 || hour === 36 ? "낮 12시" : formatHour(hour))
      );
    });

    // 평균 취침 · 기상: 회색 점선(비교 기준). 이름표가 서로 닿으면 바깥쪽으로 벌린다.
    const marks = fr.layer("sp-days-mean");
    const onAxis = (clock) => (clock < daysLayout.axisFrom ? clock + 24 : clock);
    const means = [];
    if (result.summary.bedClock !== null) means.push({ px: x(onAxis(result.summary.bedClock)), text: (narrow ? "취침 " : "평균 취침 ") + result.summary.bedText });
    if (result.summary.wakeClock !== null) means.push({ px: x(onAxis(result.summary.wakeClock)), text: (narrow ? "기상 " : "평균 기상 ") + result.summary.wakeText });
    means.sort((a, b) => a.px - b.px);
    const close = means.length === 2 && means[1].px - means[0].px < (narrow ? 84 : daysLayout.meanLabelGap);
    means.forEach((mean, at) => {
      let anchor = close ? (at === 0 ? "end" : "start") : "middle";
      // 가장자리에서는 글자가 그림 밖으로 나가지 않게 안쪽으로 돌린다.
      if (mean.px - plot.left < 60) anchor = "start";
      if (plot.right - mean.px < 60) anchor = "end";
      marks.append(
        create("line", { class: "c-base", x1: mean.px, x2: mean.px, y1: plot.top - 6, y2: plot.bottom }),
        create("text", { class: "sp-mean c-halo", x: mean.px + (anchor === "start" ? 6 : anchor === "end" ? -6 : 0), y: plot.top - 12, "text-anchor": anchor }, mean.text)
      );
    });

    // 막대: 줄의 경계(낮 12시)를 넘는 잠은 두 줄에 나눠 그린다.
    const bars = fr.layer("sp-days-bars");
    const pieces = [];
    sim.windows.forEach((item, index) => {
      const end = Math.min(item.end, sim.simHours);
      let a = item.start;
      while (a < end - 1e-9) {
        const row = rowOf(a + 1e-9);
        const rowEnd = (row - 1) * 24 + daysLayout.axisFrom - model.dayStart + 24;
        const b = Math.min(end, rowEnd);
        if (row >= firstRow && row <= lastRow) {
          const left = x(axisHour(a + 1e-9));
          const right = b >= rowEnd - 1e-9 ? plot.right : x(axisHour(b));
          const rect = create("rect", { class: "sp-bar" + (item.reason === "forced" ? " sp-bar--forced" : ""), x: left, y: rowTop(row) + dayInset, width: Math.max(2, right - left), height: dayRow - dayInset * 2, rx: 2, "data-window": index });
          bars.append(rect);
          pieces.push({ index, row, left, right, top: rowTop(row), node: rect });
        }
        a = b;
      }
    });
    // 처음과 마지막 잠에만 시각을 적는다. 모든 막대에 적으면 숫자가 그림을 덮는다(나머지는 올려서 읽거나 표로 본다).
    const labelled = [pieces[0], pieces[pieces.length - 1]].filter((piece, at, list) => piece && list.indexOf(piece) === at);
    const timeLabels = [];
    const addTime = (px, row, top, anchor, text) => {
      const node = create("text", { class: "c-num c-halo", x: px, y: top + dayRow / 2 + 4, "text-anchor": anchor }, text);
      bars.append(node);
      // '지금' 점이 이 글자 위로 오면 글자를 잠깐 감춘다(placeDaysNow). 글자의 자리를 적어 둔다.
      timeLabels.push({ node, row, left: anchor === "end" ? px - daysLayout.timeLabelWidth : px, right: anchor === "end" ? px : px + daysLayout.timeLabelWidth });
    };
    labelled.forEach((piece) => {
      const item = sim.windows[piece.index];
      if (piece.left - plot.left > 48) addTime(piece.left - 6, piece.row, piece.top, "end", clockText(item.start));
      if (plot.right - piece.right > 48 && !item.open && rowOf(item.end - 1e-9) === piece.row) addTime(piece.right + 6, piece.row, piece.top, "start", clockText(item.end));
    });
    const nowDot = create("circle", { class: "sp-days-now", r: 4 });
    fr.svg.append(nowDot);
    daysGeo = { x, plot, rowTop, firstRow, lastRow, pieces, nowDot, timeLabels };
    placeDaysNow();
    daysRead.refresh();
  }
  function placeDaysNow() {
    if (!daysGeo) return;
    const row = clamp(rowOf(state.now + 1e-9), daysGeo.firstRow, daysGeo.lastRow);
    const visible = rowOf(state.now + 1e-9) >= daysGeo.firstRow && rowOf(state.now + 1e-9) <= daysGeo.lastRow;
    daysGeo.nowDot.setAttribute("cx", daysGeo.x(axisHour(state.now + 1e-9)).toFixed(1));
    daysGeo.nowDot.setAttribute("cy", (daysGeo.rowTop(row) + dayRow / 2).toFixed(1));
    daysGeo.nowDot.style.display = visible ? "" : "none";
    const px = daysGeo.x(axisHour(state.now + 1e-9));
    daysGeo.timeLabels.forEach((label) => {
      const covered = visible && label.row === row && px > label.left - 8 && px < label.right + 8;
      label.node.style.visibility = covered ? "hidden" : "";
    });
  }

  // 날마다의 잠 값 읽기: 막대에 올리거나, 방향키로 잠든 구간을 하나씩 옮긴다(슬라이더 역할).
  const daysTip = chart.tip(daysEl);
  const daysRead = (() => {
    let at = null;
    const sentence = (item, index) => (index + 1) + "번째 잠, " + dayClockText(item.start) + "부터 " + (item.open ? "기간이 끝날 때까지" : dayClockText(item.end) + "까지") + ", " + formatDuration(item.end - item.start) + ", " + (item.reason === "forced" ? "강제수면" : "저절로 든 잠");
    function paint() {
      const list = result ? result.sim.windows : [];
      daysEl.setAttribute("aria-valuemin", "1");
      daysEl.setAttribute("aria-valuemax", String(Math.max(1, list.length)));
      if (daysGeo) daysGeo.pieces.forEach((piece) => piece.node.classList.toggle("is-read", piece.index === at));
      if (at === null || !list[at] || !daysGeo) {
        daysTip.hide();
        daysEl.setAttribute("aria-valuenow", "1");
        daysEl.setAttribute("aria-valuetext", list.length ? "닫힘. 좌우 방향키로 잠든 구간을 읽습니다." : "잠든 구간이 없습니다.");
        return;
      }
      const item = list[at];
      const piece = daysGeo.pieces.find((entry) => entry.index === at);
      daysEl.setAttribute("aria-valuenow", String(at + 1));
      daysEl.setAttribute("aria-valuetext", sentence(item, at));
      if (!piece) { daysTip.hide(); return; }
      daysTip.show((piece.left + piece.right) / 2, piece.top + dayRow + 4, dayClockText(item.start) + " → " + (item.open ? "기간 끝" : dayClockText(item.end)), [
        { key: "band", tone: "var(--moon)", name: "잔 시간", value: formatDuration(item.end - item.start) + (item.open ? " 넘게" : "") },
        { key: "dot", tone: "var(--text-3)", name: "종류", value: item.reason === "forced" ? "강제수면" : "저절로 든 잠", text: true },
        { key: "dot", tone: "var(--d-adenosine)", name: "깰 때 아데노신", value: item.open ? blank : percentText(item.residual) },
      ]);
    }
    const set = (next) => { at = next; paint(); };
    daysEl.tabIndex = 0;
    daysEl.setAttribute("role", "slider");
    daysEl.setAttribute("aria-orientation", "horizontal");
    daysEl.addEventListener("pointermove", (event) => {
      if (!daysGeo) return;
      const box = daysEl.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const hit = daysGeo.pieces.find((piece) => py >= piece.top && py < piece.top + dayRow && px >= piece.left - daysLayout.hitPx && px <= piece.right + daysLayout.hitPx);
      set(hit ? hit.index : null);
    });
    daysEl.addEventListener("pointerleave", (event) => { if (event.pointerType !== "touch" && document.activeElement !== daysEl) set(null); });
    daysEl.addEventListener("keydown", (event) => {
      const count = result ? result.sim.windows.length : 0;
      if (!count) return;
      const base = at === null ? 0 : at;
      let next;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = at === null ? 0 : base + 1;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = base - 1;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = count - 1;
      else if (event.key === "Escape") { set(null); return; }
      else return;
      event.preventDefault();
      set(clamp(next, 0, count - 1));
    });
    daysEl.addEventListener("focus", () => { if (at === null && result && result.sim.windows.length && daysEl.matches(":focus-visible")) set(0); });
    daysEl.addEventListener("blur", () => set(null));
    return { refresh() { if (at !== null && (!result || !result.sim.windows[at])) at = null; paint(); } };
  })();

  // ── 숫자 · 문장 · 목록 ──
  function renderSummary() {
    const now = result.summary;
    setOut("bed", now.bedText);
    setOut("length", now.lengthText);
    setOut("count", now.countText);
    setOut("wake", now.wakeText);
    setOut("residual", now.residualText);
    setOut("peak", now.peakText);
    const was = ghost.previous ? ghost.previous.summary : null;
    // 시각과 길이는 뺄셈보다 "23:14 → 01:52"로 적는 편이 읽힌다(from/to를 비우면 showDelta가 그렇게 적는다).
    showDelta(deltas("bed"), was ? { from: null, to: null, fromText: was.bedText, toText: now.bedText } : null);
    showDelta(deltas("length"), was ? { from: null, to: null, fromText: was.lengthText, toText: now.lengthText } : null);
    showDelta(deltas("residual"), was ? {
      from: was.residual === null ? null : was.residual * 100, to: now.residual === null ? null : now.residual * 100, unit: "%p", fromText: was.residualText, toText: now.residualText,
    } : null);
    legendGhostEl.hidden = !(ghost.previous && ghost.previous.days === state.days);
  }
  function renderStatus() {
    const text = statusFor(result, state);
    const main = statusEl.querySelector('[data-status="main"]');
    const hint = statusEl.querySelector('[data-status="hint"]');
    if (main.textContent !== text.main) { main.textContent = text.main; flash(statusEl, "is-fresh"); }
    if (hint.textContent !== text.hint) hint.textContent = text.hint;
  }
  function renderNaps() {
    napCountEl.textContent = state.naps.length ? "강제수면 " + state.naps.length + "개" : "강제수면 없음";
    napListEl.replaceChildren(...state.naps.map((nap) => {
      const range = dayClockText(nap.start) + " ~ " + (splitClock(nap.end).day === splitClock(nap.start).day ? clockText(nap.end) : dayClockText(nap.end));
      const button = el("button", { class: "chip sp-force__del", type: "button", "aria-label": range + " 강제수면 지우기", text: "지우기" });
      button.addEventListener("click", () => removeNap(nap.id));
      return el("li", {}, [el("span", { class: "num", text: range }), el("span", { class: "sp-force__len", text: formatDuration(nap.end - nap.start) }), button]);
    }));
  }
  // '지금부터 재우기'는 기간의 끝에서는 쓸 수 없다. 숨기지 않고, 왜 안 되는지를 단추에 적는다.
  function renderNapAdd() {
    const full = state.now > totalHours() - napGrid + 1e-9;
    if (full === (napAddEl.getAttribute("aria-disabled") === "true")) return;
    if (full) napAddEl.setAttribute("aria-disabled", "true"); else napAddEl.removeAttribute("aria-disabled");
    napAddEl.textContent = full ? "기간의 끝이라 못 재웁니다" : "지금부터 재우기";
  }
  function syncControls() {
    sliderSpecs.forEach((spec) => sliders[spec.key].set(state[spec.key]));
    autoSwitch.set(state.autoSleep);
    syncWindow();
    transport.range();
  }
  function renderPressed() {
    pressed(tryButtons, (button) => sameState(state, tries[button.dataset.try].state));
  }

  // 지금 보이는 창의 값을 한 시간 간격으로. 창이 한 시간 넘게 옮겨졌을 때만 다시 짓는다(재생 중 프레임마다 짓지 않게).
  let sceneTableKey = "";
  function renderSceneTable() {
    if (!sceneTableEl.closest("details").open || !result) return;
    const first = Math.ceil(viewStart - 1e-9);
    const key = resultStamp + ":" + state.windowHours + ":" + first;
    if (key === sceneTableKey) return;
    sceneTableKey = key;
    // 줄이 쉰 개를 넘지 않게 간격을 벌린다(열흘을 한 시간 간격으로 적으면 240줄이다).
    const stepHours = state.windowHours > 144 ? 6 : state.windowHours > 96 ? 3 : state.windowHours >= 48 ? 2 : 1;
    const rows = [];
    for (let hour = first; hour <= viewStart + state.windowHours + 1e-9; hour += stepHours) {
      const read = readAt(result.sim, hour);
      rows.push([read.clock, read.adenosineText, read.signalText, read.drowsyText, read.stateText]);
    }
    chart.table(sceneTableEl, {
      caption: "지금 보이는 창의 값 · " + dayClockText(first) + "부터 " + ({ 1: "한 시간", 2: "두 시간", 3: "세 시간", 6: "여섯 시간" })[stepHours] + " 간격",
      columns: ["시각", "아데노신", "각성 신호", "졸림 지수", { name: "상태", text: true }], rows, across: true,
    });
  }
  function renderDaysTable() {
    chart.table(daysTableEl, {
      caption: "잠든 구간 " + result.sim.windows.length + "개 (" + state.days + "일)",
      columns: ["번호", "잠든 시각", "깬 시각", "잔 시간", { name: "종류", text: true }, "깰 때 아데노신"],
      rows: result.sim.windows.map((item, index) => [
        String(index + 1), dayClockText(item.start), item.open ? "기간 끝까지" : dayClockText(item.end), formatDuration(item.end - item.start) + (item.open ? " 넘게" : ""),
        item.reason === "forced" ? "강제수면" : "저절로", item.open ? blank : percentText(item.residual),
      ]),
    });
  }

  // 재생 중에는 알리지 않는다(프레임마다 읽어 대면 보조기기가 쓸 수 없다). 멈췄을 때와 손으로 옮겼을 때만 한 번 알린다.
  const liveEl = el("p", { class: "visually-hidden", "aria-live": "polite", id: "sp-live" });
  root.append(liveEl);
  function announce() {
    if (!result) return;
    liveEl.textContent = readAt(result.sim, state.now).sentence;
  }

  // 시간만 흐를 때(재생, '지금' 옮기기): 곡선 자체는 그대로다.
  function renderTime() {
    drawScene();
    paintNow();
    placeNapPins();
    drawRuler();
    placeDaysNow();
    renderPressed();
    renderNapAdd();
    renderSceneTable();
  }
  function renderAll() {
    syncControls();
    renderTime();
    renderSummary();
    renderStatus();
    renderNaps();
    drawDays();
    renderDaysTable();
    player.refresh();
  }

  // ── 그림 위에서 손으로 ──
  // 누르고 끌면 '지금'이 따라온다(강제수면을 끌어서 정하는 중이면 구간이 그려진다). 끌지 않고 누르기만 하면
  // 그 자리로 '지금'을 옮기거나, 강제수면 구간 위였다면 그 구간을 고른다. 올리기만 하면 그 시각의 값을 읽는다.
  const hoverTip = chart.tip(plotEl);
  const crossEl = el("div", { class: "sp-crossline", hidden: true, "aria-hidden": "true" });
  frameEl.append(crossEl);
  function hideHover() { hoverTip.hide(); crossEl.hidden = true; }
  function showHover(px, py) {
    if (!scene || px < scene.plot.left || px > scene.plot.right || py < scene.main.top - 6 || py > scene.plot.bottom + 4) { hideHover(); return; }
    const hour = Math.round(scene.x.invert(px) / model.step) * model.step;
    const read = readAt(result.sim, hour);
    crossEl.hidden = false;
    crossEl.style.left = scene.x(hour) + "px";
    crossEl.style.top = scene.main.top + "px";
    crossEl.style.height = scene.plot.bottom - scene.main.top + "px";
    hoverTip.show(scene.x(hour), Math.max(scene.main.top + 4, Math.min(py - 30, scene.plot.bottom - 110)), read.clock + " · " + read.stateText, [
      { key: "band", tone: "var(--d-adenosine)", name: "아데노신", value: read.adenosineText },
      { key: "line", tone: "var(--d-clock)", name: "각성 신호", value: read.signalText },
      { key: "line", tone: "var(--d-pressure)", name: "졸림 지수", value: read.drowsyText },
    ]);
  }
  const hourAtPx = (px) => (scene ? clamp(scene.x.invert(clamp(px, scene.plot.left, scene.plot.right)), 0, totalHours()) : state.now);
  const snapNap = (hour) => clamp(Math.round(hour / napGrid) * napGrid, 0, totalHours());

  plotEl.tabIndex = 0;
  plotEl.setAttribute("role", "slider");
  plotEl.setAttribute("aria-orientation", "horizontal");
  plotEl.dataset.mode = "now";
  (() => {
    let down = null;
    const local = (event) => { const box = plotEl.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
    const grab = (event) => {
      // 포인터가 이미 사라졌으면(끌다가 창을 떠난 직후 등) 붙잡기가 실패한다. 끌기 자체는 계속되어야 한다.
      try { plotEl.setPointerCapture(event.pointerId); } catch (error) { /* 붙잡지 못해도 그림 안에서는 끌 수 있다 */ }
      frozen = true;
      stopGlide();
    };
    // 두 손가락: 벌리면 확대(창이 짧아진다), 오므리면 축소. 처음 벌린 거리와 지금 거리의 비율만큼 창 길이를 바꾼다.
    const fingers = new Map();   // pointerId → { x, y }
    let pinch = null;            // { span, hours }: 두 번째 손가락이 닿은 순간의 거리와 창 길이
    const fingerSpan = () => {
      const [a, b] = Array.from(fingers.values());
      return Math.max(view.pinchMinPx, Math.hypot(a.x - b.x, a.y - b.y));
    };
    const release = (event) => {
      fingers.delete(event.pointerId);
      // 한 손가락만 떼어도 손짓은 끝났다. 남은 손가락이 '지금'을 끌고 가지 않도록, 다 뗄 때까지는 아무것도 잡지 않는다.
      if (pinch && fingers.size === 0) pinch = null;
    };
    plotEl.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.pointerType === "touch") {
        fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (fingers.size === 2) {
          // 첫 손가락이 하던 일('지금' 끌기 · 강제수면 그리기)은 없던 일로 돌린다.
          finish(event, true);
          pinch = { span: fingerSpan(), hours: state.windowHours };
          hideHover();
        }
        if (pinch) return;
      }
      const at = local(event);
      down = { x: event.clientX, touch: event.pointerType === "touch", moved: false, hour: hourAtPx(at.x) };
      hideHover();
      // 터치는 톡 누른 것인지 페이지를 굴리려는 것인지 아직 모른다. 가로로 움직인 뒤에야 잡는다.
      if (!down.touch) grab(event);
    });
    plotEl.addEventListener("pointermove", (event) => {
      if (pinch) {
        if (!fingers.has(event.pointerId)) return;
        fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (fingers.size === 2) setWindow(pinch.hours * pinch.span / fingerSpan(), { hint: true });
        return;
      }
      const at = local(event);
      if (!down) { if (event.pointerType === "mouse") showHover(at.x, at.y); return; }
      if (!down.moved) {
        if (Math.abs(event.clientX - down.x) <= (down.touch ? slop.touch : slop.mouse)) return;
        down.moved = true;
        if (down.touch) grab(event);
        player.pause();
      }
      const hour = hourAtPx(at.x);
      if (napMode) {
        napPreview = { start: snapNap(Math.min(down.hour, hour)), end: snapNap(Math.max(down.hour, hour)) };
        drawScene();
      } else {
        state.now = clamp(Math.round(hour / view.scrubStep) * view.scrubStep, 0, totalHours());
        renderTime();
        player.refresh();
      }
    });
    const finish = (event, cancelled) => {
      if (!down) return;
      const was = down;
      down = null;
      frozen = false;
      if (!cancelled && was.moved && napMode) {
        const made = napPreview;
        napPreview = null;
        if (!made || !addNap(made.start, made.end)) renderTime();
      } else if (!cancelled && !was.moved) {
        const nap = state.naps.find((item) => was.hour >= item.start && was.hour < item.end);
        if (napMode) { /* 끌어야 구간이 생긴다. 누르기만 한 것은 넘긴다 */ }
        // 구간 안 어디를 눌러도 된다: 한 번 누르면 고르고, 고른 것을 한 번 더 누르면 지운다.
        // 한 번에 지우지 않는 까닭은, 이 그림에서 누르기는 본래 '지금'을 옮기는 손짓이라 실수로 지우기 쉽기 때문이다.
        else if (nap && selectedNap === nap.id) removeNap(nap.id);
        else if (nap) { selectedNap = nap.id; renderTime(); }
        else { selectedNap = null; moveNow(was.hour, { glide: true }); }
      }
      napPreview = null;
      syncView(true);
      if (was.moved || cancelled) renderTime();
      if (was.moved && !napMode) announce();
    };
    plotEl.addEventListener("pointerup", (event) => { release(event); finish(event, false); });
    plotEl.addEventListener("pointercancel", (event) => { release(event); finish(event, true); });
    plotEl.addEventListener("lostpointercapture", (event) => { release(event); finish(event, true); });
    plotEl.addEventListener("pointerleave", hideHover);
    // 트랙패드에서 두 손가락을 벌리고 오므리면 브라우저는 Ctrl이 눌린 휠로 알려 준다. Ctrl · ⌘ 없이 굴리는 휠은
    // 건드리지 않는다. 그림이 화면의 절반이라, 맨 휠까지 가로채면 페이지를 내릴 수가 없다.
    plotEl.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = clamp(event.deltaY * (event.deltaMode === 1 ? view.wheelLinePx : 1), -view.wheelZoomCap, view.wheelZoomCap);
      setWindow(state.windowHours * Math.exp(delta * view.wheelZoomRate), { hint: true });
    }, { passive: false });
    plotEl.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? view.keyBigStep : view.keyStep;
      let next = null;
      // Ctrl · ⌘과 함께 누른 + −는 브라우저의 화면 배율이다. 그쪽은 건드리지 않는다.
      if (!event.ctrlKey && !event.metaKey && (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_")) {
        event.preventDefault();
        zoomStep(event.key === "-" || event.key === "_" ? 1 : -1);
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowUp") next = state.now + step;
      else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = state.now - step;
      else if (event.key === "PageUp") next = state.now + view.keyBigStep;
      else if (event.key === "PageDown") next = state.now - view.keyBigStep;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = totalHours();
      else if ((event.key === "Delete" || event.key === "Backspace") && selectedNap !== null) { event.preventDefault(); removeNap(selectedNap); return; }
      else if (event.key === "Escape" && (napMode || selectedNap !== null)) {
        if (napMode) setNapMode(false);
        if (selectedNap !== null) { selectedNap = null; renderTime(); }
        return;
      }
      else return;
      event.preventDefault();
      moveNow(next);
    });
  })();
  // 재생 막대를 손으로 옮긴 뒤에도 한 번 알린다(끄는 동안이 아니라 놓았을 때).
  scrubEl.addEventListener("change", announce);

  document.querySelectorAll(".sp details.fold").forEach((fold) => fold.addEventListener("toggle", () => { if (fold.open) renderSceneTable(); }));

  // ══ 시작 ═════════════════════════════════════════════════════
  result = evaluate(state);
  resultStamp += 1;
  viewStart = targetViewStart();
  renderAll();
  let lastHeight = plotEl.clientHeight;
  observeWidth(plotEl, () => { renderTime(); });
  observeWidth(daysEl, () => drawDays());
  WWS.onPageFill(daysEl, () => drawDays());
  observeWidth(rulerMapEl, () => drawRuler());
  // 세로만 바뀌어도(창 높이, 주소창) 그림의 높이가 달라진다. 폭 관찰만으로는 그때 다시 그리지 못한다.
  window.addEventListener("resize", () => {
    if (plotEl.clientHeight === lastHeight) return;
    lastHeight = plotEl.clientHeight;
    renderTime();
  });
})();
