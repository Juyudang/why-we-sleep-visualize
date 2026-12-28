// 부품 견본을 실제로 움직이게 하는 스크립트. 통합할 때 _kit/ 디렉터리째 지운다.
// 장면을 짓는 사람이 "이 함수는 이렇게 부른다"를 여기서 베껴 갈 수 있게, 장면 코드와 같은 순서로 적었다.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 모든 페이지 스크립트의 첫머리가 같다: 공용 파일이 옛 캐시로 떴으면 이유를 남기고 멈춘다.
  if (!WWS || !(WWS.version >= 2)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const { clamp, el, formatClock, formatDuration, formatHour, formatPercent, token, flash, chart } = WWS;
  const $ = (id) => document.getElementById(id);

  // ══ 튜닝 상수 ═══════════════════════════════════════════════
  const day = { from: 7, to: 31, bedtime: 23 };            // 읽는 그래프의 시간축 (오전 7시 → 다음 날 7시)
  const night = { from: 23, to: 31, playSeconds: 16 };     // 재생 그래프의 시간축과 1배속 재생 길이
  const readLayout = { height: 240, margin: { top: 26, right: 78, bottom: 30, left: 44 }, sampleStep: 0.1, labelGap: 15, narrowBelow: 560 };
  const hypLayout = { height: 212, rowHeight: 28, margin: { top: 30, right: 24, bottom: 30, left: 58 } };   // 위 30 · 오른쪽 24: '지금' 선의 손잡이와 시각 글자(선 가운데에 얹힌다)가 판 밖으로 나가지 않을 자리
  const ghostHoldMs = 6000;
  const barMax = 110; // 막대 묶음의 공통 최댓값. 같은 묶음은 반드시 같은 값으로 나눈다.
  const band = { from: 13, to: 15 };   // 읽는 그래프의 구간 띠

  // ── 색 토큰 견본 ──
  const tokens = [
    ["--ink-0", "가장 깊은 곳"], ["--ink-1", "페이지 바탕"], ["--ink-2", "한 단 올라온 면"], ["--ink-3", "트랙"], ["--ink-4", "올라온 면"],
    ["--line-1", "헤어라인"], ["--line-2", "축 · 눈금"], ["--line-3", "조절 테두리"],
    ["--text-1", "본문 · 값"], ["--text-2", "설명 · 라벨"], ["--text-3", "캡션 · 눈금"], ["--moon", "UI의 한 색"],
    ["--d-clock", "몸시계 · 멜라토닌"], ["--d-wake", "각성 · 카페인 · 빛"], ["--d-pressure", "졸림 · 깊은 잠"], ["--d-adenosine", "아데노신"],
    ["--d-rem", "렘수면"], ["--d-clear", "제거 · 손발"], ["--d-heat", "심부 온도 · 열"], ["--d-alcohol", "알코올 · 침착"],
    ["--glow-led", "천장 LED"], ["--glow-lamp", "스탠드"], ["--glow-mood", "무드등"], ["--glow-screen", "화면"],
    ["--glow-screen-night", "야간 모드 화면"], ["--glow-street", "가로등"], ["--glow-moon", "달"],
  ];
  $("kit-swatches").append(...tokens.map(([name, use]) => el("div", { class: "kit-swatch", style: "--c: var(" + name + ")" }, [
    el("i"), el("b", { text: name }), el("span", { text: use }),
  ])));

  // ── 조절 요소 ──
  let strength = 0.6;
  const ghost = WWS.ghost(ghostHoldMs, () => { paintReadout(); drawRead(); });

  // onInput은 끄는 동안 계속, onChange는 손을 뗐을 때 한 번. 끌기가 끝났음을 ghost에 알려야
  // 다음 끌기의 '직전'이 새로 잡힌다.
  const strengthSlider = WWS.bindSlider($("kit-range"), {
    format: (value) => value + "%",
    onInput: (value) => setStrength(value / 100, true),
    onChange: () => ghost.settle(),
  });
  WWS.bindSlider($("kit-range2"), { format: formatDuration });
  // 꺼졌을 때 값 자리에 적히는 이유가 값보다 길면 widest로 알려 둔다(자리가 미리 잡혀 손잡이가 떨지 않는다).
  const offSlider = WWS.bindSlider($("kit-range-off"), { format: (value) => value + "%", widest: "종이책" });
  WWS.bindSegmented($("kit-seg"));
  const offSeg = WWS.bindSegmented($("kit-seg-off"), { onChange: () => {} });
  WWS.bindSwitch($("kit-sw"), { words: ["꺼짐", "켜짐"] });
  WWS.bindSwitch($("kit-sw2"), { words: ["하룻밤", "반복"] });
  WWS.bindSegmented($("kit-seg-wrap"));
  WWS.bindSwitch($("kit-sw-row"), { words: ["이불 속", "이불 밖"] });
  const offSwitch = WWS.bindSwitch($("kit-sw-off"), { words: ["꺼짐", "켜짐"] });

  // 조건부 조절: 숨기지 않고, 꺼진 이유를 값 자리에 적는다.
  let conditionalOff = true;
  function paintConditional() {
    if (conditionalOff) { offSlider.disable("종이책"); offSeg.disable("냉방 꺼짐"); offSwitch.disable("냉방 꺼짐"); }
    else { offSlider.enable(); offSeg.enable(); offSwitch.enable(); }
    $("kit-toggle-off").setAttribute("aria-pressed", String(conditionalOff));
  }
  $("kit-toggle-off").addEventListener("click", () => { conditionalOff = !conditionalOff; paintConditional(); });
  paintConditional();

  Array.from(document.querySelectorAll("[data-kit-chip]")).forEach((chip, at, all) => {
    chip.addEventListener("click", () => all.forEach((other) => other.setAttribute("aria-pressed", String(other === chip))));
  });

  // ── 수치: 직전 값 · 변화폭 ──
  const tryState = { strength: 1 };
  function setStrength(next, continuous) {
    ghost.keep(strength, continuous);   // 바꾸기 '전에' 지금 값을 맡긴다
    strength = next;
    paintReadout();
    drawRead();
    fillTable();
  }
  function paintReadout() {
    const now = Math.round(strength * 100);
    const previous = ghost.previous;
    $("kit-value").textContent = String(now);
    $("kit-strip-value").textContent = String(now);
    $("kit-meter").style.setProperty("--value", now + "%");
    // 변화폭은 같은 이름의 자리 모두에 한 번에 적는다(큰 수치 곁 + 결과 줄의 칸). 글자가 같으면 스스로 지운다.
    const was = previous === null ? now : Math.round(previous * 100);
    WWS.showDelta(document.querySelectorAll('[data-delta="strength"]'),
      previous === null ? null : { from: was, to: now, unit: "%p", fromText: was + "%", toText: now + "%" });
    const prevTick = $("kit-meter").querySelector(".meter__prev");
    prevTick.classList.toggle("is-shown", was !== now);
    prevTick.style.setProperty("--prev", was + "%");
    $("kit-legend-ghost").hidden = previous === null;
    // 지금 상태가 해보기의 상태와 같으면 그 단추가 눌린 것으로 보인다.
    WWS.pressed([$("kit-try")], () => WWS.sameState({ strength }, tryState));
  }

  // 같은 눈금의 막대 묶음: [눈높이 밝기, 그중 청색광]
  const barData = [[110, 86], [46, 19], [34, 29]];
  Array.from($("kit-bars").querySelectorAll(".bars__row")).forEach((row, at) => {
    row.style.setProperty("--v", (barData[at][0] / barMax) * 100 + "%");
    row.style.setProperty("--sub", (barData[at][1] / barMax) * 100 + "%");
  });

  const sentences = [
    ["저녁 거실 그대로입니다. 시교차상핵은 지금을 한낮으로 알고 있습니다.", "방 안의 불빛과 창문을 눌러 꺼보세요."],
    ["거의 완전한 어둠입니다. 멜라토닌이 제 시각에 그대로 나옵니다.", ""],
    ["아직 몸이 낮이라고 읽습니다. 남은 광원 중 가장 푸른 것부터 꺼보세요.", "이대로 5일을 반복하면, 그만둔 뒤에도 며칠은 분비 시작이 약 90분 늦습니다."],
  ];
  let sentenceAt = 0;
  $("kit-say").addEventListener("click", () => {
    sentenceAt = (sentenceAt + 1) % sentences.length;
    const status = $("kit-status");
    status.querySelector('[data-status="main"]').textContent = sentences[sentenceAt][0];
    const hint = status.querySelector('[data-status="hint"]');
    hint.textContent = sentences[sentenceAt][1];
    hint.hidden = !sentences[sentenceAt][1];
    flash(status, "is-fresh");
  });
  $("kit-point").addEventListener("click", () => WWS.point([$("kit-read"), $("kit-chart").querySelector(".c-note")]));
  $("kit-change").addEventListener("click", () => {
    Array.from($("kit-bars").querySelectorAll(".bars__row")).forEach((row) => flash(row, "is-changed"));
  });
  // 한쪽이 숫자가 아닌 변화폭: 뺄 수 없으므로 "없음 → 104분"으로 적힌다.
  $("kit-word").addEventListener("click", () => {
    WWS.showDelta($("kit-delta-word"), { from: null, to: 104, unit: "분", fromText: "없음", toText: "104분" });
  });
  // 해보기: 상태 '전체'를 걸고 → 봐야 할 것을 짚고 → 화면 밖이면 굴린다(다 들어가면 전부를, 아니면 첫째를 보인다).
  // points가 함수인 것은 apply가 다시 그린 뒤의 요소를 짚어야 하기 때문이다. 화면에 없는 것은 알아서 빠진다.
  WWS.bindTry($("kit-try"), {
    apply: () => { setStrength(tryState.strength, false); strengthSlider.set(tryState.strength * 100); },
    points: () => [$("kit-chart").querySelector(".c-note") || $("kit-chart"), $("kit-read")],
    focus: $("kit-chart"),
  });

  // ── 장면 위의 이름표와 주석 ──
  // 닻은 이름표의 '점 한가운데', 주석의 '지시선 끝'이다. 지시선의 x를 그대로 쓴다(비켜 적지 않는다).
  const over = WWS.overlay($("kit-svg"));
  over.place($("kit-pin"), { x: 160, y: 230 });
  over.place($("kit-pin-dot"), { x: 430, y: 90 });
  over.place($("kit-note"), { x: 192, y: 140 });
  // 가장자리 가까이의 주석: 자리가 모자라면 반대쪽으로 뒤집히고, 그래도 잘리면 감춰진다.
  over.place($("kit-note-edge"), { x: 520, y: 176 }, { fit: "flip" });
  [$("kit-pin"), $("kit-pin-dot")].forEach((pin) => {
    pin.addEventListener("click", () => {
      const on = pin.getAttribute("aria-pressed") !== "true";
      pin.setAttribute("aria-pressed", String(on));
      pin.classList.toggle("is-on", on);
      pin.querySelector(".pin__state").textContent = on ? "켜짐" : "꺼짐";
    });
  });

  // ── 읽는 그래프 ──
  const clock = (hour, amount) => 0.5 + 0.4 * amount * Math.cos(((hour - 19) / 24) * 2 * Math.PI);
  const base = (hour) => clock(hour, 0.6);
  const adenosine = (hour) => (hour < day.bedtime
    ? 0.12 + 0.74 * (1 - Math.exp(-(hour - day.from) / 9)) / (1 - Math.exp(-(day.bedtime - day.from) / 9))
    : 0.86 * Math.exp(-(hour - day.bedtime) / 3.2));
  const percent = formatPercent;
  const readEl = $("kit-chart");
  const readTip = chart.tip(readEl);
  let readX = null;
  const reader = chart.hover(readEl, {
    from: day.from, to: day.to, start: day.bedtime, snap: 0.25, step: 0.25, bigStep: 1,
    toValue: (px) => (readX ? readX.invert(px) : day.bedtime),
    format: (hour) => formatClock(hour) + ", 몸시계 " + percent(clock(hour, strength)) + ", 아데노신 " + percent(adenosine(hour)),
    onChange: () => drawRead(),
  });

  function drawRead() {
    if (!readEl.clientWidth) return;
    // 좁은 폭에서는 곡선 끝 이름표를 버리고 범례에 맡긴다. 그만큼 오른쪽 여백도 돌려준다.
    const narrow = readEl.clientWidth < readLayout.narrowBelow;
    const margin = narrow ? Object.assign({}, readLayout.margin, { right: 12 }) : readLayout.margin;
    const fr = chart.frame(readEl, { height: readLayout.height, margin });
    const { plot } = fr;
    const x = chart.scale(day.from, day.to, plot.left, plot.right);
    const y = chart.scale(0, 1, plot.bottom, plot.top);
    const now = (hour) => clock(hour, strength);
    const draw = (fn) => chart.linePath(fn, day.from, day.to, readLayout.sampleStep, x, y);
    readX = x;

    // 구간 띠: 색은 위쪽의 굵은 선이 싣고, 면은 자리만 말한다. cap: false면 면만(밤처럼 이름이 필요 없는 바탕).
    chart.band(fr, { from: x(band.from), to: x(band.to), tone: "var(--d-wake)" });
    chart.band(fr, { from: x(day.bedtime), to: plot.right, className: "c-band--night", cap: false });
    chart.axisY(fr, { scale: y, ticks: [0, 0.5, 1], format: percent });
    chart.axisX(fr, { scale: x, ticks: chart.hourTicks(day.from, day.to, narrow ? 6 : 3) });

    fr.add("path", { class: "c-area", style: "--tone: var(--d-adenosine)", d: chart.areaPath(adenosine, day.from, day.to, readLayout.sampleStep, x, y, 0) });
    fr.add("path", { class: "c-base", d: draw(base) });
    const previous = ghost.previous;
    if (previous !== null) fr.add("path", { class: "c-ghost", style: "--tone: var(--d-clock)", d: draw((hour) => clock(hour, previous)) });
    fr.add("path", { class: "c-line", style: "--tone: var(--d-adenosine)", d: draw(adenosine) });
    fr.add("path", { class: "c-line", style: "--tone: var(--d-clock)", d: draw(now) });

    fr.add("line", { class: "c-refline", x1: x(day.bedtime), x2: x(day.bedtime), y1: plot.top - 6, y2: plot.bottom });
    fr.add("text", { class: "c-strong", x: x(day.bedtime), y: plot.top - 12, "text-anchor": "middle" }, "취침 " + formatHour(day.bedtime));

    // 곡선 끝 이름표: 가까이 모이면 벌린다. 글자는 계열 색을 입지 않고, 색은 앞의 짧은 선이 맡는다.
    const ends = chart.dodge([
      { name: "몸시계", tone: "var(--d-clock)", y: y(now(day.to)) },
      { name: "기준", tone: null, y: y(base(day.to)) },
      { name: "아데노신", tone: "var(--d-adenosine)", y: y(adenosine(day.to)) },
    ], readLayout.labelGap, [plot.top + 6, plot.bottom - 4]);
    if (!narrow) ends.forEach((label) => {
      fr.add("line", { class: label.tone ? "c-line" : "c-base", style: label.tone ? "--tone: " + label.tone : null, x1: plot.right + 6, x2: plot.right + 18, y1: label.y, y2: label.y });
      fr.add("text", { x: plot.right + 23, y: label.y + 4 }, label.name);
    });

    // 그림 속 주석: 자리가 비어 있을 때만 단다(다른 곡선이 지나가면 달지 않는다).
    const at = { x: x(23.6), y: y(adenosine(23.6)) };
    if (!narrow && chart.clear({ x: at.x + 26, y: at.y - 30, width: 150, height: 22 }, [now, adenosine, base], x, y)) {
      chart.note(fr, { x: at.x, y: at.y, dx: 26, dy: -18, lines: ["잠들면 씻겨 나간다"] });
    }

    const hour = reader.value;
    if (hour === null) { readTip.hide(); return; }
    fr.add("line", { class: "c-cross", x1: x(hour), x2: x(hour), y1: plot.top, y2: plot.bottom });
    fr.add("circle", { class: "c-dot", style: "--tone: var(--d-clock)", cx: x(hour), cy: y(now(hour)), r: 4 });
    fr.add("circle", { class: "c-dot", style: "--tone: var(--d-adenosine)", cx: x(hour), cy: y(adenosine(hour)), r: 4 });
    readTip.show(x(hour), plot.top + 20, formatClock(hour), [
      { key: "line", tone: "var(--d-clock)", name: "몸시계", value: percent(now(hour)) },
      { key: "line", tone: "var(--d-adenosine)", name: "아데노신", value: percent(adenosine(hour)) },
      { key: "ref", name: "기준", value: percent(base(hour)) },
      // 값이 숫자가 아니라 말이면 text: true(본문 글꼴로 적힌다)
      { key: "band", tone: "var(--d-wake)", name: "구간", value: hour >= band.from && hour <= band.to ? "안" : "밖", text: true },
    ]);
  }

  function fillTable() {
    const rows = [];
    for (let hour = day.from; hour <= day.to; hour += 3) rows.push([formatHour(hour), percent(clock(hour, strength)), percent(adenosine(hour)), percent(base(hour))]);
    // across: 시각이 많고 계열이 적으면 가로축과 같은 방향으로 눕힌다(넘치면 감싼 요소 안에서만 굴러간다).
    chart.table($("kit-table"), { caption: "시각별 값", columns: ["시각", "몸시계", "아데노신", "기준"], rows, across: true });
  }

  // ── 재생 · 문지르기 · 수면 단계 ──
  const stageRows = [
    { key: "wake", label: "각성", tone: "var(--stage-wake)", bar: true },
    { key: "rem", label: "렘수면", tone: "var(--stage-rem)", bar: true },
    { key: "n1", label: "N1" },
    { key: "n2", label: "N2" },
    { key: "n3", label: "N3", tone: "var(--stage-deep)", bar: true },
  ];
  const plan = [[6, "wake"], [14, "n1"], [30, "n2"], [78, "n3"], [92, "n2"], [104, "rem"], [128, "n2"], [176, "n3"], [190, "n2"], [214, "rem"],
    [216, "wake"], [248, "n2"], [276, "n3"], [300, "n2"], [338, "rem"], [372, "n2"], [420, "rem"], [436, "n2"], [472, "rem"], [480, "wake"]];
  const segments = plan.map(([end, stage], at) => ({ from: night.from + (at ? plan[at - 1][0] : 0) / 60, to: night.from + end / 60, stage }));
  // 견주는 밤의 렘수면(견본용으로 지어낸 구간이다. 오늘 밤보다 뒤쪽 렘수면이 길다)
  const referenceRem = [[92, 110], [190, 220], [300, 344], [372, 428], [436, 478]].map(([start, end]) => ({ from: night.from + start / 60, to: night.from + end / 60, stage: "rem" }));
  const stageAt = (hour) => stageRows.find((row) => row.key === (segments.find((s) => hour < s.to) || segments[segments.length - 1]).stage).label;

  const hypEl = $("kit-hyp");
  let hypX = null;
  let nowLine = null;
  const play = WWS.playback({
    from: night.from, to: night.to, duration: night.playSeconds,
    onUpdate: (time) => { scrubber.set(time); moveNow(time); paintCanvas(time); },
  });
  // 그래프의 '지금' 세로선과 재생 막대의 문지르기는 같은 재생 값을 옮긴다.
  const scrubber = chart.hover(hypEl, {
    mode: "scrub", from: night.from, to: night.to, start: night.from, step: 5 / 60, bigStep: 1,
    toValue: (px) => (hypX ? hypX.invert(px) : night.from),
    format: (hour) => formatClock(hour) + ", " + stageAt(hour),
    onChange: (hour) => { play.pause(); play.seek(hour); },
  });
  // 재생 시각은 시를 두 자리로 맞춘다(pad). "9:55" → "10:00" 에서 글자 폭이 바뀌면 재생 막대가 떤다.
  const playClock = (hour) => formatClock(hour, { pad: true });
  WWS.bindTransport($("kit-transport"), play, { format: playClock, step: 5 / 60, bigStep: 1 });

  // 재생 중에는 매 프레임 불린다. 판은 폭이 바뀔 때만 새로 짓고, 여기서는 세로선만 옮긴다.
  function moveNow(time) {
    if (!nowLine || !hypX) return;
    nowLine.move(hypX(time));
    // 선 위의 시각. 재생 막대의 시각과 같은 표기로 적는다.
    nowLine.label(playClock(time));
  }
  function drawHyp() {
    const fr = chart.frame(hypEl, { height: hypLayout.height, margin: hypLayout.margin });
    const { plot } = fr;
    hypX = chart.scale(night.from, night.to, plot.left, plot.right);
    // slots: 견주는 밤의 구간이 '있었을 자리'를 빈 점선 틀로 깐다(오늘 밤의 막대가 그 위에 칠해진다).
    chart.hypnogram(fr, { segments, rows: stageRows, x: hypX, top: plot.top, rowHeight: hypLayout.rowHeight, labelX: plot.left - 12, slots: referenceRem });
    chart.axisX(fr, { scale: hypX, ticks: chart.hourTicks(night.from, night.to, fr.width < 480 ? 2 : 1) });
    // '지금' 세로선: 한 번 그려 두고 옮기기만 한다. grip은 "끌 수 있다"는 표시라 scrub 모드와 함께 쓸 때만 켠다.
    nowLine = chart.nowLine(fr, { grip: true, at: hypX(play.time), labelClass: "c-strong c-num" });
    moveNow(play.time);
  }
  // 값이 말인 열은 text: true(본문 글꼴, 왼쪽 맞춤).
  chart.table($("kit-hyp-table"), {
    caption: "한 시간마다의 수면 단계",
    columns: ["시각", { name: "수면 단계", text: true }],
    rows: Array.from({ length: night.to - night.from }, (_, at) => [formatHour(night.from + at), stageAt(night.from + at + 0.001)]),
  });

  // ── 캔버스 ──
  // 색은 토큰에서 읽는다. 캔버스도 색 리터럴을 쓰지 않는다.
  const stars = [[0.08, 0.3], [0.22, 0.62], [0.37, 0.2], [0.55, 0.7], [0.68, 0.28], [0.81, 0.55], [0.93, 0.24]];
  // onResize는 만드는 도중에도 한 번 불린다. 그래서 판(view)은 인자로 받아 둔다.
  let view = null;
  WWS.canvas($("kit-canvas"), { onResize: (fitted) => { view = fitted; paintCanvas(play.time); } });
  function paintCanvas(time) {
    if (!view || !view.width) return;
    const { ctx, width, height } = view;
    const t = (time - night.from) / (night.to - night.from);
    ctx.fillStyle = token("--ink-2");
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = token("--text-3");
    stars.forEach(([sx, sy]) => ctx.fillRect(sx * width, sy * height, 1.5, 1.5));
    const mx = clamp(24 + t * (width - 48), 24, width - 24);
    const my = height * 0.62 - Math.sin(t * Math.PI) * height * 0.38;
    ctx.fillStyle = token("--moon");
    ctx.beginPath(); ctx.arc(mx, my, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = token("--ink-2");
    ctx.beginPath(); ctx.arc(mx + 5, my - 2, 9.5, 0, Math.PI * 2); ctx.fill();
  }

  // ── 시작 ──
  paintReadout();
  fillTable();
  WWS.observeWidth(readEl, drawRead);
  WWS.observeWidth(hypEl, drawHyp);
  paintCanvas(play.time);
  // 열자마자 트는 재생은 autoplay()로만. 움직임 줄이기에서는 틀지 않는다(견본에서는 틀지 않고 둔다).
  window.WWS_KIT = { play, reader, scrubber };
})();
