// 홈 첫 화면의 도판: 하룻밤의 수면 단계.
// 장면 페이지와 같은 그래프 도구(WWS.chart)로 그린다. 폭이 바뀌면 다시 그려서 글자가 그림과 함께 줄어들지 않는다.
(function () {
  "use strict";

  const host = document.getElementById("home-hyp");
  if (!host) return;
  // 공용 파일이 옛 캐시로 떴을 때의 실패는 모든 페이지 스크립트가 같은 방식으로 알린다.
  // (모든 페이지 스크립트의 첫머리가 같다: 필요한 약속 번호보다 낮으면 이유를 남기고 멈춘다)
  if (!window.WWS || !(window.WWS.version >= 3)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const { chart, observeWidth, formatHour } = window.WWS;
  const sayEl = document.getElementById("home-hyp-say");

  // ══ 튜닝 상수 ═══════════════════════════════════════════════
  // 개념도다. 실제 기록이 아니라 "깊은 잠은 앞쪽, 렘수면은 새벽"이라는 모양만 옮겼다.
  // 다만 몫은 흔히 알려진 범위에 둔다(렘수면 약 22%, 깊은 잠 약 18%, 90분 안팎의 주기 다섯 번).
  // 모양을 강조하려고 몫을 부풀리면 그림이 책보다 센 주장을 하게 된다.
  const night = { from: 23, to: 31 }; // 23시 → 다음 날 7시
  const layout = { height: 232, rowHeight: 42, margin: { top: 18, right: 8, bottom: 30, left: 58 }, narrowBelow: 420 };
  const rows = [
    { key: "wake", label: "깸", tone: "var(--stage-wake)", bar: true },
    { key: "rem", label: "렘수면", tone: "var(--stage-rem)", bar: true },
    { key: "light", label: "얕은 잠" },
    { key: "deep", label: "깊은 잠", tone: "var(--stage-deep)", bar: true },
  ];
  // [끝나는 시각(분, 23시부터), 단계]
  const plan = [
    [8, "wake"], [22, "light"], [60, "deep"], [80, "light"], [88, "rem"], [108, "light"], [138, "deep"], [162, "light"], [178, "rem"],
    [206, "light"], [224, "deep"], [250, "light"], [272, "rem"], [338, "light"], [366, "rem"], [430, "light"], [462, "rem"], [480, "wake"],
  ];
  const segments = plan.map(([end, stage], at) => ({
    from: night.from + (at ? plan[at - 1][0] : 0) / 60,
    to: night.from + end / 60,
    stage,
  }));
  // 그림 속 주석이 가리키는 곳: 마지막 깊은 잠 조각의 끝, 가장 긴 렘수면 조각의 가운데
  const lastDeepEnd = night.from + 224 / 60;
  const longRemMid = night.from + (430 + 462) / 120;

  function draw() {
    const fr = chart.frame(host, { height: layout.height, margin: layout.margin });
    const { plot } = fr;
    const x = chart.scale(night.from, night.to, plot.left, plot.right);
    const rowY = (key) => plot.top + (rows.findIndex((row) => row.key === key) + 0.5) * layout.rowHeight;
    chart.hypnogram(fr, { segments, rows, x, top: plot.top, rowHeight: layout.rowHeight, labelX: plot.left - 12 });
    const ticks = [];
    for (let hour = night.from; hour <= night.to; hour += 2) ticks.push({ value: hour, label: formatHour(hour) });
    chart.axisX(fr, { scale: x, ticks });
    // 좁은 폭에서는 주석이 들어갈 빈자리가 없다. 그때는 같은 말을 그림 밑의 한 줄로 보인다.
    const narrow = fr.width < layout.narrowBelow;
    if (sayEl) sayEl.hidden = !narrow;
    if (narrow) return;
    chart.note(fr, { x: x(lastDeepEnd), y: rowY("deep") + 4, dx: 30, dy: 0, lines: ["깊은 잠은 밤의 앞쪽에"] });
    chart.note(fr, { x: x(longRemMid), y: rowY("rem"), dx: -26, dy: -layout.rowHeight + 6, anchor: "end", lines: ["렘수면은 새벽에"] });
  }

  observeWidth(host, draw);
})();
