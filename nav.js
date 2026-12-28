// 시각화 목록. 새 시각화를 추가할 때 고쳐야 할 유일한 곳이다.
// 이 배열 하나에서 다섯 가지가 만들어진다:
//   모든 페이지의 헤더 · 홈의 장면 목록 · 페이지 제목부의 번호와 책의 대목 · 도판 번호(그림 4-1) · 페이지 끝의 이전/다음
//
//   path        : 디렉터리 이름. 아직 없으면 null
//   ready       : false면 헤더와 이전/다음에서 빠지고 홈에서만 "준비 중"으로 보인다
//   chapter     : 책의 어느 대목에서 왔는지 (제목부의 작은 표지)
//   description : 홈에 실리는 두 문장
//   appendix    : true면 번호 대신 "부록"이 붙고, 이 배열의 어디에 적든 맨 끝에 놓인다(준비 중인 항목보다도 뒤).
//                 책의 부록을 옮긴 화면은 장면의 순번에 끼지 않는다. 장면이 늘어도 번호를 내주거나 밀리지 않는다.
//
// 번호(01, 02 …)는 ready 항목만 배열 순서대로 세어 붙인다(부록은 세지 않는다). 손으로 적지 않는다.
// 예전에 순서가 바뀌었을 때 페이지마다 번호를 손으로 고쳐야 했다.
const visualizations = [
  {
    title: "아데노신과 수면압력",
    path: "sleep_pressure_sim",
    ready: true,
    chapter: "2장 · 카페인, 시차증, 멜라토닌",
    description: "차오르는 아데노신이 몸시계가 만든 잠드는 선을 뚫는 순간이 취침 시각입니다. 하루가 어떻게 무너지는지 봅니다.",
  },
  {
    title: "움직이는 대포",
    path: "microsleep_sim",
    ready: true,
    chapter: "7장 · 수면 부족과 뇌",
    description: "수면시간을 정하고 직접 운전해봅니다. 몇 초 동안 눈이 감기면 어떤 일이 벌어지는지 봅니다.",
  },
  {
    title: "밤사이 뇌 청소",
    path: "amyloid_sim",
    ready: true,
    chapter: "7장 · 수면 부족과 뇌",
    description: "자는 동안 뇌에 쌓인 아밀로이드가 어떻게 줄어드는지, 수면 단계마다 속도가 어떻게 달라지는지 봅니다.",
  },
  {
    title: "저녁의 빛",
    path: "light_sim",
    ready: true,
    chapter: "13장 · 아이패드, 공장 사이렌, 밤술",
    description: "거실의 조명과 화면을 하나씩 꺼보면서 멜라토닌 분비와 잠들 확률이 어떻게 달라지는지 봅니다.",
  },
  {
    title: "밤술과 가짜 잠",
    path: "alcohol_sim",
    ready: true,
    chapter: "13장 · 아이패드, 공장 사이렌, 밤술",
    description: "진정은 잠이 아닙니다. 잠들기 전 마신 술이 뇌파와 밤 구조를 어떻게 바꾸는지 봅니다.",
  },
  {
    title: "밤에는 선선하게",
    path: "temperature_sim",
    ready: true,
    chapter: "2장 · 카페인, 시차증, 멜라토닌",
    description: "샤워, 방 온도, 선풍기와 에어컨을 바꿔가며 심부 온도가 1도 떨어지기까지를 재생해봅니다.",
  },
  {
    title: "카페인의 영향",
    path: null,
    ready: false,
    chapter: "2장 · 카페인, 시차증, 멜라토닌",
    description: "카페인이 아데노신 신호를 가리는 장면을 다음 시각화로 확장할 예정입니다.",
  },
  {
    title: "열두 가지 비결",
    path: "habits_sim",
    ready: true,
    appendix: true,
    // 번호 자리에 이미 "부록"이 오므로 대목에는 다시 적지 않는다
    chapter: "건강한 수면을 위한 열두 가지 비결",
    description: "부록의 열두 가지입니다. 전체·제목만·한 줄 목록으로 바꿔 보고 인쇄, 이미지, 텍스트로 꺼내 갑니다.",
  },
];

(function () {
  "use strict";

  const homePath = "home";
  const brandName = "Visual Notes";
  const bookTitle = "우리는 왜 잠을 자야 할까";
  const appendixLabel = "부록";   // 부록 화면이 번호 자리에 다는 이름
  const links = {
    repo: "https://github.com/Juyudang/why-we-sleep-visualize",
    book: "https://product.kyobobook.co.kr/detail/S000000582009",
  };

  // 모든 페이지가 한 단계 깊이에 있다는 전제에 기댄다.
  // 그래서 이웃으로 가는 길은 언제나 "한 칸 올라가 옆 디렉터리"이고, 배포 경로가 어디든 깨지지 않는다.
  const hrefTo = (path) => "../" + path + "/";

  const segments = window.location.pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1] || "";
  const currentPath = /\.html?$/.test(last) ? segments[segments.length - 2] || "" : last;

  // 놓이는 순서는 여기 한 곳에서 정한다: 장면들(배열 순서) → 부록. 헤더 · 홈 목록 · 이전/다음이 모두 이 순서를 쓴다.
  // 부록을 배열 끝에 적어 두는 것만으로는 모자라다. 누가 그 뒤에 새 장면을 덧붙이면 부록이 가운데에 끼고 번호를 하나 차지한다.
  const ordered = visualizations.filter((item) => !item.appendix).concat(visualizations.filter((item) => item.appendix));
  const ready = ordered.filter((item) => item.ready);
  let scenes = 0;
  ready.forEach((item) => {
    if (item.appendix) item.number = appendixLabel;
    else { scenes += 1; item.number = String(scenes).padStart(2, "0"); }
  });
  const current = ready.find((item) => item.path === currentPath) || null;
  const isHome = currentPath === homePath;

  // HTML 요소 만들기. 바깥에서 온 글자는 언제나 textContent로 넣는다.
  function el(tag, attributes, children) {
    const node = document.createElement(tag);
    Object.entries(attributes || {}).forEach(([key, value]) => {
      if (value === false || value === null || value === undefined) return;
      if (key === "text") node.textContent = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    (children || []).forEach((child) => child && node.append(child));
    return node;
  }

  const num = (text) => el("span", { class: "num", text });

  // ── 헤더 ───────────────────────────────────────────────
  function renderHeader() {
    const host = document.querySelector("[data-site-header]");
    if (!host) return;

    const brandInner = [
      el("span", { class: "site-brand__mark", "aria-hidden": "true" }),
      el("span", { class: "site-brand__name", text: brandName }),
      el("span", { class: "site-brand__book", text: bookTitle }),
    ];
    // 홈에서는 링크가 아니라 현재 위치 표시다.
    const brand = isHome
      ? el("span", { class: "site-brand", "aria-current": "page" }, brandInner)
      : el("a", { class: "site-brand", href: hrefTo(homePath) }, brandInner);

    // 아주 넓은 화면에서만 번호와 제목을 한 줄로 편다.
    // 그보다 좁으면 번호만 남아 암호처럼 보였다. 그때는 아래의 "지금 장면 + 목록" 단추 하나로 바꾼다(styles.css).
    const strip = el("ol", { class: "site-nav__list" }, ready.map((item) => {
      const here = item === current;
      const inner = [num(item.number), el("span", { class: "site-nav__title", text: item.title })];
      const link = here
        ? el("span", { class: "site-nav__link", "aria-current": "page" }, inner)
        : el("a", { class: "site-nav__link", href: hrefTo(item.path), title: item.title }, inner);
      return el("li", {}, [link]);
    }));
    const nav = el("nav", { class: "site-nav", "aria-label": "시각화 목록" }, [strip]);

    // 현재 위치가 곧 목록을 여는 단추다. 지금 장면의 이름은 어느 폭에서나 보인다.
    // 옛 헤더는 제목 줄이 가로로 밀려 지금 어디인지가 화면 밖으로 나갔다.
    const summary = el("summary", { class: "site-menu__summary" }, [
      current ? num(current.number) : null,
      el("span", { class: "site-menu__here", text: current ? current.title : "장면 목록" }),
      current ? el("span", { class: "visually-hidden", text: " — 장면 목록 열기" }) : null,
      el("span", { class: "site-menu__caret", "aria-hidden": "true" }),
    ]);
    const menuList = el("ol", { class: "site-menu__list" }, ready.map((item) => {
      const here = item === current;
      const inner = [num(item.number), el("span", { text: item.title })];
      return el("li", {}, [
        here
          ? el("span", { class: "site-menu__link", "aria-current": "page" }, inner)
          : el("a", { class: "site-menu__link", href: hrefTo(item.path) }, inner),
      ]);
    }));
    const menu = el("details", { class: "site-menu" }, [
      summary,
      el("nav", { class: "site-menu__panel", "aria-label": "시각화 목록" }, [menuList]),
    ]);
    // 바깥을 누르거나 Esc를 누르면 닫힌다. 펼친 목록이 장면을 가린 채 남지 않게.
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open) {
        menu.open = false;
        summary.focus();
      }
    });

    host.classList.add("site-header");
    host.replaceChildren(el("div", { class: "site-header__inner" }, [brand, nav, menu]));
  }

  // ── 페이지 제목부: 번호와 책의 대목 ─────────────────────────
  function fillMasthead() {
    if (!current) return;
    document.querySelectorAll("[data-viz-number]").forEach((node) => { node.textContent = current.number; });
    document.querySelectorAll("[data-viz-chapter]").forEach((node) => { node.textContent = current.chapter; });
  }

  // ── 도판 번호 ────────────────────────────────────────────
  // 장면과 그래프는 번호 붙은 도판이다(그림 4-1, 그림 4-2 …). 앞 숫자는 장면의 순번, 뒤 숫자는 문서에 나온 차례다.
  // [data-fig] 자리에 채운다. 손으로 적으면 장면 순서를 바꿀 때마다 어긋난다.
  function numberFigures() {
    // 부록에는 순번이 없다. 그 자리에 이름을 쓴다(그림 부록-1)
    const prefix = current ? (current.appendix ? appendixLabel : Number(current.number)) + "-" : "";
    document.querySelectorAll("[data-fig]").forEach((node, index) => {
      node.textContent = "그림 " + prefix + (index + 1);
    });
  }

  // ── 홈의 장면 목록 ────────────────────────────────────────
  // 그림은 홈 문서의 <template data-art="디렉터리 이름">에서 가져온다.
  // 그림이 없어도 항목은 번호만으로 뜬다. 등록은 여전히 이 파일 한 곳이면 된다.
  function artFor(item) {
    const key = item.path || "soon";
    const template = document.querySelector('template[data-art="' + key + '"]');
    const frame = el("span", { class: "plate__art", "aria-hidden": "true" });
    if (template) frame.append(template.content.cloneNode(true));
    else frame.append(el("span", { class: "plate__art-fallback num", text: item.number || "··" }));
    return frame;
  }

  function renderHomeList() {
    const host = document.querySelector("[data-viz-list]");
    if (!host) return;
    // 몇 개가 열려 있고 몇 개가 준비 중인지도 등록 배열에서 센다. 손으로 적으면 어긋난다. 부록은 장면으로 세지 않는다.
    const count = document.querySelector("[data-viz-count]");
    if (count) {
      const soon = ordered.length - ready.length;
      const extras = ready.length - scenes;
      count.textContent = "장면 " + scenes + "개" + (soon ? " · 준비 중 " + soon + "개" : "") + (extras ? " · " + appendixLabel + " " + extras + "개" : "");
    }
    host.replaceChildren(...ordered.map((item, index) => {
      // 목차의 한 줄이다: 번호 | 작은 도판 | 제목과 한 줄 설명 | 책의 대목 | 화살표.
      // 제목은 h3이고 링크의 이름은 제목뿐이다. 줄 전체가 링크 이름이 되면 보조기기가
      // "01 2장 카페인 … 봅니다"를 통째로 읽어, 목록을 훑을 수가 없다. 설명은 aria-describedby로 잇는다.
      const textId = "plate-text-" + (index + 1);
      const title = item.ready
        ? el("a", { class: "plate__link", href: hrefTo(item.path), "aria-describedby": textId, text: item.title })
        : el("span", { text: item.title });
      const body = [
        // 부록은 번호 자리에 "부록"이 온다(숫자 글꼴 토큰 --font-num 뒤쪽에 한글 글꼴이 이어져 있어 그대로 읽힌다)
        item.ready
          ? el("span", { class: "plate__no num", text: item.number })
          : el("span", { class: "plate__no plate__soon", text: "준비 중" }),
        artFor(item),
        el("h3", { class: "plate__title" }, [title]),
        el("p", { class: "plate__text", id: textId, text: item.description }),
        el("span", { class: "plate__chapter", text: item.chapter }),
        // 화살표는 "이 줄은 눌린다"는 표시일 뿐이다. 누르는 영역은 줄 전체다(.plate__link::after).
        item.ready ? el("span", { class: "plate__arrow", "aria-hidden": "true", text: "→" }) : null,
      ];
      return el("li", { class: "index__item" }, [
        el("article", { class: "plate" + (item.ready ? "" : " plate--soon") }, body),
      ]);
    }));
  }

  // ── 페이지 끝: 이전 / 다음 장면 ──────────────────────────────
  // 다 읽고 나서 헤더까지 올라가지 않아도 다음 장면으로 갈 수 있게 한다.
  function renderPager() {
    const host = document.querySelector("[data-pager]");
    if (!host || !current) return;
    const at = ready.indexOf(current);
    const side = (item, label, cls) => {
      if (!item) return el("span", { class: "pager__side pager__side--empty " + cls });
      return el("a", { class: "pager__side " + cls, href: hrefTo(item.path), rel: cls === "pager__prev" ? "prev" : "next" }, [
        el("span", { class: "pager__label", text: label }),
        el("span", { class: "pager__name" }, [num(item.number), el("span", { text: item.title })]),
        el("span", { class: "pager__text", text: item.description }),
      ]);
    };
    host.classList.add("pager");
    host.setAttribute("aria-label", "이전 장면과 다음 장면");
    host.replaceChildren(
      side(ready[at - 1], "이전 장면", "pager__prev"),
      el("a", { class: "pager__home", href: hrefTo(homePath) }, [el("span", { text: "장면 목록" })]),
      side(ready[at + 1], "다음 장면", "pager__next")
    );
  }

  // ── 푸터: 수치 원칙 한 줄과 바깥 링크 ─────────────────────────
  function renderFooter() {
    const host = document.querySelector("[data-site-footer]");
    if (!host) return;
    // 새 창으로 열리는 링크는 화살표(↗)만이 아니라 말로도 알린다. 화살표는 보조기기에 읽히지 않는다.
    const external = (href, text) => el("a", { href, target: "_blank", rel: "noreferrer" }, [
      el("span", { text }), el("span", { "aria-hidden": "true", text: " ↗" }),
      el("span", { class: "visually-hidden", text: " (새 창)" }),
    ]);
    host.classList.add("site-footer");
    host.replaceChildren(el("div", { class: "site-footer__inner" }, [
      el("p", { class: "site-footer__note", text: "시뮬레이터의 숫자는 체감을 위해 조정한 값이지 과학적 수치가 아닙니다. 출처가 있는 데이터는 각 그래프 캡션에 따로 표시해뒀습니다." }),
      el("p", { class: "site-footer__links" }, [
        external(links.repo, "GitHub 저장소"),
        external(links.book, "책 보러 가기"),
      ]),
    ]));
  }

  // 브라우저 창틀 색도 토큰에서 가져온다. HTML에 색을 따로 적어 두면 토큰과 어긋난다.
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--ink-1").trim());

  renderHeader();
  fillMasthead();
  numberFigures();
  renderHomeList();
  renderPager();
  renderFooter();

  // 페이지 스크립트가 번호·이웃 장면을 물어볼 수 있게 내놓는다.
  // el은 shared.js가 WWS.el로 다시 내놓는다. HTML 요소 만들기는 이 한 벌뿐이다.
  // version은 shared.js의 약속 번호와 함께 올린다.
  window.WWSNav = { version: 4, visualizations, ready, current, hrefTo, el, numberFigures };
})();
