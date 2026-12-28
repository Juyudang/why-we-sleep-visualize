// 부록 · 열두 가지 비결.
// 이 장면에는 시뮬레이션이 없다. 목록 한 장을 세 가지 형태로 바꿔 보고, 보고 있는 그 형태 그대로 꺼내 간다.
// 규칙은 하나다: 보는 것 = 나가는 것. 그래서 내보내기는 언제나 화면의 종이(#hb-sheet)를 다시 읽어 만든다.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 모든 페이지 스크립트의 첫머리가 같다: 공용 파일이 옛 캐시로 떴으면 이유를 남기고 멈춘다.
  if (!WWS || !(WWS.version >= 3)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const { josa, flash } = WWS;
  const $ = (id) => document.getElementById(id);

  // ══ 상수 ════════════════════════════════════════════════════
  // 보기 방식. body = 그 보기에서 본문이 나가는가. 주소 해시의 값이 곧 이 열쇠다(#full #card #list).
  const modes = {
    full: { label: "전체 보기", note: "제목과 본문이 모두 나갑니다.", body: true },
    card: { label: "제목만 보기", note: "카드마다 번호와 제목만 나갑니다.", body: false },
    list: { label: "한 줄 목록", note: "번호와 제목이 한 줄씩 나갑니다.", body: false },
  };
  const defaultMode = "full";
  // 밖으로 나가는 문서의 이름. 인쇄 · 이미지 · 텍스트가 모두 이 제목과 출처 줄로 시작한다.
  const documentTitle = "건강한 수면을 위한 열두 가지 비결";
  const documentSource = "매튜 워커, 『우리는 왜 잠을 자야 할까』 부록";
  const fileBase = "열두-가지-비결";
  // 이미지: 고해상도 화면에서 글자가 뭉개지지 않게 두 배로 그린다. 글꼴은 이 시간까지만 기다린다.
  const image = { scale: 2, type: "image/png", fontWaitMs: 2500 };
  // 저장 직후 임시 주소를 바로 해제하면 저장이 시작되기 전에 주소가 사라져 취소되는 브라우저가 있다.
  const revokeDelayMs = 1000;

  // ══ 모델: 해시 → 보기, 보기 → 문장, 종이 → 텍스트 ══════════════
  // 객체에 원래 달려 있는 이름(constructor, __proto__ …)이 보기로 읽히지 않게 제 열쇠만 본다.
  const hasMode = (key) => Object.prototype.hasOwnProperty.call(modes, key);

  // 맨 앞의 "#" 하나만 떼고, 소문자 그대로 정확히 맞을 때만 그 보기다. 나머지는 모두 기본 보기.
  function modeFromHash(hash) {
    const key = String(hash || "").replace(/^#/, "");
    return hasMode(key) ? key : defaultMode;
  }

  // 항상 보이는 안내: 지금 이 형태로 나간다.
  const guideText = (mode) => modes[mode].label + "입니다. " + modes[mode].note;

  // 방금 한 일의 결과. 라벨의 받침에 따라 을/를을 고른다("한 줄 목록을", "전체 보기를").
  const results = {
    print: (mode) => modes[mode].label + ' 그대로 인쇄합니다. 인쇄 창에서 대상을 "PDF로 저장"으로 바꾸면 PDF가 됩니다.',
    image: (mode) => josa(modes[mode].label, "을/를") + " PNG로 저장했습니다.",
    imageFail: () => "이미지를 만들지 못했습니다. 다른 형태로 내보내 보세요.",
    text: (mode) => josa(modes[mode].label, "을/를") + " 텍스트 파일로 저장했습니다.",
    copy: (mode) => josa(modes[mode].label, "을/를") + " 클립보드에 복사했습니다.",
    copyFail: () => "복사가 막혔습니다. 브라우저 권한을 확인하거나 텍스트 파일로 저장해 보세요.",
  };
  const resultText = (kind, mode) => results[kind](mode);

  const squeeze = (text) => String(text).replace(/\s+/g, " ").trim();

  // 목록의 원천은 화면의 종이 하나다. 번호는 계산하지 않고 적힌 글자를 읽는다.
  // 굵게 표시는 버리고, 다른 장면으로 가는 안내(.hb-link)와 1번의 되풀이 줄(.hb-pin)은 읽지 않는다.
  function collectItems(root) {
    return Array.from(root.querySelectorAll(".hb-item")).map((item) => ({
      no: squeeze(item.querySelector(".hb-no").textContent),
      title: squeeze(item.querySelector(".hb-title").textContent),
      body: squeeze(item.querySelector(".hb-body").textContent),
    }));
  }

  // 텍스트 파일과 클립보드가 함께 쓰는 글. 끝의 줄바꿈은 정확히 하나.
  function toText(mode, items) {
    const lines = [documentTitle, documentSource, ""];
    items.forEach((item) => {
      if (modes[mode].body) lines.push(item.no + ". " + item.title, item.body, "");
      else lines.push(item.no + ". " + item.title);
    });
    return lines.join("\n").trim() + "\n";
  }

  // ══ 화면 ════════════════════════════════════════════════════
  const sheet = $("hb-sheet");
  const viewRoot = $("hb-view");
  const guide = $("hb-guide");
  const result = $("hb-result");
  if (!sheet || !viewRoot || !guide || !result) return;

  const state = { mode: defaultMode, painting: false };

  // 1번의 "단 한 가지만" 문장은 본문에 한 번만 적혀 있다. 본문이 접히는 보기에서는 그 문장을 제목 밑에 다시 세운다.
  // 글을 두 군데에 적어 두지 않으려고 본문에서 읽어 온다(내보내는 본문은 한 글자도 달라지지 않는다).
  const only = $("hb-only");
  const pin = $("hb-pin");
  if (only && pin) pin.textContent = squeeze(only.textContent);

  function say(text) {
    result.textContent = text;
    if (text) flash(result, "is-fresh");
  }

  // 주소에 보기를 남긴다. 교체 방식이라 뒤로가기에 쌓이지 않고, 해시 변경 알림도 일으키지 않는다(되먹임 없음).
  function writeHash(mode) {
    try {
      history.replaceState(null, "", "#" + mode);
    } catch (error) {
      // 주소를 고쳐 쓸 수 없는 환경(일부 미리보기 틀)에서도 보기 전환은 그대로 돌아가야 한다.
    }
  }

  // 진입 · 단추 · 해시 변경이 모두 이 한 절차를 탄다. 지금 보기를 다시 골라도 같은 처리가 돈다(결과 문장이 지워진다).
  function setMode(mode) {
    const next = hasMode(mode) ? mode : defaultMode;
    const changed = next !== state.mode;
    state.mode = next;
    sheet.dataset.mode = next;
    viewSeg.set(next);
    guide.textContent = guideText(next);
    if (changed) {
      flash(guide.parentNode, "is-fresh");
      flash(sheet, "is-fresh");
    }
    say("");
    writeHash(next);
  }

  // 지금 보기를 다시 골라도(눌러서든 Space · Enter로든) 같은 절차가 돈다. 라디오는 그때 change를 내지 않으므로
  // 공용 단계 선택의 onReselect로 받는다.
  const viewSeg = WWS.bindSegmented(viewRoot, { onChange: (value) => setMode(value), onReselect: (value) => setMode(value) });

  // 머문 채 해시만 바뀌어도(직접 입력, 같은 페이지의 #card 링크) 진입과 같은 규칙으로 따라간다.
  window.addEventListener("hashchange", () => setMode(modeFromHash(location.hash)));

  // ══ 내보내기 ══════════════════════════════════════════════════
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
  }

  // 문장을 먼저 바꾸고 인쇄 창을 연다(창이 떠 있는 동안에는 화면이 멈춘다). 종이의 모양은 스타일의 인쇄 규칙이 정한다.
  function printSheet() {
    say(resultText("print", state.mode));
    window.print();
  }

  function saveText() {
    const mode = state.mode;
    saveBlob(new Blob([toText(mode, collectItems(sheet))], { type: "text/plain;charset=utf-8" }), fileBase + ".txt");
    say(resultText("text", mode));
  }

  // 클립보드에 쓰지 못한 모든 경우(권한 거부, https가 아니라 기능 자체가 없음)에 텍스트 파일로 이끈다.
  async function copyText() {
    const mode = state.mode;
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(toText(mode, collectItems(sheet)));
      say(resultText("copy", mode));
    } catch (error) {
      say(resultText("copyFail"));
    }
  }

  // 누른 순간의 보기를 붙잡아 둔다. 그리는 동안 보기가 바뀌어도 파일 이름과 결과 문장은 누른 순간을 따른다.
  async function saveImage() {
    if (state.painting) return;
    state.painting = true;
    const mode = state.mode;
    let blob = null;
    try {
      blob = await renderImage(mode);
    } catch (error) {
      blob = null;
    }
    state.painting = false;
    if (!blob) {
      say(resultText("imageFail"));
      return;
    }
    saveBlob(blob, fileBase + "-" + mode + ".png");
    say(resultText("image", mode));
  }

  // ── 이미지: 종이판 사본을 브라우저가 조판하게 하고, 그 자리를 읽어 그대로 그린다 ──
  // 조판 규칙을 스크립트에 따로 두면 화면 · 인쇄 · 이미지가 다시 어긋난다(옛 화면이 그랬다).
  // 그래서 줄 나눔과 자리는 스타일(인쇄와 같은 .hb-paper 규칙)에 맡기고, 여기서는 낱말마다 놓인 자리만 읽는다.
  async function renderImage(mode) {
    const stage = document.createElement("div");
    stage.className = "hb-paper";
    stage.setAttribute("aria-hidden", "true");
    const copy = sheet.cloneNode(true);
    // 사본의 id가 원본과 겹치지 않게 뗀다
    copy.removeAttribute("id");
    copy.removeAttribute("aria-labelledby");
    copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    copy.dataset.mode = mode;
    stage.append(copy);
    document.body.append(stage);
    try {
      // 조판을 한 번 일으켜 필요한 글꼴을 부르게 한 뒤, 글꼴이 다 올 때까지 기다렸다가 잰다(먼저 재면 줄 나눔이 틀어진다)
      copy.getBoundingClientRect();
      await fontsSettled();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return await paint(copy);
    } finally {
      stage.remove();
    }
  }

  function fontsSettled() {
    if (!document.fonts || !document.fonts.ready) return Promise.resolve();
    // 글꼴 서버가 끝내 답하지 않아도 내보내기가 멈추지 않게 기다림에 끝을 둔다(그때는 기기 글꼴로 그린다)
    return Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, image.fontWaitMs))]);
  }

  function paint(root) {
    const box = root.getBoundingClientRect();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(box.width * image.scale);
    canvas.height = Math.round(box.height * image.scale);
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.width || !canvas.height) return Promise.resolve(null);
    // 화면 좌표(사본이 놓인 자리)를 그대로 쓸 수 있게 원점을 사본의 왼쪽 위로 옮긴다
    ctx.scale(image.scale, image.scale);
    ctx.translate(-box.left, -box.top);
    ctx.fillStyle = getComputedStyle(root).backgroundColor;
    ctx.fillRect(box.left, box.top, box.width, box.height);
    paintNode(ctx, root);
    return new Promise((resolve) => canvas.toBlob(resolve, image.type));
  }

  function paintNode(ctx, node) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return;
    if (node.namespaceURI === "http://www.w3.org/2000/svg") {
      paintIcon(ctx, node, style);
      return;
    }
    paintBorders(ctx, node, style);
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE) paintNode(ctx, child);
      else if (child.nodeType === Node.TEXT_NODE) paintText(ctx, child, style);
    });
  }

  // 종이 위의 선은 모두 테두리로 그었다(가짜 요소는 여기서 읽을 수 없다)
  function paintBorders(ctx, node, style) {
    const sides = [
      ["Top", (r, w) => [r.left, r.top, r.width, w]],
      ["Bottom", (r, w) => [r.left, r.bottom - w, r.width, w]],
      ["Left", (r, w) => [r.left, r.top, w, r.height]],
      ["Right", (r, w) => [r.right - w, r.top, w, r.height]],
    ];
    let rect = null;
    sides.forEach(([side, at]) => {
      const width = parseFloat(style["border" + side + "Width"]) || 0;
      if (!width || style["border" + side + "Style"] === "none") return;
      rect = rect || node.getBoundingClientRect();
      ctx.fillStyle = style["border" + side + "Color"];
      ctx.fillRect(...at(rect, width));
    });
  }

  // 아이콘은 화면의 SVG 경로를 그대로 다시 긋는다. 커져도 선은 굵어지지 않는다(스타일의 non-scaling-stroke와 같은 규칙).
  function paintIcon(ctx, svg, style) {
    const rect = svg.getBoundingClientRect();
    const view = svg.viewBox.baseVal;
    if (!rect.width || !view || !view.width) return;
    const k = rect.width / view.width;
    ctx.save();
    ctx.translate(rect.left, rect.top);
    ctx.scale(k, k);
    ctx.lineWidth = (parseFloat(style.strokeWidth) || 1.5) / k;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = style.color;
    svg.querySelectorAll("path").forEach((path) => ctx.stroke(new Path2D(path.getAttribute("d"))));
    ctx.restore();
  }

  // 낱말마다 브라우저가 앉힌 자리를 읽어 그 자리에 그린다. 굵기가 섞인 글도, 손으로 나눈 줄도 화면과 같은 자리에 온다.
  function paintText(ctx, textNode, style) {
    const text = textNode.nodeValue;
    if (!/\S/.test(text)) return;
    ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
    ctx.fillStyle = style.color;
    ctx.textBaseline = "alphabetic";
    const metrics = ctx.measureText("가");
    // 글자 상자의 위에서 밑선까지. 재지 못하는 브라우저에서는 글자 크기의 0.88로 어림한다
    const ascent = metrics.fontBoundingBoxAscent || parseFloat(style.fontSize) * 0.88;
    const range = document.createRange();
    const draw = (start, end) => {
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      const rects = range.getClientRects();
      if (!rects.length) return;
      if (rects.length === 1 || end - start === 1) {
        ctx.fillText(text.slice(start, end), rects[0].left, rects[0].top + ascent);
        return;
      }
      // 낱말 하나가 줄 끝에서 갈렸다(한 줄보다 긴 낱말). 글자마다 제자리에 그린다
      for (let i = start; i < end; i += 1) draw(i, i + 1);
    };
    const words = /\S+/g;
    let found = words.exec(text);
    while (found) {
      draw(found.index, found.index + found[0].length);
      found = words.exec(text);
    }
  }

  $("hb-print").addEventListener("click", printSheet);
  $("hb-image").addEventListener("click", saveImage);
  $("hb-text").addEventListener("click", saveText);
  $("hb-copy").addEventListener("click", copyText);

  // 진입: 해시가 가리키는 보기로 열고, 주소를 그 보기로 고쳐 쓴다(해시가 없거나 모르는 값이면 #full).
  setMode(modeFromHash(location.hash));

  // 검증 스크립트와 다른 장면이 읽을 수 있게 모델만 내놓는다.
  window.WWS_HABITS = {
    modes,
    defaultMode,
    documentTitle,
    documentSource,
    fileBase,
    modeFromHash,
    guideText,
    resultText,
    collectItems: () => collectItems(sheet),
    toText: (mode) => toText(hasMode(mode) ? mode : state.mode, collectItems(sheet)),
    renderImage,
    setMode,
    get mode() { return state.mode; },
  };
})();
