// 모든 장면이 함께 쓰는 도구. nav.js 다음, 페이지 스크립트 앞에 읽는다.
// 전역은 WWS 하나만 만든다. 쓰는 법은 _kit/ 과 기반 문서(foundation.md)에 예제로 적어 두었다.
//
//   기본      clamp lerp create el josa token mixColors flash point observeWidth prefersReducedMotion
//   말로 적기  formatDuration formatHour formatClock formatPercent formatDelta wrapHour
//   조절      bindSlider bindSegmented bindSwitch bindTry pressed sameState
//   직전      ghost showDelta
//   시간      loop playback bindTransport
//   그림      canvas overlay
//   그래프    chart.{scale frame line linePath area areaPath step axisX axisY hourTicks
//                    dodge clear note band nowLine hover tip table hypnogram}
(function (global) {
  "use strict";

  // ══ 튜닝 상수 ═══════════════════════════════════════════════
  // 탭이 멈췄다 돌아오면 한 프레임의 dt가 몇 초씩 들어온다. 그대로 적분하면 재생이 건너뛴다.
  const maxFrameSeconds = 0.05;
  const pointHoldMs = 2600;     // 해보기가 주석·수치를 짚어 두는 시간
  const ghostHoldMs = 6000;     // 직전 곡선·직전 값이 남아 있는 시간(따로 주지 않았을 때)
  const dragSlopPx = 6;         // 터치에서 이만큼 가로로 움직여야 문지르기로 본다(세로 스크롤과 가르기)
  const tipGap = 12;            // 십자선과 말풍선 사이
  const transportSteps = 200;   // 재생 막대를 몇 칸으로 나눌지(방향키 한 번 = 한 칸)
  const transportBigFactor = 10; // 재생 막대의 큰 칸 = 작은 칸 × 이 값
  const hoverBigFactor = 4;     // 십자선의 큰 칸 = 작은 칸 × 이 값
  const sliderSampleLimit = 400; // 값 자리 폭을 잡으려고 훑어보는 칸 수의 상한
  // 배율 3짜리 휴대전화에서 그대로 따르면 픽셀 수가 9배가 된다. 2에서 멈춘다.
  const maxCanvasDpr = 2;
  const revealPadPx = 12;         // 해보기가 짚은 것을 굴려 보일 때 위아래로 남기는 여백
  const railFadePx = 34;          // 쪽 넘김 화면의 계기반 아래 끝에 깔리는 그림자(styles.css의 22px)에 여백을 더한 높이. 그 위까지만 보이는 것으로 친다

  // 그래프 치수(픽셀). 글자 크기와 맞물려 있어 한곳에 모아 둔다.
  const defaultMargin = { top: 16, right: 16, bottom: 28, left: 44 };
  const defaultChartHeight = 240;
  const tickLength = 4;         // 가로축 눈금의 길이
  const tickLabelDrop = 18;     // 가로축에서 눈금 글자 밑줄까지
  const axisLabelGap = 8;       // 세로축 글자와 그림 사이
  const textBaselineShift = 4;  // 12~13px 글자를 선의 한가운데에 맞추는 내림
  const noteLineHeight = 17;    // 그림 속 명조 주석의 줄 높이(13px 글자)
  const noteLeadGap = 6;        // 지시선이 글자 앞에서 멈추는 거리
  const noteDotRadius = 2.5;
  const clearPadPx = 3;         // 곡선이 상자에 이만큼 가까우면 겹친 것으로 친다
  const clearSamples = 8;       // 상자 폭을 몇 군데서 재어 볼지
  const hypBarHeight = 8;       // 수면 단계 그림의 굵은 막대
  const hypSlotPad = 2.5;       // "있었을 자리"의 빈 틀이 막대를 위아래로 감싸는 여유
  const nowGripRadius = 5;      // '지금' 세로선의 손잡이
  const nowLabelLift = 8;       // '지금' 글자를 그림 위로 띄우는 높이
  const nowGripLabelLift = 12;  // 손잡이가 있을 때는 그 위로(손잡이 반지름 5 + 숨 쉴 틈)

  // 공용 파일끼리, 그리고 페이지 스크립트와의 약속 번호. 호환이 깨지게 고칠 때마다 1씩 올리고,
  // 각 HTML의 ../styles.css?v= ../nav.js?v= ../shared.js?v= 도 같은 수로 바꾼다(옛 캐시가 새 HTML과 섞이지 않게).
  const version = 4;

  if (!global.WWSNav) throw new Error("shared.js는 nav.js 다음에 읽어야 합니다.");
  // HTML 요소 만들기는 nav.js의 것을 그대로 쓴다. 같은 함수가 두 벌이면 한쪽만 고쳐져 어긋난다.
  const el = global.WWSNav.el;
  const svgNs = "http://www.w3.org/2000/svg";

  // 같은 경고를 프레임마다 쏟아내지 않는다.
  const warned = new Set();
  function warnOnce(message) {
    if (warned.has(message)) return;
    warned.add(message);
    if (global.console) global.console.warn("[WWS] " + message);
  }

  // 숫자가 아닌 값(NaN)이 들어오면 아래 끝으로 본다. NaN이 그대로 흘러가면 좌표와 폭이 통째로 깨진다.
  const clamp = (value, low, high) => (Number.isNaN(value) ? low : Math.min(high, Math.max(low, value)));
  const lerp = (from, to, t) => from + (to - from) * t;

  // SVG 요소 만들기. 속성 값이 null/false면 건너뛴다.
  function create(tag, attrs, text) {
    const node = document.createElementNS(svgNs, tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === null || value === undefined || value === false) return;
      node.setAttribute(key, value);
    });
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  // ── 사람 말로 적기 ────────────────────────────────────────
  const blank = "—";   // 적을 값이 없을 때

  // 길이: "8시간", "7시간 18분", 한 시간 미만은 "6분", 0은 "0시간".
  // 분을 먼저 반올림한 뒤 시간으로 올린다. 순서를 바꾸면 "7시간 60분"이 나온다(두 번 고친 버그).
  // 0을 "0분"으로 적지 않는 것은 이 함수가 주로 '몇 시간 잤나'를 적기 때문이다(기획서의 문구가 "0시간"이다).
  function formatDuration(hours) {
    if (!Number.isFinite(hours)) return blank;
    const total = Math.round(Math.abs(hours) * 60);
    const sign = hours < 0 && total > 0 ? "−" : "";
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0 && m > 0) return sign + m + "분";
    if (m === 0) return sign + h + "시간";
    return sign + h + "시간 " + m + "분";
  }

  // 하룻밤 축은 자정을 넘겨 24, 25 …로 센다. 표기할 때만 0시, 1시로 접는다.
  const wrapHour = (hour) => ((hour % 24) + 24) % 24;
  const formatHour = (hour) => (Number.isFinite(hour) ? Math.round(wrapHour(hour)) % 24 + "시" : blank);

  // 시각: 21.4 → "21:24", 0.5 → "0:30"(시는 앞에 0을 붙이지 않는다). 분 반올림이 60이 되면 시로 올린다.
  // { pad: true }면 전자시계처럼 시도 두 자리로 적는다("00:30"). 시계 화면이나 재생 막대처럼 글자 수가 그대로여야 하는 자리에 쓴다.
  // (둘째 인자가 객체가 아니면 무시한다. formatClock을 map · format 에 그대로 넘기면 순번이 둘째 인자로 온다.)
  function formatClock(hour, options) {
    if (!Number.isFinite(hour)) return blank;
    // 분으로 먼저 반올림하고, 그 정수를 하루로 접는다. 접은 뒤에 반올림하면 접는 덧셈(+24)의 오차가 30초 경계의 값을
    // 아래로 떨군다(22.175시 = 22:10.5 가 22:10 으로). 30초 격자로 흐르는 장면(05)과 장면의 옛 손 구현(06)이 이 순서였다.
    const total = ((Math.round(hour * 60) % (24 * 60)) + 24 * 60) % (24 * 60);
    const hours = String(Math.floor(total / 60));
    return (options && options.pad === true ? hours.padStart(2, "0") : hours) + ":" + String(total % 60).padStart(2, "0");
  }

  const formatPercent = (ratio) => (Number.isFinite(ratio) ? Math.round(ratio * 100) + "%" : blank);

  // 변화폭: "+23%p", "−42분", 소수 자리를 주면 "−0.4°C". 방향은 색이 아니라 부호로 적는다(진짜 빼기표 −).
  // 두 값을 '각각' 반올림한 뒤에 뺀다. 화면에 33%와 67%가 적혀 있으면 변화폭도 +34여야 한다.
  // 차이를 먼저 구해 반올림하면 +33이 나와 화면의 두 숫자와 어긋난다.
  function formatDelta(before, after, unit, digits) {
    const places = digits || 0;
    const k = Math.pow(10, places);
    const diff = (Math.round(after * k) - Math.round(before * k)) / k;
    if (!Number.isFinite(diff)) return blank;
    if (diff === 0) return "변화 없음";
    return (diff > 0 ? "+" : "−") + Math.abs(diff).toFixed(places) + (unit || "");
  }

  // 조사 고르기: josa("야간 모드", "으로/로") → "야간 모드로".
  // "(으)로" 같은 괄호 표기는 화면에도 보조기기에도 어색하다. 숫자로 끝나면 읽는 소리로 받침을 따진다.
  const digitFinals = [21, 8, 0, 16, 0, 0, 1, 8, 8, 0]; // 영 일 이 삼 사 오 육 칠 팔 구의 받침 번호
  function josa(word, pair) {
    const text = String(word).replace(/[\s"'”’)\]]+$/, "");
    const last = text.charCodeAt(text.length - 1);
    let final = 0;
    if (last >= 0xac00 && last <= 0xd7a3) final = (last - 0xac00) % 28;
    else if (last >= 48 && last <= 57) final = digitFinals[last - 48];
    const [withFinal, without] = pair.split("/");
    // "으로/로"만 ㄹ 받침을 받침 없는 쪽으로 친다("서울로").
    const open = final === 0 || (withFinal === "으로" && final === 8);
    return word + (open ? without : withFinal);
  }

  // ── 움직임 줄이기 ─────────────────────────────────────────
  const motionQuery = global.matchMedia ? global.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const prefersReducedMotion = () => Boolean(motionQuery && motionQuery.matches);

  // ── 조절 요소 바인딩 ───────────────────────────────────────
  // 조건부로 꺼지는 조절은 숨기지 않는다. 자리가 사라지면 화면이 출렁이고, 왜 못 만지는지도 알 수 없다.
  // disabled 속성 대신 aria-disabled를 쓴다. 초점이 닿아야 보조기기가 "꺼진 이유"를 읽어 줄 수 있다.
  // 세 가지 모두 (요소, 옵션) 꼴이고 옵션은 생략할 수 있다. set()은 onChange를 부르지 않는다
  // (코드가 값을 맞춘 것과 사람이 바꾼 것을 가르려는 것이다. 다시 그리기는 부른 쪽이 한다).
  const isOff = (node) => node.getAttribute("aria-disabled") === "true";
  // 한글은 숫자·로마자보다 두 배쯤 넓다. 가장 넓은 값을 고를 때만 쓰는 어림이다.
  const roughWidth = (text) => Array.from(String(text)).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 2 : 1), 0);

  // 슬라이더: 값 자리(사람 말)와 채움 폭, 기본값 눈금을 함께 맞춘다.
  function bindSlider(input, options) {
    const o = options || {};
    const root = input.closest(".slider");
    const output = root ? root.querySelector(".slider__value") : null;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const format = o.format || String;
    // 범위가 0이면(min = max) 나눗셈이 NaN을 낸다. 그때는 맨 앞으로 본다.
    const pct = (value) => (max > min ? clamp(((value - min) / (max - min)) * 100, 0, 100) : 0);
    let held = input.value;
    // 기본값 눈금의 자리(0~1). HTML의 value가 기본값이다. 손잡이 반지름만큼 안쪽에서 움직이므로 CSS가 비율로 받아 계산한다.
    if (root) root.style.setProperty("--default-n", String(pct(Number(input.defaultValue)) / 100));

    // 값 자리의 폭을 가장 긴 글자에 맞춰 둔다. "2시간" ↔ "1시간 15분"처럼 길이가 바뀔 때마다
    // 옆의 손잡이 길이가 출렁이면 끄는 손끝과 손잡이가 어긋난다. 폭은 CSS가 data-widest로 잡는다.
    if (output) {
      let widest = o.widest || "";
      if (!widest) {
        const stepSize = Number(input.step) > 0 ? Number(input.step) : 1;
        const count = Math.min(sliderSampleLimit, Math.round((max - min) / stepSize));
        for (let at = 0; at <= count; at += 1) {
          const text = String(format(Math.min(max, min + at * stepSize)));
          if (roughWidth(text) > roughWidth(widest)) widest = text;
        }
      }
      output.dataset.widest = widest;
    }

    function paint() {
      const value = Number(input.value);
      if (root) {
        root.style.setProperty("--pct", pct(value) + "%");
        // 손잡이가 기본값 위에 있으면 기본값 눈금을 감춘다(손잡이 밑에 달린 꼬리처럼 보인다).
        root.classList.toggle("is-default", value === Number(input.defaultValue));
      }
      const text = format(value);
      if (output) output.textContent = text;
      // 보조기기가 "2"가 아니라 "2시간"을 읽게 한다.
      input.setAttribute("aria-valuetext", text);
    }
    input.addEventListener("input", () => {
      if (isOff(input)) { input.value = held; return; }
      held = input.value;
      paint();
      if (o.onInput) o.onInput(Number(input.value));
    });
    input.addEventListener("change", () => {
      if (!isOff(input) && o.onChange) o.onChange(Number(input.value));
    });
    paint();
    return {
      get value() { return Number(input.value); },
      set(value) {
        if (!Number.isFinite(Number(value))) return;
        input.value = String(value);
        held = input.value;
        if (!isOff(input)) paint();
      },
      // 꺼진 이유를 값 자리에 적는다("종이책", "냉방 꺼짐").
      disable(reason) {
        input.setAttribute("aria-disabled", "true");
        if (root) root.classList.add("is-off");
        if (output) output.textContent = reason || blank;
        input.setAttribute("aria-valuetext", reason ? "쓸 수 없음: " + reason : "쓸 수 없음");
      },
      enable() {
        input.removeAttribute("aria-disabled");
        if (root) root.classList.remove("is-off");
        paint();
      },
    };
  }

  // 단계 선택: 라디오 묶음 그대로다. 방향키 이동과 보조기기 알림을 브라우저에 맡긴다.
  // 꺼진 이유는 같은 .field 안의 [data-reason] 자리에 적는다.
  // 둘째 인자는 { onChange } 이고, 함수 하나만 넘겨도 된다.
  // { onReselect } 를 주면 '이미 고른 칸을 다시 고른 것'도 알린다(값을 넘긴다). 라디오는 그때 change를 내지 않는다.
  // 같은 보기를 다시 눌러 결과 문장을 지우는 화면(부록 · 열두 가지 비결)처럼, 다시 누름이 뜻을 가질 때만 쓴다.
  function bindSegmented(root, options) {
    const o = typeof options === "function" ? { onChange: options } : options || {};
    const inputs = Array.from(root.querySelectorAll('input[type="radio"]'));
    const field = root.closest(".field");
    const reasonEl = field ? field.querySelector("[data-reason]") : null;
    let held = (inputs.find((input) => input.checked) || {}).value;
    inputs.forEach((input) => {
      input.addEventListener("change", () => {
        if (isOff(root)) { inputs.forEach((other) => { other.checked = other.value === held; }); return; }
        if (!input.checked) return;
        held = input.value;
        if (o.onChange) o.onChange(input.value);
      });
    });
    if (o.onReselect) {
      // 다른 칸을 누르면 click이 change보다 먼저 오고, 그때 held는 아직 옛 값이다. 그래서 '눌린 칸의 값 === held'면 다시 고른 것이다.
      // 이름표(label)를 누르면 브라우저가 라디오에 click을 한 번 더 내므로 라디오에서 온 것만 센다.
      const again = (event) => {
        const input = event.target.closest('input[type="radio"]');
        if (input && root.contains(input) && !isOff(root) && input.value === held) o.onReselect(held);
      };
      // 키보드: 고른 라디오에서 Enter는 어느 브라우저도 아무 일을 하지 않는다. Space는 크롬이 아무 일도 하지 않고,
      // 손을 뗄 때 click을 내는 브라우저도 있다. 그래서 Space는 누를 때 한 번만 알리고, 그 누름이 끝날 때까지
      // 뒤따라오는 click은 세지 않는다(두 번 알리지 않게).
      let spaceDown = false;
      const release = () => { global.setTimeout(() => { spaceDown = false; }, 0); };
      root.addEventListener("click", (event) => { if (!spaceDown) again(event); });
      root.addEventListener("keydown", (event) => {
        if (event.key === "Enter") again(event);
        else if (event.key === " " && !spaceDown) { spaceDown = true; again(event); }
      });
      root.addEventListener("keyup", (event) => { if (event.key === " ") release(); });
      root.addEventListener("focusout", release);
    }
    return {
      get value() { return held; },
      set(value) {
        // 없는 값을 넣으면 아무것도 고르지 않은 묶음이 된다. 모르는 값은 버린다.
        if (!inputs.some((input) => input.value === String(value))) return;
        held = String(value);
        inputs.forEach((input) => { input.checked = input.value === held; });
      },
      disable(reason) {
        root.setAttribute("aria-disabled", "true");
        inputs.forEach((input) => input.setAttribute("aria-disabled", "true"));
        if (reasonEl) reasonEl.textContent = reason || "";
      },
      enable() {
        root.removeAttribute("aria-disabled");
        inputs.forEach((input) => input.removeAttribute("aria-disabled"));
        if (reasonEl) reasonEl.textContent = "";
      },
    };
  }

  // 토글: 켜짐/꺼짐을 색만이 아니라 낱말로도 보여 준다("일반 커튼", "하룻밤").
  function bindSwitch(input, options) {
    const o = options || {};
    const root = input.closest(".switch");
    const state = root ? root.querySelector(".switch__state") : null;
    const words = o.words || ["꺼짐", "켜짐"];
    let held = input.checked;
    function paint() { if (state) state.textContent = words[input.checked ? 1 : 0]; }
    input.addEventListener("change", () => {
      if (isOff(input)) { input.checked = held; return; }
      held = input.checked;
      paint();
      if (o.onChange) o.onChange(input.checked);
    });
    paint();
    return {
      get value() { return input.checked; },
      set(on) { input.checked = Boolean(on); held = input.checked; if (!isOff(input)) paint(); },
      disable(reason) {
        input.setAttribute("aria-disabled", "true");
        if (root) root.classList.add("is-off");
        if (state) state.textContent = reason || blank;
      },
      enable() {
        input.removeAttribute("aria-disabled");
        if (root) root.classList.remove("is-off");
        paint();
      },
    };
  }

  // 지름길·해보기 단추가 "지금 이 상태"인지 표시한다(aria-pressed). 눌린 모양은 CSS가 그린다.
  //   WWS.pressed(buttons, (button) => WWS.sameState(state, presets[button.dataset.preset]));
  function pressed(buttons, test) {
    Array.from(buttons).forEach((button) => button.setAttribute("aria-pressed", String(Boolean(test(button)))));
  }
  // target에 적힌 항목이 state에서도 모두 같은 값인가. 지름길은 '상태 전체'를 정하므로 target의 열쇠가 곧 비교 범위다.
  function sameState(state, target) {
    return Boolean(target) && Object.keys(target).every((key) => state[key] === target[key]);
  }

  // 폭이 바뀌면 다시 그린다. 그래프 글자는 그림과 함께 줄어들면 안 되므로
  // viewBox로 늘이고 줄이는 대신 실제 픽셀 폭에 맞춰 새로 그린다.
  function observeWidth(node, callback) {
    let frame = 0;
    let lastWidth = -1;
    const run = () => {
      frame = 0;
      const width = Math.round(node.getBoundingClientRect().width);
      // 감춰진 동안(폭 0)에는 부르지 않는다. 대신 감춰졌던 것을 적어 두어, 다시 보일 때는 폭이 전과 같아도 부른다.
      // 감춰진 사이에 바뀐 상태는 그려지지 못했을 것이고(폭이 0이면 대개 그리기를 건너뛴다), 그냥 두면 옛 그림이 남는다.
      if (width === 0) { lastWidth = 0; return; }
      if (width === lastWidth) return;
      lastWidth = width;
      callback(width);
    };
    const ask = () => { if (!frame) frame = global.requestAnimationFrame(run); };
    if ("ResizeObserver" in global) new ResizeObserver(ask).observe(node);
    else global.addEventListener("resize", ask);
    run();
  }

  // 쪽 넘김이 켜진 넓은 화면에서는 그래프 칸(.stage__chart)이 한 쪽을 다 쓴다(styles.css의 "6-1. 쪽 넘김"이 칸에 최소 높이를 준다).
  // 그때 그림이 받을 높이를 돌려준다: 한 쪽에서 그림 말고 칸에 든 것(제목 · 범례 · 설명 · 펼친 표)을 뺀 나머지를 base와 most 사이로.
  // 최소 높이가 없으면(좁거나 낮은 화면, 쪽 넘김을 켜지 않은 페이지) 본래 높이 base다.
  // 칸의 '지금 높이'가 아니라 CSS의 최소 높이로 셈하는 까닭: 지금 높이는 이 그림의 높이를 따라가므로, 그것으로 셈하면
  // 한 번 커진 그림이 창을 줄여도 줄어들지 않는다.
  function pageFill(plot, base, most) {
    const cell = plot.closest(".stage__chart");
    const figure = plot.closest("figure");
    const style = cell ? global.getComputedStyle(cell) : null;
    const page = style ? parseFloat(style.minHeight) : NaN;
    if (!figure || !(page > 0)) return base;
    const others = figure.offsetHeight - plot.offsetHeight;
    const room = page - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - others;
    return clamp(Math.floor(room), base, Math.max(base, most));
  }
  // 그 높이는 그림의 폭이 그대로여도 달라진다(observeWidth에는 걸리지 않는다): 창의 높이가 바뀔 때, 칸 안의 "표로 보기"를
  // 펼치거나 닫을 때, 글꼴이 늦게 도착해 캡션의 줄 수가 바뀔 때. 그때마다 다시 그리게 한다.
  // 누르는 순간(click)에도 예약하는 까닭: toggle은 표가 이미 한 번 그려진 뒤에 온다. 그 한 장면 동안 칸이 한 쪽보다
  // 길어져 스크롤 스냅이 화면을 칸의 끝으로 밀어 버린다. click에서 예약하면 표와 그림이 같은 장면에 바뀐다.
  function onPageFill(plot, redraw) {
    const cell = plot.closest(".stage__chart");
    if (!cell) return;
    let queued = 0;
    const ask = () => { if (!queued) queued = global.requestAnimationFrame(() => { queued = 0; redraw(); }); };
    cell.querySelectorAll("details").forEach((fold) => {
      fold.addEventListener("toggle", ask);
      const summary = fold.querySelector("summary");
      if (summary) summary.addEventListener("click", ask);
    });
    global.addEventListener("resize", ask);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(ask);
  }

  // ── 색 ────────────────────────────────────────────────
  // 색은 styles.css의 토큰이 유일한 원본이다. JS는 값을 읽어 오기만 한다(캔버스도 마찬가지).
  // 캔버스는 프레임마다 여러 번 묻는다. 계산된 스타일을 매번 새로 읽지 않도록 기억해 두고,
  // 토큰 값이 달라질 수 있는 때(인쇄, 색 구성·고대비 전환)에만 비운다. 없는 토큰은 ""이다.
  const tokenCache = new Map();
  function token(name) {
    if (!tokenCache.has(name)) tokenCache.set(name, getComputedStyle(document.documentElement).getPropertyValue(name).trim());
    return tokenCache.get(name);
  }
  const forgetTokens = () => tokenCache.clear();
  global.addEventListener("beforeprint", forgetTokens);
  global.addEventListener("afterprint", forgetTokens);
  if (global.matchMedia) {
    ["(prefers-color-scheme: dark)", "(forced-colors: active)", "(prefers-contrast: more)"].forEach((query) => {
      const list = global.matchMedia(query);
      if (list.addEventListener) list.addEventListener("change", forgetTokens);
    });
  }

  // 읽을 수 있는 꼴: #rrggbb, #rgb, rgb(…). 그 밖(oklch, color-mix, 색 이름)은 null.
  function parseColor(value) {
    const text = String(value || "").trim();
    const hex = text.replace("#", "");
    if (/^[0-9a-f]{6}$/i.test(hex)) return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
    if (/^[0-9a-f]{3}$/i.test(hex)) return hex.split("").map((ch) => parseInt(ch + ch, 16));
    if (/^rgba?\(/i.test(text)) {
      const parts = (text.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) return parts;
    }
    return null;
  }

  // 여러 빛을 세기로 가중해 섞는다. 방을 채우는 빛의 색처럼 "지금 켜진 것들의 합"이 필요할 때 쓴다.
  // 읽지 못하는 색이 하나라도 섞이면 fallback을 돌려준다. 조용히 검정으로 섞이면 틀린 줄도 모른다.
  function mixColors(entries, fallback) {
    const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
    if (!(total > 0)) return fallback;
    const sum = [0, 0, 0];
    for (const entry of entries) {
      const channels = parseColor(entry.color);
      if (!channels) {
        warnOnce("mixColors가 읽지 못하는 색입니다: " + entry.color + " (여섯 자리 16진수나 rgb()로 적습니다)");
        return fallback;
      }
      channels.forEach((channel, at) => { sum[at] += channel * entry.weight; });
    }
    return "rgb(" + sum.map((channel) => Math.round(channel / total)).join(" ") + ")";
  }

  // 같은 클래스의 애니메이션을 다시 튼다(문장이 바뀌었을 때, 줄의 값이 바뀌었을 때).
  // 클래스를 떼었다 붙이는 사이에 브라우저가 한 번 계산해야 다시 튼다. 한 번의 조작이 여러 곳을 깜빡이므로
  // 호출마다 계산을 강제하지 않고, 같은 순간의 요청을 모아 한 번만 계산시킨다.
  const flashQueue = [];
  function runFlash() {
    const batch = flashQueue.splice(0);
    batch.forEach(([node, className]) => node.classList.remove(className));
    void document.documentElement.offsetWidth;
    batch.forEach(([node, className]) => node.classList.add(className));
  }
  function flash(node, className) {
    if (!node) return;
    if (!flashQueue.length) global.queueMicrotask(runFlash);
    flashQueue.push([node, className]);
  }

  // 화면에 그려지고 있는가(display: none, hidden, 좁은 화면에서 감춘 것은 아니다).
  const isRendered = (node) => Boolean(node && node.isConnected && node.getClientRects().length);

  // 해보기가 "이것을 보라"고 짚는다. 잠깐 뒤에 스스로 풀린다.
  // 지금 화면에 없는 것(좁은 화면에서 감춘 수치 등)은 건너뛴다. 짚은 것들을 돌려준다.
  const pointTimers = new Map();
  function point(nodes, holdMs) {
    const shown = Array.from(nodes && nodes.nodeType ? [nodes] : nodes || []).filter(isRendered);
    // 앞서 짚은 것은 거둔다. 해보기를 잇달아 누르면 앞의 것까지 함께 빛나 무엇을 보라는지 흐려진다.
    pointTimers.forEach((timer, node) => { global.clearTimeout(timer); node.classList.remove("is-pointing"); });
    pointTimers.clear();
    shown.forEach((node) => {
      flash(node, "is-pointing");
      pointTimers.set(node, global.setTimeout(() => { node.classList.remove("is-pointing"); pointTimers.delete(node); }, holdMs || pointHoldMs));
    });
    return shown;
  }

  // 짚은 것들이 화면 밖이면 그리로 굴린다. 전부가 한 화면에 들어가면 전부를, 아니면 주인공(첫째)을 보인다.
  // 고정된 머리띠와, 한 단 화면에서 위에 붙어 다니는 장면에 가린 것도 화면 밖으로 친다.
  function reveal(nodes) {
    const list = nodes.filter(isRendered);
    if (!list.length) return;
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    const header = document.querySelector(".site-header");
    let top = header ? header.getBoundingClientRect().bottom : 0;
    const stage = list[0].closest(".stage");
    const view = stage ? stage.querySelector(".stage__view") : null;
    const sticks = Boolean(view) && global.getComputedStyle(view).position === "sticky";
    // 붙어 다니는 장면 안의 것(그림 속 주석, 결과 줄의 칸)은 무대가 화면에 있기만 하면 보인다.
    const free = sticks ? list.filter((node) => !view.contains(node)) : list;
    if (!free.length) {
      const box = view.getBoundingClientRect();
      if (box.top < top - 1 || box.bottom > global.innerHeight) stage.scrollIntoView({ block: "end", behavior });
      return;
    }
    if (sticks) top += view.offsetHeight;
    const span = (items) => items.reduce((box, node) => {
      const rect = node.getBoundingClientRect();
      return { top: Math.min(box.top, rect.top), bottom: Math.max(box.bottom, rect.bottom) };
    }, { top: Infinity, bottom: -Infinity });
    // 화면 아래에 붙어 다니는 띠([data-dock="bottom"]. 05의 조절 띠)가 가린 것도 화면 밖으로 친다.
    // 붙박이(sticky)는 제자리가 화면 아래에 있는 동안에만 붙는다. 제자리에 놓여 있을 때는 아무것도 가리지 않는다.
    const docks = Array.from(document.querySelectorAll('[data-dock="bottom"]')).filter(isRendered).map((node) => {
      const rect = node.getBoundingClientRect();
      const position = global.getComputedStyle(node).position;
      const floats = position === "sticky" || position === "fixed";
      return { node, rect, floats, stuck: floats && rect.bottom >= global.innerHeight - 1 && rect.top < global.innerHeight };
    });
    const under = (list) => global.innerHeight - list.reduce((most, dock) => Math.max(most, dock.rect.height), 0);
    const stuck = docks.filter((dock) => dock.stuck);
    // 쪽 넘김 화면의 계기반은 무대의 두 쪽 내내 붙어 있고, 한 쪽보다 길면 제 안에서 굴러간다(styles.css "6-1. 쪽 넘김").
    // 계기반 안의 것은 무대의 어느 쪽에서든 곁에 있으므로 페이지를 굴릴 자리 셈에서 빼고, 계기반 안에서만 보이게 굴린다.
    const rail = stage ? stage.querySelector(":scope > .stage__rail") : null;
    const railSticks = Boolean(rail) && global.getComputedStyle(rail).position === "sticky";
    const inRail = railSticks ? free.filter((node) => rail.contains(node)) : [];
    if (inRail.length) {
      const port = rail.getBoundingClientRect();
      const box = span(inRail);
      const low = port.bottom - railFadePx;
      const shift = box.top < port.top + revealPadPx ? box.top - port.top - revealPadPx
        : box.bottom > low ? Math.min(box.bottom - low, box.top - port.top - revealPadPx) : 0;
      if (shift) rail.scrollTo({ top: rail.scrollTop + shift, behavior });
      // 계기반만 가리킨다면 장면이 있는 1쪽으로 간다. 조절의 결과가 가장 먼저 드러나는 곳이 장면이다.
      // 이미 무대의 한 쪽에 있어 계기반이 보이면 그대로 둔다.
      if (inRail.length === free.length) {
        if (port.top >= top - 1 && port.bottom <= global.innerHeight + 1) return;
        global.scrollTo({ top: global.scrollY + stage.getBoundingClientRect().top - top, behavior });
        return;
      }
    }
    // 붙어 있는 띠 안의 것(띠의 조절)은 띠와 함께 이미 보인다.
    const loose = free.filter((node) => !inRail.includes(node) && !stuck.some((dock) => dock.node.contains(node)));
    if (!loose.length) return;
    // 보이는 구간은 top(머리띠와 붙박이 장면의 아래)부터 bottom(화면 아래, 또는 아래에 붙은 띠의 위)까지다.
    // 얼마나 굴릴지를 돌려준다. 이미 다 보이면 0.
    const plan = (bottom) => {
      const room = bottom - top;
      let box = span(loose);
      if (box.bottom - box.top > room - revealPadPx * 2) box = span([loose[0]]);
      if (box.top >= top && box.bottom <= bottom) return 0;
      // 들어가면 가운데에, 화면보다 크면 머리를 맞춘다.
      const fits = box.bottom - box.top <= room - revealPadPx * 2;
      return fits ? (box.top + box.bottom) / 2 - (top + room / 2) : box.top - top - revealPadPx;
    };
    let delta = plan(under(stuck));
    if (!delta) return;
    // 지금은 제자리에 있어도, 굴린 뒤에 화면 아래로 밀려나 붙게 될 띠라면 그 높이까지 비워 두고 다시 셈한다.
    const later = docks.filter((dock) => dock.stuck || (dock.floats && dock.rect.bottom - delta > global.innerHeight - 1));
    if (later.length > stuck.length) delta = plan(under(later));
    // scrollBy가 아니라 scrollTo인 까닭: scrollBy는 '방향이 있는 굴림'이라, 쪽 넘김(scroll-snap-stop: always)을 켠 화면에서는
    // 가는 길의 첫 쪽에 걸려 멈춘다(05). scrollTo는 닿을 자리만 말하므로 그 자리에서 가장 가까운 쪽에 붙는다.
    if (delta) global.scrollTo({ top: global.scrollY + delta, behavior });
  }

  // 해보기 단추 하나를 묶는다. 순서가 약속이다: 상태를 바꾸고 → 달라진 곳을 짚고 → 안 보이면 굴린다.
  //   WWS.bindTry(button, {
  //     apply()  { commit({ … }); },                      // 상태 '전체'를 정한다(슬라이더·토글까지)
  //     points() { return [띠의 칸, 그림 속 주석, 레일의 수치]; },   // 먼저 적은 것이 주인공. 감춘 것은 알아서 빠진다
  //     focus,                                             // (선택) 이어서 손이 갈 조절. 초점을 옮긴다
  //   });
  // points가 함수인 것은 apply가 다시 그린 '뒤'의 요소를 짚어야 하기 때문이다.
  function bindTry(button, options) {
    const o = options || {};
    button.addEventListener("click", () => {
      if (o.apply) o.apply();
      const shown = point(o.points ? o.points() : []);
      // 짚은 것이 화면 밖이면 굴려서 보인다. 좁은 화면에서 단추는 그림보다 한참 아래에 있다.
      // 짚은 순서(points가 적은 순서)를 지킨다. 첫째가 주인공이다.
      reveal(shown);
      if (o.focus) {
        // 해설 문장처럼 본래 초점을 받지 않는 요소도 받을 수 있게 한다(탭 순서에는 넣지 않는다).
        if (!o.focus.hasAttribute("tabindex")) o.focus.setAttribute("tabindex", "-1");
        o.focus.focus({ preventScroll: true });
      }
    });
  }

  // "표로 보기" 같은 접힌 것을 펼쳤는데 내용이 화면 아래로 잘려 있으면 아무 일도 없었던 것처럼 보인다.
  // toggle은 위로 번지지 않아서 잡는 단계(capture)에서 듣는다.
  document.addEventListener("toggle", (event) => {
    const fold = event.target;
    if (!(fold instanceof Element) || !fold.matches("details.fold") || !fold.open) return;
    fold.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, true);

  // ── 바꾸기 직전 ───────────────────────────────────────────
  // 무엇이 달라졌는지 보이려면 직전 상태가 잠깐 남아야 한다(직전 곡선, 직전 값, 변화폭).
  //   const ghost = WWS.ghost(6000, redraw);
  //   ghost.keep(result, continuous);   // 상태를 바꾸기 '전에' 지금 결과를 맡긴다
  //   ghost.settle();                   // 끌기가 끝났다(슬라이더의 onChange에서 부른다)
  //   ghost.previous                    // 남아 있는 동안은 맡긴 값, 지나면 null
  function ghost(holdMs, onExpire) {
    let previous = null;
    let timer = 0;
    let dragging = false;
    return {
      get previous() { return previous; },
      // continuous: 슬라이더처럼 연달아 들어오는 변경. 끄는 동안에는 끌기 '시작한 때'의 값을 붙들어 둔다.
      // 매 틱마다 갈아 끼우면 직전이 손끝을 바로 뒤따라와 아무것도 비교할 수 없다.
      // 붙드는 기준은 "아직 남아 있는가"가 아니라 "같은 끌기인가"다. 남아 있는지로 따지면
      // 단추를 누른 직후에 끈 슬라이더가 단추 '이전'의 값을 직전이라고 내놓는다.
      keep(snapshot, continuous) {
        if (!(continuous && dragging)) previous = snapshot;
        dragging = Boolean(continuous);
        global.clearTimeout(timer);
        timer = global.setTimeout(() => { timer = 0; dragging = false; previous = null; if (onExpire) onExpire(); }, holdMs || ghostHoldMs);
      },
      // 끌기가 끝났다. 다음 연속 변경은 새 끌기이므로 그때의 값이 직전이 된다. 남은 시간은 건드리지 않는다.
      settle() { dragging = false; },
      clear() { global.clearTimeout(timer); timer = 0; dragging = false; previous = null; },
    };
  }

  // 변화폭 자리(.delta)를 채운다. 같은 이름의 자리가 여러 곳(레일의 큰 수치, 좁은 화면의 띠)에 있어도 한 번에.
  //   WWS.showDelta(nodes, { from: 33, to: 67, unit: "%p", fromText: "33%", toText: "67%" });
  //   WWS.showDelta(nodes, null);        // 지운다
  // 견주는 것은 '화면에 적힌 글자'다. 글자가 같으면 바뀐 것이 없다(반올림 뒤에 숨은 차이는 알리지 않는다).
  // 한쪽이 숫자가 아니면(from/to 가 null: "없음", "잠들지 못함") 뺄 수 없으므로 "없음 → 104분"으로 적는다.
  function showDelta(nodes, change) {
    const list = Array.from(nodes && nodes.nodeType ? [nodes] : nodes || []);
    list.forEach((node) => {
      const diffEl = node.querySelector(".delta__diff");
      const wasEl = node.querySelector(".delta__was");
      if (!change || change.fromText === change.toText) { node.classList.remove("is-shown"); return; }
      const numeric = Number.isFinite(change.from) && Number.isFinite(change.to);
      const diff = numeric ? formatDelta(change.from, change.to, change.unit, change.digits) : "";
      const countable = numeric && diff !== "변화 없음";
      if (diffEl) diffEl.textContent = countable ? diff : change.fromText + " → " + change.toText;
      if (wasEl) wasEl.textContent = countable ? "직전 " + change.fromText : "";
      node.classList.add("is-shown");
    });
  }

  // ── 시간 ────────────────────────────────────────────────
  // rAF 루프. dt는 초 단위이고 0과 상한 사이다.
  // 아래 끝도 막는 것은 첫 프레임 때문이다. rAF가 주는 시각은 프레임이 '시작된' 때라서
  // start()에서 잰 시각보다 이를 수 있고, 그러면 dt가 음수가 되어 시간이 한 발 뒤로 간다.
  function loop(step) {
    let frame = 0;
    let last = 0;
    const tick = (now) => {
      const dt = clamp((now - last) / 1000, 0, maxFrameSeconds);
      last = now;
      frame = global.requestAnimationFrame(tick);
      step(dt, now);
    };
    return {
      get running() { return frame !== 0; },
      start() { if (frame) return; last = global.performance.now(); frame = global.requestAnimationFrame(tick); },
      stop() { global.cancelAnimationFrame(frame); frame = 0; },
    };
  }

  // 재생: from→to를 duration초에 지난다(rate 1일 때). 끝에 닿으면 멈추고, 끝에서 다시 누르면 처음부터다.
  // 탭을 떠나면 멈춘다. 돌아왔을 때 저 혼자 흘러가 있으면 무엇을 놓쳤는지 알 수 없다.
  // on(fn)은 등록하는 즉시 한 번 부른다(처음 상태를 그리도록).
  function playback(options) {
    const from = options.from;
    const to = options.to;
    const span = to - from;
    // 길이나 구간이 0이면 첫 프레임에 Infinity·NaN이 되어 화면 전체가 조용히 깨진다. 만들 때 알린다.
    if (!(span > 0)) throw new Error("WWS.playback: to는 from보다 커야 합니다.");
    if (!(options.duration > 0)) throw new Error("WWS.playback: duration은 0보다 큰 초여야 합니다.");
    const validRate = (value) => Number.isFinite(value) && value > 0;
    let time = from;
    let rate = validRate(options.rate) ? options.rate : 1;
    let held = 0;   // 반복 재생이 끝에 머문 시간(초)
    const listeners = [];
    const emit = () => listeners.forEach((fn) => fn(api));
    const update = (next) => { time = clamp(next, from, to); if (options.onUpdate) options.onUpdate(time); };

    const ticker = loop((dt) => {
      let next = time + (dt * rate * span) / options.duration;
      if (next >= to) {
        if (options.loop && options.loopHold > 0) {
          // 끝에서 잠깐 머문 뒤에 처음으로 돌아간다. 곧바로 돌아가면 마지막 장면(결과)을 볼 틈이 없다.
          held += dt;
          if (held < options.loopHold) { update(to); emit(); return; }
          next = from;
        } else if (options.loop) next = from + ((next - from) % span);
        else {
          update(to);
          ticker.stop();
          if (options.onEnd) options.onEnd();
          emit();
          return;
        }
      }
      held = 0;
      update(next);
      emit();
    });

    const api = {
      from, to,
      get time() { return time; },
      get playing() { return ticker.running; },
      get ended() { return !options.loop && time >= to; },
      get rate() { return rate; },
      get loop() { return Boolean(options.loop); },
      // 반복을 켜고 끈다. 끝에 서 있을 때 켜면 '처음부터'가 '재생'으로 바뀐다(끝이 없어졌으므로).
      setLoop(next) { options.loop = Boolean(next); emit(); },
      play() { if (time >= to) update(from); held = 0; ticker.start(); emit(); },
      pause() { if (!ticker.running) return; ticker.stop(); emit(); },
      toggle() { if (ticker.running) api.pause(); else api.play(); },
      seek(next) { if (!Number.isFinite(next)) return; update(next); emit(); },
      // 0이나 음수 배속은 받지 않는다(거꾸로 가는 재생은 없다). 멈추려면 pause()다.
      setRate(next) { if (!validRate(next)) return; rate = next; emit(); },
      // 페이지가 열리자마자 트는 재생은 이것으로만 부른다. 움직임 줄이기에서는 틀지 않는다.
      autoplay() { if (!prefersReducedMotion()) api.play(); },
      on(fn) { listeners.push(fn); fn(api); },
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) api.pause(); });
    return api;
  }

  // 재생 막대(.transport)를 재생에 묶는다. 문지르기는 범위 입력이라 방향키·Home·End가 그대로 된다.
  function bindTransport(root, play, options) {
    const o = options || {};
    const button = root.querySelector("[data-play]");
    const word = root.querySelector("[data-play-word]");
    const scrub = root.querySelector("[data-scrub]");
    const timeEl = root.querySelector("[data-time]");
    const rateEl = root.querySelector("[data-rate]");
    const loopEl = root.querySelector("[data-loop]");
    const format = o.format || String;
    // 간격은 range()로 바꿀 수 있다(길이가 달라지는 재생).
    let step = o.step || (play.to - play.from) / transportSteps;
    let bigStep = o.bigStep || step * transportBigFactor;
    // 손잡이가 방금 스스로 움직여 알린 값인가. 그때만 손잡이에 값을 되쓰지 않는다
    // (끄는 도중에 되쓰면 손잡이가 손끝에서 튄다). 그 밖의 모든 경우에는 반드시 되쓴다.
    // 예전에는 "초점이 손잡이에 있으면 되쓰지 않는다"로 갈랐는데, 그러면 큰 칸 이동(Shift+방향키, PageUp/Down)이나
    // 그래프를 끌어 옮긴 시각이 손잡이에 닿지 않아 손잡이와 시각이 따로 놀았다.
    let fromScrub = false;

    if (button) button.addEventListener("click", () => play.toggle());
    if (scrub) {
      scrub.min = play.from; scrub.max = play.to; scrub.step = step;
      // 손으로 시각을 옮기면 재생은 멈춘다. 손과 재생이 같은 손잡이를 두고 다투지 않게.
      scrub.addEventListener("input", () => {
        fromScrub = true;
        play.pause();
        play.seek(Number(scrub.value));
        fromScrub = false;
      });
      scrub.addEventListener("keydown", (event) => {
        const big = event.key === "PageUp" ? 1 : event.key === "PageDown" ? -1
          : event.shiftKey && event.key === "ArrowRight" ? 1 : event.shiftKey && event.key === "ArrowLeft" ? -1 : 0;
        if (!big) return;
        event.preventDefault();
        play.pause();
        play.seek(play.time + big * bigStep);
      });
    }
    if (rateEl) bindSegmented(rateEl, { onChange: (value) => play.setRate(Number(value)) });
    // 반복 단추(있는 재생 막대에만): 눌린 채면 끝에 닿았을 때 처음부터 다시 흐른다.
    if (loopEl) loopEl.addEventListener("click", () => play.setLoop(!play.loop));

    const paint = () => {
      const state = play.playing ? "playing" : play.ended ? "ended" : "paused";
      root.dataset.state = state;
      // 단추의 글자가 곧 누르면 일어날 일이다. 상태를 색이나 그림만으로 알리지 않는다.
      if (word) word.textContent = state === "playing" ? "일시정지" : state === "ended" ? "처음부터" : "재생";
      if (loopEl) loopEl.setAttribute("aria-pressed", String(Boolean(play.loop)));
      const text = format(play.time);
      if (timeEl) timeEl.textContent = text;
      if (scrub) {
        if (!fromScrub) scrub.value = String(play.time);
        scrub.style.setProperty("--pct", ((play.time - play.from) / (play.to - play.from)) * 100 + "%");
        scrub.setAttribute("aria-valuetext", text);
      }
    };
    play.on(paint);
    return {
      // 재생의 길이가 바뀌었을 때 부른다(play.from · play.to 를 다시 읽어 손잡이의 범위를 고친다). 간격도 함께 바꿀 수 있다:
      // range({ step, bigStep }). 시각을 옮기기 '전에' 부른다. 뒤에 부르면 새 시각이 손잡이의 옛 범위에 잘린다.
      range(next) {
        const n = next || {};
        if (n.step > 0) step = n.step;
        else if (!o.step) step = (play.to - play.from) / transportSteps;
        if (n.bigStep > 0) bigStep = n.bigStep;
        else if (!o.bigStep) bigStep = step * transportBigFactor;
        if (scrub) { scrub.min = play.from; scrub.max = play.to; scrub.step = step; }
        // 지금 시각이 새 범위 안이면 손잡이와 시각 글자를 바로 맞춘다. 밖이면 건드리지 않는다:
        // 곧 페이지가 시각을 옮길 것이고(그때 다시 그린다), 범위 밖의 시각으로 format을 부르면 페이지의 표기 함수가 넘어질 수 있다.
        if (play.time >= play.from && play.time <= play.to) paint();
      },
    };
  }

  // ── 그림 ────────────────────────────────────────────────
  // 캔버스: 선명도는 기기 배율로, 좌표는 CSS 픽셀로. 크기가 바뀌면 다시 맞추고 알린다.
  // 캔버스의 크기는 CSS가 준다(.scene__frame 안에서는 저절로 꽉 찬다. 그 밖에서는 폭과 높이를 적는다).
  function canvas(node, options) {
    const ctx = node.getContext("2d");
    const view = { ctx, width: 0, height: 0, dpr: 1 };
    const fit = () => {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const dpr = Math.min(global.devicePixelRatio || 1, maxCanvasDpr);
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      // 같은 크기면 건드리지 않는다. width를 다시 쓰면 그림이 지워진다.
      if (width === view.width && height === view.height && dpr === view.dpr) return;
      view.dpr = dpr;
      view.width = width;
      view.height = height;
      node.width = Math.round(width * dpr);
      node.height = Math.round(height * dpr);
      // CSS가 크기를 주지 않은 캔버스는 방금 적은 픽셀 수만큼 스스로 커진다. 그러면 다시 재고, 또 커진다
      // (배율 2에서 폭주한다). 한 번이라도 따라 커지면 잰 크기로 못 박는다.
      const after = node.getBoundingClientRect();
      if (Math.abs(after.width - box.width) > 1 || Math.abs(after.height - box.height) > 1) {
        node.style.width = width + "px";
        node.style.height = height + "px";
        warnOnce("캔버스에 CSS 크기가 없어 지금 크기로 고정했습니다. CSS로 폭과 높이를 주어야 화면 폭을 따라갑니다.");
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (options && options.onResize) options.onResize(view);
    };
    if ("ResizeObserver" in global) new ResizeObserver(fit).observe(node);
    else global.addEventListener("resize", fit);
    fit();
    return view;
  }

  // 장면 SVG 위에 얹는 HTML(이름표 .pin, 주석 .note)의 자리를 장면 좌표로 잡는다.
  // 글자를 SVG 밖에 두는 것은 그림이 줄어도 글자는 줄어들지 않게 하려는 것이다.
  //   const over = WWS.overlay(svg);
  //   over.place(node, { x, y });                  // 닻 = 이름표의 '점 한가운데', 주석의 '지시선 끝'
  //   over.place(note, { x, y }, { fit: "flip" });  // 자리가 모자라면 반대쪽으로 뒤집고, 그래도 안 되면 감춘다("hide"는 바로 감춘다)
  //   over.setView({ x, y, width, height });       // 좁은 화면용으로 viewBox를 바꾼다. 놓아 둔 것들이 따라온다
  //   over.toPixel({ x, y })                       // 장면 좌표 → SVG 상자 기준 CSS 픽셀(캔버스에 맞춰 그릴 때)
  function overlay(svg) {
    const placed = new Map();   // 요소 → { at, fit }
    function put(node, at) {
      const box = svg.viewBox.baseVal;
      node.style.setProperty("--x", (((at.x - box.x) / box.width) * 100).toFixed(2) + "%");
      node.style.setProperty("--y", (((at.y - box.y) / box.height) * 100).toFixed(2) + "%");
    }
    // 글자가 장면 가장자리에서 잘리는가. 잘리면 뒤집어 보고, 그래도 잘리면 감춘다(반쯤 잘린 글자가 가장 나쁘다).
    function settle(node, fit) {
      node.removeAttribute("data-flip");
      node.removeAttribute("data-fit");
      if (!node.getClientRects().length) return;   // CSS가 감춘 폭에서는 잴 것이 없다
      const room = svg.getBoundingClientRect();
      const inside = () => {
        const box = node.getBoundingClientRect();
        return box.left >= room.left - 0.5 && box.right <= room.right + 0.5;
      };
      if (inside()) return;
      if (fit === "flip") {
        node.dataset.flip = "true";
        if (inside()) return;
        node.removeAttribute("data-flip");
      }
      node.dataset.fit = "false";
    }
    const refit = () => placed.forEach((entry, node) => { if (entry.fit) settle(node, entry.fit); });
    let observing = false;
    return {
      place(node, at, options) {
        const fit = options && options.fit ? options.fit : null;
        placed.set(node, { at, fit });
        put(node, at);
        if (!fit) return;
        settle(node, fit);
        // 폭이 바뀌면 다시 잰다. 자리는 백분율이라 스스로 따라오지만 '들어가는가'는 폭마다 답이 다르다.
        if (!observing && "ResizeObserver" in global) { observing = true; new ResizeObserver(refit).observe(svg); }
      },
      setView(view) {
        svg.setAttribute("viewBox", [view.x, view.y, view.width, view.height].join(" "));
        placed.forEach((entry, node) => put(node, entry.at));
        refit();
      },
      toPixel(at) {
        // 실제 변환 행렬로 구한다. preserveAspectRatio로 그림이 잘리거나 여백이 생긴 때에도 맞는다.
        const matrix = svg.getScreenCTM();
        const box = svg.getBoundingClientRect();
        if (!matrix) return { x: 0, y: 0 };
        return { x: matrix.a * at.x + matrix.c * at.y + matrix.e - box.left, y: matrix.b * at.x + matrix.d * at.y + matrix.f - box.top };
      },
    };
  }

  // ══ 그래프 도구 ═════════════════════════════════════════════
  // 큰 그리기 함수 하나가 아니라 작은 조각들이다. 장면마다 그래프의 생김새가 달라서,
  // 조각을 골라 자기 draw()를 짓는다. 본보기는 light.js의 drawChart.

  function scale(d0, d1, r0, r1) {
    const fn = (value) => r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
    fn.invert = (px) => d0 + ((px - r0) / (r1 - r0)) * (d1 - d0);
    fn.domain = [d0, d1];
    fn.range = [r0, r1];
    return fn;
  }

  // 그릴 판을 새로 만든다. 폭은 컨테이너의 실제 픽셀 폭이다. viewBox로 줄이지 않으므로 글자는 언제나 제 크기다.
  function frame(container, options) {
    const o = options || {};
    const margin = Object.assign({}, defaultMargin, o.margin);
    const width = Math.round(container.clientWidth);
    const height = o.height || defaultChartHeight;
    // 값은 십자선(슬라이더 역할)과 "표로 보기"가 읽어 준다. 그림 자체는 보조기기에서 감춘다.
    const svg = create("svg", { width, height, viewBox: "0 0 " + width + " " + height, "aria-hidden": "true", focusable: "false" });
    const old = container.querySelector(":scope > svg");
    if (old) old.replaceWith(svg); else container.prepend(svg);
    const plot = { left: margin.left, right: width - margin.right, top: margin.top, bottom: height - margin.bottom };
    plot.width = plot.right - plot.left;
    plot.height = plot.bottom - plot.top;
    const add = (tag, attrs, text) => { const node = create(tag, attrs, text); svg.append(node); return node; };
    return { svg, width, height, plot, add, layer: (className) => add("g", { class: className }) };
  }
  // 판(frame)을 받는 조각과 SVG 요소를 받는 조각이 섞여 있으면 번번이 틀린다. 둘 다 받는다.
  const hostOf = (target) => target.svg || target;

  const px = (value) => value.toFixed(1);
  // 점 배열([[x, y], …], 이미 픽셀)을 꺾은선으로.
  const line = (points) => points.map((p, at) => (at ? "L" : "M") + px(p[0]) + " " + px(p[1])).join("");
  function sample(fn, from, to, step, x, y) {
    const points = [];
    for (let value = from; value <= to + 1e-9; value += step) points.push([x(value), y(fn(value))]);
    return points;
  }
  // 함수를 훑어 꺾은선으로. step은 자료 단위다.
  const linePath = (fn, from, to, step, x, y) => line(sample(fn, from, to, step, x, y));
  // 면: 점 배열과 바닥의 픽셀 높이.
  const area = (points, baseY) => (points.length ? line(points) + "L" + px(points[points.length - 1][0]) + " " + px(baseY) + "L" + px(points[0][0]) + " " + px(baseY) + "Z" : "");
  const areaPath = (fn, from, to, step, x, y, baseValue) => area(sample(fn, from, to, step, x, y), y(baseValue || 0));
  // 계단선: 값이 다음 점까지 유지된다(수면 단계처럼 '상태'를 그릴 때).
  const step = (points) => points.map((p, at) => (at ? "H" + px(p[0]) + "V" + px(p[1]) : "M" + px(p[0]) + " " + px(p[1]))).join("");

  // 가로축. ticks = [{ value, label }]. grid를 켜면 눈금마다 세로 헤어라인도 긋는다(기본은 긋지 않는다).
  function axisX(fr, options) {
    const g = fr.layer("c-axis-x");
    const { plot } = fr;
    const x = options.scale;
    g.append(create("line", { class: "c-axis", x1: plot.left, x2: plot.right, y1: plot.bottom, y2: plot.bottom }));
    options.ticks.forEach((tick) => {
      const at = x(tick.value);
      if (options.grid) g.append(create("line", { class: "c-grid", x1: at, x2: at, y1: plot.top, y2: plot.bottom }));
      g.append(create("line", { class: "c-axis", x1: at, x2: at, y1: plot.bottom, y2: plot.bottom + tickLength }));
      if (tick.label !== undefined && tick.label !== "") {
        g.append(create("text", { class: "c-num", x: at, y: plot.bottom + tickLabelDrop, "text-anchor": "middle" }, tick.label));
      }
    });
    return g;
  }

  // 세로축. 눈금 값은 조작해도 움직이지 않아야 한다(범위를 고정해 넘긴다).
  // ticks의 '첫 값'을 바닥선(진한 축선)으로 긋는다. 첫 값이 바닥이 아니거나 axisX가 이미 바닥을 그었으면 baseline: false.
  function axisY(fr, options) {
    const g = fr.layer("c-axis-y");
    const { plot } = fr;
    const y = options.scale;
    const format = options.format || String;
    options.ticks.forEach((value, at) => {
      const py = y(value);
      g.append(create("line", { class: at === 0 && options.baseline !== false ? "c-axis" : "c-grid", x1: plot.left, x2: plot.right, y1: py, y2: py }));
      g.append(create("text", { class: "c-num", x: plot.left - axisLabelGap, y: py + textBaselineShift, "text-anchor": "end" }, format(value)));
    });
    return g;
  }

  // 시각 눈금: every 시간마다 이름을 붙이고, 그 사이는 눈금만 긋는다.
  function hourTicks(from, to, every) {
    const ticks = [];
    for (let hour = Math.ceil(from); hour <= to + 1e-9; hour += 1) {
      ticks.push({ value: hour, label: (hour - Math.ceil(from)) % (every || 1) === 0 ? formatHour(hour) : "" });
    }
    return ticks;
  }

  // 이름표 겹침 풀기: y가 가까운 것들을 minGap만큼 벌린다. 순서는 지키고, bounds 안에 가둔다.
  // 받은 항목의 사본을 받은 순서대로 돌려준다(y만 달라진다).
  function dodge(labels, minGap, bounds) {
    const sorted = labels.map((label, at) => ({ at, item: Object.assign({}, label) })).sort((a, b) => a.item.y - b.item.y);
    const ys = sorted.map((entry) => entry.item);
    for (let at = 1; at < ys.length; at += 1) {
      if (ys[at].y - ys[at - 1].y < minGap) ys[at].y = ys[at - 1].y + minGap;
    }
    if (bounds && ys.length) {
      const over = ys[ys.length - 1].y - bounds[1];
      if (over > 0) ys.forEach((label) => { label.y -= over; });
      for (let at = ys.length - 2; at >= 0; at -= 1) {
        if (ys[at + 1].y - ys[at].y < minGap) ys[at].y = ys[at + 1].y - minGap;
      }
      if (ys[0].y < bounds[0]) ys.forEach((label, at) => { label.y = Math.max(label.y, bounds[0] + at * minGap); });
    }
    return sorted.sort((a, b) => a.at - b.at).map((entry) => entry.item);
  }

  // 그 상자(픽셀) 안으로 곡선이 지나가는가. 이름표·주석을 놓기 전에 자리가 비었는지 물어본다.
  //   box = { x, y, width, height },  curves = [fn(자료 x) → 자료 y],  x·y = 눈금
  function clear(box, curves, x, y) {
    for (let at = 0; at <= clearSamples; at += 1) {
      const pxAt = box.x + (box.width * at) / clearSamples;
      const value = x.invert(pxAt);
      for (const fn of curves) {
        const py = y(fn(value));
        if (py > box.y - clearPadPx && py < box.y + box.height + clearPadPx) return false;
      }
    }
    return true;
  }

  // 그림 속 주석: 가는 지시선 + 명조 한마디. 도판 하나에 셋까지만 단다.
  //   target = 판(frame) 또는 그 안의 SVG 요소
  //   x, y   = 가리키는 점(픽셀)   dx, dy = 글자까지의 거리   lines = ["첫 줄", "둘째 줄"]
  //   anchor = "start" | "end" | "middle"
  function note(target, options) {
    const { x, y, dx, dy } = options;
    const lines = [].concat(options.lines || options.text);
    const anchor = options.anchor || (dx < 0 ? "end" : "start");
    const tx = x + dx;
    const ty = y + dy;
    const g = create("g", { class: "c-note" + (options.className ? " " + options.className : "") });
    // 지시선은 글자 앞에서 멈춘다. 글자를 뚫고 지나가면 읽히지 않는다.
    const gap = anchor === "middle" ? 0 : anchor === "end" ? noteLeadGap : -noteLeadGap;
    const textY = ty - ((lines.length - 1) * noteLineHeight) / 2 + textBaselineShift;
    g.append(
      create("line", { class: "c-note__lead", x1: x, y1: y, x2: tx + gap, y2: anchor === "middle" ? ty - Math.sign(dy) * (lines.length * noteLineHeight) / 2 : ty }),
      create("circle", { class: "c-note__dot", cx: x, cy: y, r: noteDotRadius })
    );
    const text = create("text", { class: "c-note__text c-halo", x: tx, y: textY, "text-anchor": anchor });
    lines.forEach((content, at) => text.append(create("tspan", { x: tx, dy: at ? noteLineHeight : 0 }, content)));
    g.append(text);
    hostOf(target).append(g);
    return g;
  }

  // 구간 띠: "이 시각부터 이 시각까지"를 옅은 면과 위쪽의 굵은 선으로 표시한다(빛 노출, 술이 남아 있는 동안 …).
  //   WWS.chart.band(fr, { from: x(21), to: x(23), tone: "var(--d-wake)" });   // from·to는 픽셀
  // 색은 선이 싣고 면은 자리만 말한다. 면을 짙게 칠하면 남색 바탕에서 탁한 덩어리가 되어 곡선을 가린다.
  function band(fr, options) {
    const { plot } = fr;
    const left = Math.min(options.from, options.to);
    const width = Math.abs(options.to - options.from);
    const g = fr.layer("c-band-g");
    if (options.tone) g.setAttribute("style", "--tone: " + options.tone);
    g.append(create("rect", { class: "c-band" + (options.className ? " " + options.className : ""), x: left, y: plot.top, width, height: plot.height }));
    // 위쪽 선은 있을 때만 붙인다. append(null)은 아무것도 안 붙이는 것이 아니라 "null"이라는 글자 마디를 붙인다
    // (눈에는 안 보여도 보조 기술과 대비 검사에 잡혔다).
    if (options.cap !== false) g.append(create("line", { class: "c-band__cap", x1: left, x2: left + width, y1: plot.top, y2: plot.top }));
    return g;
  }

  // '지금' 세로선. 재생하는 장면마다 손으로 그리던 것이다. 한 번 그려 두고 옮기기만 한다
  // (프레임마다 그래프를 통째로 다시 그리지 않도록 transform으로 민다).
  //   const now = WWS.chart.nowLine(fr, { grip: true, label: "지금" });
  //   now.move(x(time));          // 픽셀
  //   now.label("23:44");         // 선 위의 글자를 바꾼다(재생하며 시각을 적을 때). 처음에 label을 주지 않았어도 된다
  // labelClass 로 글자의 모양을 더한다(예: "c-strong c-num"). 글자는 선과 함께 움직인다.
  function nowLine(fr, options) {
    const o = options || {};
    const { plot } = fr;
    const g = fr.layer("c-now-line");
    g.append(create("line", { class: "c-now", x1: 0, x2: 0, y1: plot.top, y2: plot.bottom }));
    // 손잡이는 "이 선은 끌 수 있다"는 표시다. hover의 scrub 모드와 함께 쓸 때만 켠다.
    if (o.grip) g.append(create("circle", { class: "c-now__grip", cx: 0, cy: plot.top, r: nowGripRadius }));
    let labelNode = null;
    const writeLabel = (text) => {
      if (!labelNode) {
        // 손잡이가 있으면 글자를 그 위로 더 띄운다. 같은 높이에 두면 손잡이 동그라미가 글자의 아랫도리를 덮는다.
        const lift = o.grip ? nowGripLabelLift : nowLabelLift;
        labelNode = create("text", { class: "c-label c-halo" + (o.labelClass ? " " + o.labelClass : ""), x: 0, y: plot.top - lift, "text-anchor": "middle" }, "");
        g.append(labelNode);
      }
      labelNode.textContent = text;
    };
    if (o.label) writeLabel(o.label);
    const api = {
      node: g,
      move(at) { g.setAttribute("transform", "translate(" + px(clamp(at, plot.left, plot.right)) + " 0)"); },
      label(text) { writeLabel(text === undefined || text === null ? "" : String(text)); },
    };
    api.move(o.at === undefined ? plot.left : o.at);
    return api;
  }

  // 값 읽기 말풍선. 여러 계열을 한 상자에 적고, 가장자리에서는 반대쪽으로 뒤집힌다.
  //   rows = [{ key: "line" | "ref" | "ghost" | "band" | "dot", tone: "var(--d-clock)", name, value, text }]
  // 계열은 글자 색이 아니라 견본(선·점선·면)으로 가른다. key를 비우면 "line"이다.
  // 값이 숫자가 아니라 말("깊은 잠", "꺼짐")이면 text: true. 숫자용 고정폭 글꼴 대신 본문 글꼴로 적는다.
  // 같은 값을 십자선(슬라이더)의 aria-valuetext가 읽어 주므로 상자 자체는 보조기기에서 감춘다.
  function tip(container) {
    const box = el("div", { class: "chart-tip", hidden: true, "aria-hidden": "true" });
    container.append(box);
    return {
      node: box,
      // options.avoid = { x, y, width, height } (픽셀): 가리면 안 되는 글자의 자리. 겹치면 반대쪽으로 넘긴다.
      show(x, y, title, rows, options) {
        box.replaceChildren(
          el("div", { class: "chart-tip__time", text: title }),
          ...rows.map((row) => el("div", { class: "chart-tip__row" }, [
            el("span", { class: "key key--" + (row.key || "line"), style: row.tone ? "--tone: " + row.tone : null }),
            el("span", { text: row.name }),
            el("b", { class: row.text ? "is-text" : null, text: row.value }),
          ]))
        );
        box.hidden = false;
        const room = container.clientWidth;
        const width = box.offsetWidth;
        const height = box.offsetHeight;
        const leftFor = (flipped) => clamp(flipped ? x - tipGap - width : x + tipGap, 0, Math.max(0, room - width));
        const avoid = options && options.avoid;
        const covers = (left) => Boolean(avoid) && left < avoid.x + avoid.width && left + width > avoid.x && y < avoid.y + avoid.height && y + height > avoid.y;
        let flip = x + tipGap + width > room;
        // 말풍선이 그림 속 글자(간격의 숫자 등)를 덮으면, 읽으려던 값을 읽는 도구가 가린다. 반대쪽이 비어 있으면 넘긴다.
        if (covers(leftFor(flip)) && !covers(leftFor(!flip))) flip = !flip;
        // 십자선이 그 글자 바로 곁을 지나면 어느 쪽으로 넘겨도 덮는다. 그때는 글자 아래로 내린다.
        const top = covers(leftFor(flip)) ? avoid.y + avoid.height + tipGap : y;
        box.style.left = leftFor(flip) + "px";
        box.style.top = top + "px";
      },
      hide() { box.hidden = true; },
    };
  }

  // 그래프에서 값 읽기(십자선). 포인터와 키보드가 같은 일을 한다.
  //   mode "read"  : 올리면(터치는 톡 누르거나 가로로 밀면) 보이고 떠나면 사라진다. 초점이 오면 start에서 시작한다.
  //   mode "scrub" : 끌어서 옮기고, 놓아도 그 자리에 남는다('지금' 세로선. playback.seek에 물린다). step 단위로 붙는다.
  // 키보드 약속: 좌우(위아래도 같다) = 한 칸, Shift+좌우·PageUp(늘림)/PageDown(줄임) = 큰 칸, Home/End = 양 끝, Esc = 닫기(read).
  // 역할은 슬라이더다. 방향키로 값을 옮기며 읽는 물건이고, 옮길 때마다 aria-valuetext가 읽힌다.
  // 한 컨테이너에는 하나만 건다. 둘을 걸면 역할·초점·키가 겹쳐 뒤에 건 것이 앞의 것을 덮는다.
  // 그래프 둘을 한 시각으로 읽으려면 둘을 감싼 요소에 하나를 걸고 onChange에서 양쪽을 그린다.
  const hovered = new WeakSet();
  function hover(container, options) {
    const o = options;
    if (hovered.has(container)) warnOnce("같은 요소에 WWS.chart.hover를 두 번 걸었습니다. 한 컨테이너에는 하나만 겁니다.");
    hovered.add(container);
    const scrub = o.mode === "scrub";
    // 간격은 range()로 바꿀 수 있다(하룻밤 ↔ 7일처럼 한 칸의 크기가 달라지는 그림).
    let stepSize = o.step || 1;
    let bigStep = o.bigStep || stepSize * hoverBigFactor;
    const startValue = o.start === undefined ? o.from : o.start;
    // scrub은 따로 정하지 않아도 step에 붙는다. 붙지 않으면 끌어 놓은 자리(21.3742…)와
    // 방향키가 옮기는 자리가 서로 다른 격자에 놓여, 한 칸 옮겨도 눈금에 맞지 않는다.
    const snapUnit = () => (typeof o.snap === "number" ? o.snap : scrub && o.snap !== false ? stepSize : 0);
    const snap = typeof o.snap === "function" ? o.snap
      : (value) => { const unit = snapUnit(); return unit ? o.from + Math.round((value - o.from) / unit) * unit : value; };
    let value = scrub ? startValue : null;
    let dragging = false;
    let downAt = null;
    let lastTouch = false;

    container.tabIndex = 0;
    container.setAttribute("role", "slider");
    container.setAttribute("aria-orientation", "horizontal");
    container.setAttribute("aria-valuemin", o.from);
    container.setAttribute("aria-valuemax", o.to);
    // 세로로 미는 손가락은 페이지를 굴리고, 가로로 미는 손가락만 값을 옮긴다.
    container.style.touchAction = "pan-y";

    function describe() {
      // 닫혀 있어도 슬라이더는 값을 가져야 한다. 비워 두면 보조기기가 이름만 읽고 무엇을 할 수 있는지 알리지 못한다.
      if (value === null) {
        container.setAttribute("aria-valuenow", startValue);
        container.setAttribute("aria-valuetext", o.closedText || "닫힘. 좌우 방향키로 값을 읽습니다.");
        return;
      }
      container.setAttribute("aria-valuenow", value);
      if (o.format) container.setAttribute("aria-valuetext", o.format(value));
      else container.removeAttribute("aria-valuetext");
    }
    function set(next, silent, raw) {
      const cleaned = next === null || !Number.isFinite(next) ? null : clamp(raw ? next : snap(next), o.from, o.to);
      if (scrub && cleaned === null) return;
      if (cleaned === value) return;
      value = cleaned;
      describe();
      if (!silent && o.onChange) o.onChange(value);
    }
    const fromEvent = (event) => o.toValue(event.clientX - container.getBoundingClientRect().left);

    container.addEventListener("pointerdown", (event) => {
      // 오른쪽·가운데 단추는 값을 옮기지 않는다(메뉴를 열려다 시각이 바뀌면 안 된다).
      if (event.pointerType === "mouse" && event.button !== 0) return;
      lastTouch = event.pointerType === "touch";
      downAt = { x: event.clientX, y: event.clientY, touch: lastTouch };
      if (lastTouch) return;   // 터치는 톡 누른 것인지 굴리려는 것인지 아직 모른다
      if (scrub) { dragging = true; container.setPointerCapture(event.pointerId); }
      set(fromEvent(event));
    });
    container.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || scrub) {
        // 터치는 가로로 충분히 움직인 뒤에야 잡는다. 그 전에는 스크롤일 수 있다.
        if (!dragging && downAt && downAt.touch && Math.abs(event.clientX - downAt.x) > dragSlopPx) {
          dragging = true;
          container.setPointerCapture(event.pointerId);
        }
        if (dragging) set(fromEvent(event));
        return;
      }
      lastTouch = false;
      set(fromEvent(event));
    });
    const release = () => { dragging = false; downAt = null; };
    container.addEventListener("pointerup", (event) => {
      // 톡 누르기만 한 터치도 그 자리로 옮긴다(읽기에서는 그 자리의 값을 보인다).
      if (downAt && downAt.touch && !dragging) set(fromEvent(event));
      release();
    });
    container.addEventListener("pointercancel", release);
    // 잡고 있던 포인터를 브라우저가 가져가면(창 전환, 제스처) pointerup이 오지 않는다. 끌기 상태로 남지 않게 푼다.
    container.addEventListener("lostpointercapture", release);
    container.addEventListener("pointerleave", (event) => {
      // 터치는 손가락을 떼는 순간 '떠난' 것이 된다. 그때 닫으면 톡 눌러 읽을 수가 없다. 터치는 바깥을 누를 때 닫는다.
      if (scrub || event.pointerType === "touch" || document.activeElement === container) return;
      set(null);
    });
    if (!scrub) {
      document.addEventListener("pointerdown", (event) => {
        if (lastTouch && value !== null && !container.contains(event.target)) { lastTouch = false; set(null); }
      });
    }

    container.addEventListener("keydown", (event) => {
      const base = value === null ? startValue : value;
      const big = event.shiftKey ? bigStep : stepSize;
      let next;
      if (event.key === "ArrowRight" || event.key === "ArrowUp") next = base + big;
      else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = base - big;
      else if (event.key === "PageUp") next = base + bigStep;
      else if (event.key === "PageDown") next = base - bigStep;
      else if (event.key === "Home") next = o.from;
      else if (event.key === "End") next = o.to;
      else if (event.key === "Escape" && !scrub) { set(null); return; }
      else return;
      event.preventDefault();
      set(next);
    });
    if (!scrub) {
      // 눌러서 온 초점은 누른 자리를 읽어야 한다. start로 덮으면 톡 누른 자리가 아니라 시작점이 읽힌다.
      container.addEventListener("focus", () => { if (value === null && !downAt) set(startValue); });
      container.addEventListener("blur", () => set(null));
    }
    describe();
    return {
      get value() { return value; },
      // 바깥(재생)에서 값을 밀어 넣을 때. onChange를 다시 부르지 않고, 격자에 붙이지도 않는다(재생은 매끄럽게 흐른다).
      set(next) { set(next, true, true); },
      // 범위나 간격이 바뀔 때(기간을 하룻밤에서 7일로 늘리는 등). 준 것만 바꾼다: range({ to: 168 }), range({ step: 0.25, bigStep: 1 }).
      // 보조기기가 읽는 최솟값 · 최댓값도 함께 고친다. 지금 값이 새 범위 밖이면 조용히 끝으로 당긴다(onChange는 부르지 않는다).
      range(next) {
        const n = next || {};
        if (Number.isFinite(n.from)) o.from = n.from;
        if (Number.isFinite(n.to)) o.to = n.to;
        if (n.step > 0) { stepSize = n.step; if (!(n.bigStep > 0) && !o.bigStep) bigStep = stepSize * hoverBigFactor; }
        if (n.bigStep > 0) bigStep = n.bigStep;
        container.setAttribute("aria-valuemin", o.from);
        container.setAttribute("aria-valuemax", o.to);
        if (value !== null) value = clamp(value, o.from, o.to);
        describe();
      },
    };
  }

  // "표로 보기". 말풍선만이 값을 읽는 길이 되지 않게, 같은 값을 표로도 둔다.
  //   columns = ["시각", "완전한 어둠", { name: "수면 단계", text: true }]   // 값이 말인 열은 text: true(본문 글꼴, 왼쪽 맞춤)
  //   rows    = [["19시", "3%", "깸"], …]
  //   across  = true 면 시각을 가로로 눕힌다(계열마다 한 줄). 시각이 많고 계열이 적은 표가 세로로 길어지지 않는다.
  //             넘치면 표를 감싼 요소 안에서만 가로로 굴린다(그 요소에 초점이 닿게 해 키보드로도 굴릴 수 있다).
  function table(tableEl, options) {
    const columns = options.columns.map((column) => (typeof column === "string" ? { name: column } : column));
    const wordy = (at) => (columns[at] && columns[at].text ? "is-text" : null);
    let head;
    let rows;
    if (options.across) {
      head = el("tr", {}, [el("th", { scope: "col", text: columns[0].name })].concat(options.rows.map((cells) => el("th", { scope: "col", text: cells[0] }))));
      rows = columns.slice(1).map((column, at) => el("tr", {}, [el("th", { scope: "row", text: column.name })].concat(
        options.rows.map((cells) => el("td", { class: wordy(at + 1), text: cells[at + 1] }))
      )));
    } else {
      head = el("tr", {}, columns.map((column, at) => el("th", { scope: "col", class: wordy(at), text: column.name })));
      rows = options.rows.map((cells) => el("tr", {}, cells.map((cell, at) => (
        at === 0 ? el("th", { scope: "row", text: cell }) : el("td", { class: wordy(at), text: cell })
      ))));
    }
    tableEl.classList.toggle("datatable--across", Boolean(options.across));
    tableEl.replaceChildren(el("caption", { text: options.caption }), el("thead", {}, [head]), el("tbody", {}, rows));
    const wrap = tableEl.parentElement;
    if (options.across && wrap && wrap.matches(".fold__body, .datatable-wrap")) {
      wrap.tabIndex = 0;
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", options.caption);
    }
  }

  // 수면 단계 그림. 03과 05가 같은 문법으로 그린다.
  //   target   = 판(frame) 또는 그 안의 SVG 요소
  //   segments = [{ from, to, stage }]  (시간 순)
  //   rows     = [{ key, label, tone: "var(--stage-rem)", bar: true }]  위에서 아래로. bar가 켜진 줄은 굵은 막대로도 칠한다
  //   x        = 시간 눈금,  top · rowHeight = 줄의 자리,  labelX = 줄 이름을 적을 x(없으면 적지 않는다)
  //   slots    = [{ from, to, stage }]  (선택) "있었을 자리". 기준 밤의 구간을 막대 자리에 빈 점선 틀로 남긴다(05: 술 없는 밤의 렘수면)
  //   ghost    = [{ from, to, stage }]  (선택) 바꾸기 직전의 밤. 가늘고 옅은 계단선으로 긋는다
  //   slotClass · ghostClass = (선택) 그 둘에 덧붙일 클래스
  // 돌려주는 것: { node, rowY(key), barHeight }. rowY는 그 줄의 가운데(= 단계 선이 지나가고 막대가 매달리는 y)다.
  // 그림에 주석이나 표시를 얹을 때 줄 좌표를 다시 셈하지 않고 이것을 쓴다.
  function hypnogram(target, options) {
    const { rows, x, top, rowHeight } = options;
    const g = create("g", { class: "c-hyp" });
    const rowAt = (key) => rows.findIndex((row) => row.key === key);
    const centerY = (key) => top + (rowAt(key) + 0.5) * rowHeight;
    const known = (segment) => rowAt(segment.stage) >= 0;
    const drawn = { node: g, rowY: centerY, barHeight: hypBarHeight };
    // rows에 없는 단계는 그리지 않는다. 그대로 두면 줄 번호 −1이 되어 그림 위쪽 바깥에 선이 그어진다.
    const segments = (options.segments || []).filter((segment) => {
      if (known(segment)) return true;
      warnOnce("hypnogram: rows에 없는 단계라 건너뜁니다: " + segment.stage);
      return false;
    });
    hostOf(target).append(g);
    const stepsOf = (list) => {
      const points = list.map((segment) => [x(segment.from), centerY(segment.stage)]);
      const end = list[list.length - 1];
      points.push([x(end.to), centerY(end.stage)]);
      return step(points);
    };
    // 빈 틀과 직전 선은 맨 밑에 깐다. 오늘 밤의 막대와 선, 줄의 헤어라인이 그 위를 지나간다.
    // 틀은 막대를 위아래로 hypSlotPad 만큼 감싸고, 이웃 틀과 붙지 않게 좌우로 반 픽셀씩 들인다.
    (options.slots || []).filter(known).forEach((slot) => {
      g.append(create("rect", {
        class: "c-hyp__slot" + (options.slotClass ? " " + options.slotClass : ""),
        x: (x(slot.from) + 0.5).toFixed(1), y: centerY(slot.stage) - hypSlotPad,
        width: Math.max(1, x(slot.to) - x(slot.from) - 1).toFixed(1), height: hypBarHeight + hypSlotPad * 2,
      }));
    });
    const before = (options.ghost || []).filter(known);
    if (before.length) g.append(create("path", { class: "c-hyp__ghost" + (options.ghostClass ? " " + options.ghostClass : ""), d: stepsOf(before) }));
    if (!segments.length) return drawn;   // 빈 밤도 오류 없이 빈 그림으로
    const first = segments[0];
    const lastSeg = segments[segments.length - 1];
    rows.forEach((row, at) => {
      const y = top + (at + 0.5) * rowHeight;
      g.append(create("line", { class: "c-grid", x1: x(first.from), x2: x(lastSeg.to), y1: y, y2: y }));
      if (options.labelX !== undefined) g.append(create("text", { class: "c-quiet", x: options.labelX, y: y + textBaselineShift, "text-anchor": "end" }, row.label));
    });
    // 굵은 막대가 먼저, 단계를 잇는 가는 선이 그 위에. 선만 있으면 어느 단계가 길었는지 눈에 안 들어온다.
    // 막대는 선 '아래에' 매단다. 선이 막대 한가운데를 가르면 색 막대가 두 줄로 쪼개져 보인다.
    segments.forEach((segment) => {
      const row = rows[rowAt(segment.stage)];
      if (!row.bar) return;
      const width = Math.max(1, x(segment.to) - x(segment.from));
      g.append(create("rect", { class: "c-hyp__bar", style: "--tone: " + row.tone, x: x(segment.from), y: centerY(segment.stage), width, height: hypBarHeight }));
    });
    g.append(create("path", { class: "c-hyp__line", d: stepsOf(segments) }));
    return drawn;
  }

  global.WWS = {
    version,
    clamp, lerp, create, el, josa,
    formatDuration, formatHour, formatClock, formatPercent, formatDelta, wrapHour,
    prefersReducedMotion,
    bindSlider, bindSegmented, bindSwitch, bindTry, pressed, sameState, observeWidth, pageFill, onPageFill,
    token, mixColors, flash, point, ghost, showDelta,
    loop, playback, bindTransport,
    canvas, overlay,
    chart: { scale, frame, line, linePath, area, areaPath, step, axisX, axisY, hourTicks, dodge, clear, note, band, nowLine, hover, tip, table, hypnogram },
  };
})(window);
