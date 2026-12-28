// 02 움직이는 대포: 수면시간을 정하고 1인칭으로 달린다. 눈이 감기면 화면이 어두워지고 조작이 먹지 않는다.
// 다 감겨도 도로는 눈꺼풀 너머로 흐릿하게 비친다. 손을 쓸 수 없는 채로 차가 차선 밖으로 밀려나는 것을 지켜보게 하려는 것이다.
// 파일의 차례: 상수 → 모델(DOM을 모른다) → 화면에 적는 글 → 장면 그리기 → 그래프 → 조작 묶기.
(function () {
  "use strict";

  const WWS = window.WWS;
  // 공용 파일이 옛 캐시로 떴으면 이유를 남기고 멈춘다(이 저장소에서 매번 걸리는 함정이다).
  if (!WWS || !(WWS.version >= 2)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const { clamp, lerp, el, token, formatDuration, chart, prefersReducedMotion } = WWS;
  const $ = (id) => document.getElementById(id);

  // ══ 튜닝 상수: 모델 ═════════════════════════════════════════
  // 작성자가 봇으로 재서 맞춘 값이다. 하나라도 바꾸면 난이도(120초 사고율 2시간 100% · 6시간 55% · 8시간 0%)가 달라진다.

  // 위험도는 로그 곡선 하나로 정한다. peak(2시간)에서 정확히 1, safe(8시간)에서 정확히 0이 되고 그 위로는 계속 0이다.
  // 확률과 눈이 감겨 있는 시간 둘 다 이 값 하나에서 나온다.
  const risk = { peakHours: 2, safeHours: 8, minCloseSeconds: 1.5, maxCloseSeconds: 10 };
  const hoursRange = { min: 2, max: 10, step: 0.5, bigStep: 2, start: 6 };
  const speedRange = { min: 60, max: 180, step: 5, start: 130 };   // km/h. HTML의 범위 입력과 같은 값이어야 한다

  // 책 그림 12 "수면 부족과 자동차 사고 확률". 위에서 아래로 그림과 같은 순서.
  // 출처 데이터: AAA Foundation for Traffic Safety, Tefft (2016). 시뮬레이터의 수치와는 별개다.
  // label은 책 그림의 표기(검증 벡터가 이 글자로 구간을 가리킨다), name은 화면에 적는 한국어 표기.
  const crashRiskData = [
    { label: "<4Hr", name: "4시간 미만", ratio: 11.5, min: 0, max: 4 },
    { label: "4-5Hr", name: "4~5시간", ratio: 4.3, min: 4, max: 5 },
    { label: "5-6Hr", name: "5~6시간", ratio: 1.9, min: 5, max: 6 },
    { label: "6-7Hr", name: "6~7시간", ratio: 1.3, min: 6, max: 7 },
    { label: "7Hr+", name: "7시간 이상", ratio: 1.0, min: 7, max: 24 },
  ];
  const crashRiskMax = 12;     // 가로축의 끝(배)

  const checkInterval = 4;     // 초마다 한 번씩 졸음 판정
  const reopenGrace = 2.5;     // 눈을 뜬 직후 유예 시간
  const lidCloseTime = 0.35;
  const lidOpenTime = 0.3;
  const closeJitter = 0.35;    // 감겨 있는 시간은 판마다 1배~1.35배로 흔들린다
  // 도로 굴곡은 거리의 함수라, 속도를 올리면 같은 시간에 더 많이 휜다.
  // 굴곡용 거리를 실제 거리와 분리해 항상 이 기준속도로 흐르게 하면
  // 속도를 바꿔도 "초당 휘는 정도"가 그대로라 난이도가 흔들리지 않는다.
  const speedRef = 100 / 3.6;

  const road = {
    laneHalf: 0.9,        // 한 차선의 반폭
    lanesPerSide: 2,
    unitRatio: 0.13,      // 화면 아래쪽에서 월드 1단위가 차지하는 가로 비율
    horizonRatio: 0.42,
    lookScale: 26,
    lookLimit: 420,
    drawLimit: 380,       // 노면 밖 물체를 그리는 최대 거리
    driverOffset: 0.22,   // 운전석이 차체 중앙보다 왼쪽에 있는 만큼 시점도 왼쪽으로
  };
  road.halfWidth = road.laneHalf * 2 * road.lanesPerSide;   // 중앙선에서 갓길까지의 반폭
  road.homeLane = road.halfWidth - road.laneHalf;           // 내 주행 차선(가장 바깥 차선)의 중앙

  const oncoming = {
    speed: 100 / 3.6,     // 반대편 차량 속도
    // 간격을 두 갈래로 뽑아 붙어 오다가 한참 비는 실제 도로처럼 만든다.
    closeGap: [90, 260],
    openGap: [420, 950],
    clusterChance: 0.62,
    spawnAhead: 460,
    minAhead: 150,        // 새 차는 적어도 이만큼 앞에서 나타난다
    behindLimit: -30,     // 이만큼 뒤로 지나가면 지운다
    wobble: 0.24,         // 차선 안에서 좌우로 흩어지는 폭
    halfWidth: 0.45,
    halfLength: 5.5,      // 차 길이 + 내 차 앞범퍼. 정면충돌 판정 구간
  };

  const scenery = { fenceSpacing: 6, fenceHeight: 1.05, fenceRun: 7, fenceDensity: 0.55, fenceOutside: 0.6 };

  const steerRate = 3.2;      // 핸들이 최대 조향까지 가는 속도
  const maxLateral = 0.62;    // 최대 조향에서의 초당 횡방향 이동
  // 도로가 좌우로 흔들리는 폭. 클수록 계속 조향해야 하고, 눈이 감겼을 때
  // 물려 있던 조향각도 커져서 사고가 늘어난다. 난이도를 정하는 핵심 값.
  const curveAmplitude = 0.5;

  // 차선 가장자리에 가까워지면 장면이 떨린다. 사고 순간에는 한 번 크게 떨리고 잦아든다.
  const rumble = { threshold: 0.8, rate: 3, crashDecay: 2, pixels: 4 };
  // 차선 상태 문구를 가르는 이탈도(0 = 차선 중앙, +1 = 갓길, −1 = 옆 차선 경계)
  const laneWords = { shoulder: 0.75, centered: 0.35 };

  // ══ 튜닝 상수: 화면(난이도와 무관) ═══════════════════════════
  // 보닛과 운전대의 자리는 "발밑 노면이 얼마나 가려지는가"를 정하므로 옛 값 그대로 둔다.
  const cockpit = { hoodTop: 0.8, hoodDrop: 0.09, hoodCrown: 0.045, dashHeight: 0.06, wheelX: 0.34, wheelY: 0.995, wheelRadius: [0.2, 0.24], wheelTurn: 0.6 };
  const look = {
    pad: 12,               // 떨림으로 밀려도 가장자리가 비지 않게 넉넉히 칠하는 폭
    stripStep: 3,          // 차선을 몇 줄마다 꺾어 그릴지(작을수록 매끄럽다)
    beamReach: 135,        // 전조등이 노면을 밝히는 거리(m)
    beamPower: 1.5,
    ambient: 0.05,         // 불빛이 닿지 않는 곳에 남는 밝기
    markReach: 360,        // 차선의 반사 도료가 되비치는 거리(m). 노면보다 멀리 보인다
    markPower: 1.2,
    bandMeters: 9,         // 잔디·럼블 띠가 번갈아 바뀌는 간격
    dashMeters: 14,        // 차선 점선: 이만큼 긋고 이만큼 쉰다
    bandLimit: 300,        // 이보다 먼 띠는 한 픽셀이 안 된다
    lineWidth: 0.05,       // 차선 한 줄의 폭(월드 단위)
    rumbleWidth: 0.324,    // 럼블 띠의 폭 = 반폭 × 0.09
    carBody: 0.76,         // 반대편 차의 높이(월드 단위)
    railBehind: 22,        // 가드레일을 내 뒤로 몇 m까지 잇는지(시점은 26 m 뒤에 있다)
    lampNear: 0.02,        // 반대편 차가 보이는 범위(원근 계수)
    lampFar: 1.9,
    stars: 72,             // 별의 수(가장 넓은 장면에서)
    starArea: 3600,        // 별 하나가 차지하는 하늘의 넓이(px²)
    lidReach: 0.56,        // 눈꺼풀 한 짝이 덮는 높이. 둘이 만나면 가운데 12%가 겹쳐 빈틈이 없다
    lidSag: 0.12,          // 감기는 도중에 눈꺼풀 선이 휘는 정도
    lidDim: 0.45,          // 눈이 가늘어지는 동안 눈꺼풀 사이(아직 보이는 틈)까지 어두워지는 정도
    // 다 감겼을 때 장면을 가리는 정도(0 = 그대로 보임, 1 = 완전한 암전). 밤 도로라 바탕이 이미 어둡다.
    // 이보다 짙으면 차선이 안 보여 "밀려나는 것을 지켜본다"가 안 되고, 이보다 옅으면 눈을 감았다는 느낌이 사라진다.
    shutVeil: 0.62,
    seamGlow: 0.28,        // 다 감겼을 때 눈꺼풀이 맞닿는 선에 남는 붉은 기의 세기. 짙으면 그 뒤의 소실점(마주 오는 차)이 묻힌다
    shutAt: 0.98,          // 이보다 감기면 "눈이 감겼습니다"
    figureFrom: 0.72,      // 이만큼 감긴 뒤부터 눈 감고 달린 거리의 숫자가 떠오른다
  };
  const timing = {
    crashViewSeconds: 1.8,  // 사고 뒤, 뜬 눈으로 상황을 보는 시간. 그다음에 결과가 온다
    stopViewSeconds: 0.5,   // 스스로 멈췄을 때는 짧게
    startCueSeconds: 5,     // 출발 직후 "도로가 휜다"를 알려 주는 시간
    calmCueSeconds: 60,     // 눈이 감기지 않는 판에서 이만큼 지나면 한 줄을 띄운다
  };
  const curveLayout = { height: 140, margin: { top: 22, right: 20, bottom: 26, left: 44 }, inset: 5, sampleStep: 0.05, noteLift: 66, noteLean: 12, labelChar: 7.9, labelHeight: 11, labelGap: 5, dot: 6, dotHeld: 8 };
  const barsLayout = { rowHeight: 34, barHeight: 14, capRadius: 4, margin: { top: 28, right: 46, bottom: 30, left: 88 } };

  // ══ 모델 ════════════════════════════════════════════════════
  // 여기부터 "장면 그리기" 전까지는 DOM을 건드리지 않는다. 검증 스크립트가 이 함수들을 직접 민다.

  const drive = {
    status: "idle",   // idle | driving | crashed | stopped
    settings: null,   // 출발할 때의 수면시간으로 정한 위험도. 그 판을 끝까지 쓴다
    speed: speedRange.start / 3.6,
    curveDistance: 0, // 굴곡 전용 거리. 항상 기준속도로 흐른다
    travelled: 0,
    carX: 0,
    steer: 0,
    elapsed: 0,
    nextCheckIn: checkInterval,
    eye: "open",      // open | closing | shut | opening
    lid: 0,           // 0 완전히 뜬 상태, 1 완전히 감긴 상태
    shutRemaining: 0,
    closures: 0,
    blindTime: 0,
    blindDistance: 0,
    shake: 0,
    traffic: [],
    // 실제로 눌려 있는 키와 조향에 반영된 키를 나눠 기억한다. 눈이 감긴 동안 누르기 시작한 키는
    // 감긴 동안에는 먹지 않지만, 눈을 뜨는 순간부터는 먹어야 한다(옛 구현은 뗐다 다시 눌러야 했다).
    held: { left: false, right: false },
    applied: { left: false, right: false },
    result: null,     // 끝난 판의 기록. 사고 순간의 값으로 멈춘다
  };
  // 검증용: 반대편 차를 끄면 정면충돌 없이 도로 이탈만 볼 수 있다.
  const hooks = { traffic: true };

  function severity(hours) {
    if (hours >= risk.safeHours) return 0;
    return clamp(Math.log(risk.safeHours / hours) / Math.log(risk.safeHours / risk.peakHours), 0, 1);
  }

  function riskFor(hours) {
    const level = severity(hours);
    return {
      hours,
      probability: level,
      closeSeconds: risk.minCloseSeconds + (risk.maxCloseSeconds - risk.minCloseSeconds) * level,
    };
  }

  function meanTimeToClosure(probability) {
    if (probability <= 0) return Infinity;
    return checkInterval / probability;
  }

  function roadCenterAt(d) {
    return (
      curveAmplitude *
      (1.24 * Math.sin(d * 0.0135) + 0.6 * Math.sin(d * 0.0069 + 1.7) + 0.2 * Math.sin(d * 0.031 + 0.6))
    );
  }

  // 실제 거리(내 앞 몇 m)를 굴곡용 거리로 바꾼다. 현재 위치는 항상 연속이라
  // 주행 중 속도를 바꿔도 도로가 옆으로 튀지 않는다.
  function roadCenterAhead(distanceAhead) {
    return roadCenterAt(drive.curveDistance + distanceAhead * (speedRef / drive.speed));
  }

  // 월드 좌표에 고정된 의사난수. 매 프레임 같은 값이 나와야 깜박이지 않는다.
  function noiseAt(index) {
    const value = Math.sin(index * 127.1) * 43758.5453;
    return value - Math.floor(value);
  }

  // 중앙선 기준 위치. 0이 중앙선, +가 내 방향 차선, -가 반대편 차선.
  const laneOffset = () => drive.carX - roadCenterAhead(0);
  // 내 주행 차선 중앙 기준 이탈. 0이 차선 중앙, -1이 옆 차선 경계, +1이 갓길.
  const laneDeviation = () => (laneOffset() - road.homeLane) / road.laneHalf;
  // 운전석은 차체 중앙보다 왼쪽에 있으므로 시점도 그만큼 왼쪽에 둔다.
  const cameraX = () => drive.carX - road.driverOffset;
  // 월드 거리 -> 원근 계수 p (1이 화면 맨 아래, 0이 지평선)
  const perspectiveAt = (distance) => road.lookScale / (distance - drive.travelled + road.lookScale);
  const oncomingLateral = (car) => roadCenterAhead(car.distance - drive.travelled) - car.lane + car.jitter;

  function laneState() {
    const deviation = laneDeviation();
    if (laneOffset() <= 0) return { label: "중앙선 침범", level: "danger", deviation };
    if (deviation > laneWords.shoulder) return { label: "갓길 이탈 직전", level: "danger", deviation };
    if (Math.abs(deviation) < laneWords.centered) return { label: "차선 중앙", level: "ok", deviation };
    if (deviation < -laneWords.centered) return { label: "옆 차선으로 벗어남", level: "warn", deviation };
    return { label: "차선에서 벗어남", level: "warn", deviation };
  }

  function spawnTraffic() {
    if (!hooks.traffic) return;
    const furthest = drive.traffic.reduce((max, car) => Math.max(max, car.distance), drive.travelled);
    if (furthest > drive.travelled + oncoming.spawnAhead) return;

    const [low, high] = Math.random() < oncoming.clusterChance ? oncoming.closeGap : oncoming.openGap;
    const gap = low + Math.random() * (high - low);
    // 반대편도 2차선이므로 어느 쪽 차선으로 올지 고른다.
    const laneIndex = Math.floor(Math.random() * road.lanesPerSide);
    drive.traffic.push({
      distance: Math.max(furthest, drive.travelled + oncoming.minAhead) + gap,
      lane: road.laneHalf * (2 * laneIndex + 1),
      jitter: (Math.random() - 0.5) * oncoming.wobble,
      warm: Math.random() < 0.5,   // 전조등의 빛깔(그림에만 쓴다). 난수를 뽑는 차례는 옛 코드와 같다
    });
  }

  function updateTraffic(dt) {
    drive.traffic.forEach((car) => {
      car.distance -= oncoming.speed * dt;
    });
    drive.traffic = drive.traffic.filter((car) => car.distance - drive.travelled > oncoming.behindLimit);
    spawnTraffic();

    if (drive.status !== "driving") return;

    const hit = drive.traffic.find(
      (car) =>
        Math.abs(car.distance - drive.travelled) < oncoming.halfLength &&
        Math.abs(oncomingLateral(car) - drive.carX) < oncoming.halfWidth * 2,
    );
    if (hit !== undefined) {
      finish("crashed", "head-on", drive.eye === "open" ? "중앙선을 넘어 정면충돌했습니다" : "눈이 감긴 사이 중앙선을 넘어 정면충돌했습니다");
    }
  }

  // 판을 끝낸다. 기록은 이 순간의 값으로 멈춘다: 시간은 이 프레임을 시작할 때의 값,
  // 가린 시간·거리는 이 프레임 몫까지 더한 값(옛 결과 카드와 같다).
  function finish(status, kind, reason) {
    drive.result = {
      status, kind, reason,
      hours: drive.settings.hours,
      elapsed: drive.elapsed,
      closures: drive.closures,
      blindTime: drive.blindTime,
      blindDistance: drive.blindDistance,
      safe: drive.settings.probability <= 0,
    };
    drive.status = status;
    drive.shutRemaining = 0;
    // 판이 끝나면 눈은 자동으로 떠진다(감겨 있었다면).
    if (drive.eye !== "open") drive.eye = "opening";
    drive.shake = status === "crashed" ? 1 : 0;
    drive.held.left = false;
    drive.held.right = false;
  }

  function triggerClosure() {
    drive.eye = "closing";
    drive.closures += 1;
    drive.shutRemaining = drive.settings.closeSeconds * (1 + Math.random() * closeJitter);
  }

  function updateEye(dt) {
    if (drive.eye === "open") {
      if (drive.status !== "driving") return;
      drive.nextCheckIn -= dt;
      if (drive.nextCheckIn > 0) return;

      drive.nextCheckIn = checkInterval;
      if (Math.random() < drive.settings.probability) triggerClosure();
      return;
    }

    // 판이 끝난 뒤에는 세지 않는다. 사고 뒤 눈이 뜨는 0.3초까지 "가린 시간"에 들어가던 것을 막는다.
    if (drive.status === "driving") {
      drive.blindTime += dt;
      drive.blindDistance += drive.speed * dt;
    }

    if (drive.eye === "closing") {
      drive.lid = Math.min(1, drive.lid + dt / lidCloseTime);
      if (drive.lid >= 1) drive.eye = "shut";
      return;
    }

    if (drive.eye === "shut") {
      drive.shutRemaining -= dt;
      if (drive.shutRemaining <= 0) drive.eye = "opening";
      return;
    }

    drive.lid = Math.max(0, drive.lid - dt / lidOpenTime);
    if (drive.lid <= 0) {
      drive.eye = "open";
      drive.nextCheckIn = reopenGrace;
    }
  }

  // 한 단계. 차례가 곧 약속이다: 눈 → 조향 → 전진 → 반대편 차(정면충돌) → 떨림 → 이탈 → 시간.
  function step(dt) {
    if (drive.status === "idle") return;
    updateEye(dt);

    if (drive.status !== "driving") {
      updateTraffic(dt);   // 판이 끝난 뒤에도 반대편 차는 계속 지나간다
      drive.shake = Math.max(0, drive.shake - dt * rumble.crashDecay);
      return;
    }

    // 눈이 감기면 새 입력은 받지 않지만, 감기기 직전에 넣고 있던 조향은 그대로 유지된다.
    // 오른쪽을 누른 채로 잠들면 계속 오른쪽으로 간다.
    if (drive.eye === "open") {
      drive.applied.left = drive.held.left;
      drive.applied.right = drive.held.right;
      const target = (drive.applied.left ? -1 : 0) + (drive.applied.right ? 1 : 0);
      const reach = steerRate * dt;
      drive.steer += clamp(target - drive.steer, -reach, reach);
    }

    drive.travelled += drive.speed * dt;
    drive.curveDistance += speedRef * dt;
    drive.carX += drive.steer * maxLateral * dt;

    updateTraffic(dt);
    if (drive.status !== "driving") return;

    const offset = laneOffset();
    const deviation = Math.abs(laneDeviation());
    drive.shake = deviation > rumble.threshold ? Math.min(1, drive.shake + dt * rumble.rate) : Math.max(0, drive.shake - dt * rumble.rate);

    if (offset > road.halfWidth) {
      finish("crashed", "shoulder", drive.eye === "open" ? "갓길 쪽으로 도로를 벗어났습니다" : "눈이 감긴 동안 도로를 벗어났습니다");
      return;
    }
    if (offset < -road.halfWidth) {
      finish("crashed", "far-side", drive.eye === "open" ? "반대편 갓길로 도로를 벗어났습니다" : "눈이 감긴 동안 반대편으로 도로를 벗어났습니다");
      return;
    }

    drive.elapsed += dt;
  }

  function resetDrive(hours, speedKmh) {
    drive.settings = riskFor(hours);
    drive.speed = speedKmh / 3.6;
    drive.travelled = 0;
    drive.curveDistance = 0;
    drive.carX = roadCenterAt(0) + road.homeLane;   // 바깥 주행 차선 중앙에서 출발
    drive.steer = 0;
    drive.traffic = [];
    drive.blindDistance = 0;
    drive.elapsed = 0;
    drive.nextCheckIn = checkInterval;
    drive.eye = "open";
    drive.lid = 0;
    drive.shutRemaining = 0;
    drive.closures = 0;
    drive.blindTime = 0;
    drive.shake = 0;
    drive.result = null;
    // 키를 누른 채 출발해도 중립에서 시작한다.
    drive.held.left = drive.held.right = false;
    drive.applied.left = drive.applied.right = false;
  }

  function startDrive(hours, speedKmh) {
    resetDrive(hours, speedKmh);
    drive.status = "driving";
  }

  function stopDrive() {
    if (drive.status === "driving") finish("stopped", "stopped", "사고 없이 스스로 멈췄습니다");
  }

  // 누르는 것은 주행 중에만 받는다. 떼는 것은 언제나 받는다(키가 눌린 채 남지 않게).
  function pressKey(direction, pressed) {
    if (pressed && drive.status !== "driving") return;
    drive.held[direction] = pressed;
  }

  // ══ 화면에 적는 글 ══════════════════════════════════════════
  // 같은 값을 화면과 검증 스크립트가 같은 함수로 읽는다. 글자 하나까지 여기서 정한다.

  const bandFor = (hours) => crashRiskData.find((row) => hours >= row.min && hours < row.max);

  function evaluate(hours, speedKmh) {
    const level = riskFor(hours);
    const speed = speedKmh / 3.6;
    const safe = level.probability <= 0;
    const gap = meanTimeToClosure(level.probability);
    // "그 사이 N m"는 반올림하기 전의 감김 초로 셈한다(적힌 3.3초로 셈하면 1 m가 어긋난다).
    const blindMeters = safe ? 0 : Math.round(level.closeSeconds * speed);
    const hoursText = formatDuration(hours);
    const closeText = safe ? "없음" : level.closeSeconds.toFixed(1) + "초";
    return {
      hours, speedKmh, speed, safe, gap, blindMeters,
      probability: level.probability,
      closeSeconds: level.closeSeconds,
      hoursText,
      probabilityText: safe ? "0%" : (level.probability * 100).toFixed(1) + "%",
      probabilityHint: safe
        ? "충분히 잤습니다. 눈이 저절로 감기지 않습니다."
        : checkInterval + "초마다 판정, 평균 " + Math.round(gap) + "초에 한 번",
      closeText,
      closeHint: safe
        ? "미세수면이 발생하지 않는 구간입니다."
        : "그 사이 약 " + blindMeters + "m를 무의식으로 주행",
      metersText: blindMeters + "m",
      // 고른 값을 한 문장으로 옮긴다. 숫자 두 개가 아니라 "얼마나 자주, 얼마나 오래, 몇 미터"로.
      sentence: safe
        ? "충분히 잤습니다. 눈이 저절로 감기지 않습니다."
        : hoursText + " 자면 약 " + Math.round(gap) + "초에 한 번, 한 번에 " + closeText + "씩 눈이 감깁니다. 그 사이 " + blindMeters + "m를 아무도 운전하지 않습니다.",
      speedText: speedKmh + " km/h",
      speedHint: "초당 " + speed.toFixed(1) + "m. 주행 중에도 바꿀 수 있습니다.",
      fourSeconds: "시속 " + speedKmh + "km는 초당 약 " + speed.toFixed(1) + "m입니다. 눈이 4초 감기면 " + Math.round(speed * 4) + "m를 아무도 운전하지 않는 상태로 달립니다.",
      band: bandFor(hours),
    };
  }

  // 달리는 동안의 계기. 화면에는 차선 문구와 눈 감은 동안의 거리만 내고, 나머지는 결과에서 보인다.
  function readout() {
    return {
      time: drive.elapsed.toFixed(1) + "초",
      speed: Math.round(drive.speed * 3.6) + " km/h",
      closures: drive.closures + "회",
      blind: Math.round(drive.blindDistance) + " m",
      lane: laneState().label,
    };
  }

  function resultTexts(result) {
    const hoursText = formatDuration(result.hours);
    const time = result.elapsed.toFixed(1) + "초";
    const blindTime = result.blindTime.toFixed(1) + "초";
    const meters = Math.round(result.blindDistance);
    const crashed = result.status === "crashed";
    const band = bandFor(result.hours);
    let body;
    if (result.closures > 0) body = "눈이 감긴 동안 차는 멈추지 않았습니다. 그 거리만큼 아무도 운전하지 않았습니다.";
    else if (crashed) body = "이번에는 눈이 감기기 전에 조향에서 먼저 벗어났습니다.";
    else body = result.safe ? "충분히 잔 판에서는 아무 일도 일어나지 않습니다." : "이번에는 눈이 감기기 전에 멈췄습니다.";
    const headlineParts = [
      hoursText + " 자고 " + time + ".",
      result.closures > 0 ? "그중 " + blindTime + ", " + meters + "m는 아무도 운전하지 않았습니다." : "눈은 한 번도 감기지 않았습니다.",
    ];
    return {
      kicker: crashed ? "사고" : "멈춤",
      title: hoursText + " 수면으로 " + time + " 주행",
      headline: headlineParts.join(" "),
      headlineParts,
      emphasis: result.closures > 0 ? blindTime + ", " + meters + "m" : "",
      reasonLabel: crashed ? "사고 원인" : "",
      reason: result.reason + (crashed ? "" : "."),
      body,
      time,
      closures: result.closures + "회",
      blind: meters + " m (" + blindTime + ")",
      real: band.ratio === 1 ? "실제 통계에서는 기준 구간(1.0배)" : "실제 통계에서는 사고율 " + band.ratio.toFixed(1) + "배",
    };
  }

  const hints = {
    driving: "주행 중입니다. 수면시간은 다음 출발부터 적용됩니다. (속도는 지금 바로 반영)",
    changed: "설정이 바뀌었습니다. 출발을 누르면 새 수면시간으로 시작합니다.",
    idle: "슬라이더를 옮기거나 그래프를 드래그한 뒤 출발을 누르세요.",
  };
  const cues = {
    start: "도로가 계속 휩니다. 가만히 두면 차선을 벗어납니다.",
    calm: "1분이 지났습니다. 아무 일도 일어나지 않는 것이 이 판의 결과입니다.",
  };
  const blindWords = {
    shut: "눈이 감겼습니다",
    frozen: "핸들은 눈이 감기기 직전 그대로입니다.",
    ignored: "지금 누른 조작은 먹지 않습니다. 핸들은 그대로입니다.",
  };

  // ══ 상태 ════════════════════════════════════════════════════
  const state = { hours: hoursRange.start, speedKmh: speedRange.start };
  // 해보기 단추가 거는 상태. 수면시간을 정하는 것은 곧바로 달린다(약속한 장면은 달려야 보인다).
  const tries = {
    blackout: { set: { hours: 2 }, run: true },
    fast: { set: { speedKmh: 180 }, run: false },
    unaware: { set: { hours: 5 }, run: true },
    frozen: { set: { hours: 3 }, run: true },
  };
  let phase = "ready";        // ready | driving | aftermath | result
  let lastRunHours = null;    // 마지막으로 출발한 판의 수면시간. "설정이 바뀌었습니다"의 기준
  let narrating = "setting";  // 해설 문장이 말하는 것: 고른 값(setting) | 방금 끝난 판(run)
  let aftermathLeft = 0;
  let cueShown = "";

  // ══ 요소 ════════════════════════════════════════════════════
  const root = $("ms-root");
  const frame = $("ms-frame");
  const canvasNode = $("ms-canvas");
  const blindNode = $("ms-blind");
  const cueNode = $("ms-cue");
  // 차선 표시는 두 군데다: 넓은 화면은 장면의 대시보드, 좁은 화면은 조향 단추 사이.
  const laneNodes = Array.from(document.querySelectorAll("[data-lane]"));
  const laneDots = Array.from(document.querySelectorAll("[data-lane-dot]"));
  const wheelNode = $("ms-blind-wheel");
  const resultNode = $("ms-result");
  const liveNode = $("ms-live");
  const statusNode = $("ms-status");
  const curveNode = $("ms-curve");
  const barsNode = $("ms-bars");
  const speedInput = $("ms-speed");
  const tryButtons = Array.from(document.querySelectorAll("[data-try]"));

  // 같은 값이 여러 자리에 적힌다(넓은 화면의 결과판, 좁은 화면의 결과 줄). data-out 이름 하나로 한 번에 채운다.
  const outs = {};
  document.querySelectorAll("[data-out]").forEach((node) => {
    (outs[node.dataset.out] = outs[node.dataset.out] || []).push(node);
  });
  function setOut(key, text) {
    (outs[key] || []).forEach((node) => { if (node.textContent !== text) node.textContent = text; });
  }

  // ══ 장면 그리기 ═════════════════════════════════════════════
  // 색은 styles.css의 토큰이 유일한 원본이다. 여기서는 읽어서 섞기만 한다.
  const paintNames = {
    skyTop: "--ms-sky-top", skyLow: "--ms-sky-low", skyGlow: "--ms-sky-glow", star: "--ms-star", moon: "--glow-moon",
    ridgeFar: "--ms-ridge-far", ridge: "--ms-ridge", town: "--ms-town",
    grass: "--ms-grass", grassAlt: "--ms-grass-alt", asphalt: "--ms-asphalt", night: "--ms-night",
    line: "--ms-line", center: "--ms-line-center", rumbleRed: "--ms-rumble", rumblePale: "--ms-rumble-pale",
    rail: "--ms-rail", reflector: "--ms-reflector", beam: "--ms-beam", lampWarm: "--ms-lamp-warm", lampCool: "--ms-lamp-cool",
    carBody: "--ms-car", hood: "--ms-hood", hoodSheen: "--ms-hood-sheen", dash: "--ms-dash", wheel: "--ms-wheel", wheelEdge: "--ms-wheel-edge",
    lid: "--ms-lid", lidGlow: "--ms-lid-glow", gauge: "--moon",
  };
  const full = [255, 255, 255];   // 곱하기 섞기에서 "어둡게 하지 않음"
  const paint = {};
  function loadPaint() {
    Object.keys(paintNames).forEach((key) => {
      const hex = token(paintNames[key]).replace("#", "");
      const ok = /^[0-9a-f]{6}$/i.test(hex);
      if (!ok) console.error("색 토큰을 읽지 못했습니다: " + paintNames[key] + " (페이지 전용 CSS가 빠졌는지 확인하세요)");
      paint[key] = ok ? [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) : [0, 0, 0];
    });
  }
  const ink = (channels, alpha) => "rgb(" + channels[0] + " " + channels[1] + " " + channels[2] + (alpha === undefined ? "" : " / " + clamp(alpha, 0, 1).toFixed(3)) + ")";
  const blend = (from, to, t) => [0, 1, 2].map((at) => Math.round(lerp(from[at], to[at], clamp(t, 0, 1))));

  // 전조등이 닿는 정도(0~1). 노면은 가까이만 밝고, 반사 도료를 칠한 차선은 훨씬 멀리까지 되비친다.
  const litAt = (ahead) => look.ambient + (1 - look.ambient) * Math.pow(clamp(1 - ahead / look.beamReach, 0, 1), look.beamPower);
  const markAt = (ahead) => 0.1 + 0.9 * Math.pow(clamp(1 - ahead / look.markReach, 0, 1), look.markPower);

  let view = { ctx: null, width: 0, height: 0, dpr: 1 };
  // 한 프레임의 원근 표. 지평선에서 아래로 한 픽셀씩, 그 줄의 도로 중앙(px)과 1단위의 길이(px).
  const table = { n: 0, hy: 0, depth: 0, cx: [], unit: [] };

  function buildTable(W, H) {
    const hy = H * road.horizonRatio;
    const depth = H - hy;
    const unitPx = W * road.unitRatio;
    const camera = cameraX();
    const n = Math.ceil(depth) + look.pad;
    table.n = n; table.hy = hy; table.depth = depth;
    for (let i = 0; i <= n; i += 1) {
      const p = i / depth;
      // 지평선 줄(p = 0)은 한 점이다. 0으로 나누지 않게 가장 먼 거리로 둔다.
      const ahead = p > 0 ? Math.min(road.lookLimit, road.lookScale * (1 / p - 1)) : road.lookLimit;
      table.cx[i] = W / 2 + (roadCenterAhead(Math.max(ahead, -road.lookScale * 0.5)) - camera) * unitPx * p;
      table.unit[i] = unitPx * p;
    }
  }
  // 앞쪽 거리(m) → 표의 줄 번호(소수). 내 뒤(음수)는 화면 아래로 나간다.
  const rowAt = (ahead) => (table.depth * road.lookScale) / (Math.max(ahead, -road.lookScale * 0.5) + road.lookScale);
  function screenX(lateral, row) {
    const at = clamp(row, 0, table.n);
    const low = Math.floor(at);
    const high = Math.min(table.n, low + 1);
    const t = at - low;
    return lerp(table.cx[low], table.cx[high], t) + lateral * lerp(table.unit[low], table.unit[high], t);
  }
  // 도로를 따라 흐르는 띠 하나를 길에 보탠다. lateral은 도로 중앙에서의 가로 자리(월드 단위), from·to는 줄 번호.
  // 한 픽셀보다 가늘어지면 minPx로 버틴다(먼 차선이 끊겨 보이지 않게).
  function strip(ctx, left, right, from, to, minPx) {
    const a = clamp(Math.min(from, to), 0, table.n);
    const b = clamp(Math.max(from, to), 0, table.n);
    if (b - a < 0.05) return;
    const rows = [a];
    for (let row = Math.ceil(a + 0.001); row < b; row += look.stripStep) rows.push(row);
    rows.push(b);
    const edges = rows.map((row) => {
      let xl = screenX(left, row);
      let xr = screenX(right, row);
      if (minPx && xr - xl < minPx) { const mid = (xl + xr) / 2; xl = mid - minPx / 2; xr = mid + minPx / 2; }
      return [xl, xr, table.hy + row];
    });
    ctx.moveTo(edges[0][0], edges[0][2]);
    for (let at = 1; at < edges.length; at += 1) ctx.lineTo(edges[at][0], edges[at][2]);
    for (let at = edges.length - 1; at >= 0; at -= 1) ctx.lineTo(edges[at][1], edges[at][2]);
    ctx.closePath();
  }
  // 거리에 따라 달라지는 빛을 세로 그러데이션 하나로 만든다(땅이 평평하므로 화면의 높이가 곧 거리다).
  const gradientStops = [0, 0.02, 0.04, 0.07, 0.1, 0.14, 0.19, 0.26, 0.36, 0.5, 0.7, 1];
  function depthGradient(ctx, colorAt) {
    const gradient = ctx.createLinearGradient(0, table.hy, 0, table.hy + table.depth);
    gradientStops.forEach((t) => {
      const ahead = t > 0 ? road.lookScale * (1 / t - 1) : Infinity;
      gradient.addColorStop(t, colorAt(ahead));
    });
    return gradient;
  }

  function paintSky(ctx, W, H, drift) {
    const { hy } = table;
    const pad = look.pad;
    const sky = ctx.createLinearGradient(0, 0, 0, hy);
    sky.addColorStop(0, ink(paint.skyTop));
    sky.addColorStop(0.55, ink(blend(paint.skyTop, paint.skyLow, 0.45)));
    sky.addColorStop(1, ink(paint.skyLow));
    ctx.fillStyle = sky;
    ctx.fillRect(-pad, -pad, W + pad * 2, hy + pad);

    // 별: 자리는 화면 비율로 고정한다(창 크기를 바꿔도 같은 하늘). 도로가 휘면 아주 조금 따라 돈다.
    // 작은 장면에서는 별도 덜 뿌린다(같은 수를 뿌리면 눈발처럼 보인다).
    const stars = Math.min(look.stars, Math.round((W * hy) / look.starArea));
    for (let at = 0; at < stars; at += 1) {
      const x = ((noiseAt(at * 3 + 11) * 1.1 - 0.05) * W + drift * 0.5 + W) % W;
      const y = Math.pow(noiseAt(at * 3 + 12), 1.4) * hy * 0.9;
      const size = 0.7 + noiseAt(at * 3 + 13) * 1.1;
      // 지평선 가까이는 도시의 빛에 묻힌다.
      ctx.fillStyle = ink(paint.star, (0.25 + 0.6 * noiseAt(at + 200)) * (1 - Math.pow(y / hy, 2)));
      ctx.fillRect(x, y, size, size);
    }

    // 달: 운전석에서 오른쪽 위. 빛무리만 넓고 원반은 작다.
    const moonX = W * 0.865 + drift * 0.5;
    const moonY = hy * 0.3;
    const moonR = Math.max(3, H * 0.014);
    const halo = ctx.createRadialGradient(moonX, moonY, 0, moonX, moonY, moonR * 9);
    halo.addColorStop(0, ink(paint.moon, 0.22));
    halo.addColorStop(1, ink(paint.moon, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(moonX - moonR * 9, moonY - moonR * 9, moonR * 18, moonR * 18);
    ctx.fillStyle = ink(paint.moon, 0.9);
    ctx.beginPath();
    ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
    ctx.fill();

    // 먼 도시의 빛: 지평선에 낮게 깔린 번짐. 능선의 윤곽이 이 빛을 등지고 선다.
    const glowX = W * 0.5 + drift * 1.6;
    ctx.save();
    ctx.translate(glowX, hy);
    ctx.scale(W * 0.62, H * 0.2);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, ink(paint.skyGlow, 0.85));
    glow.addColorStop(0.45, ink(paint.skyGlow, 0.3));
    glow.addColorStop(1, ink(paint.skyGlow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 1);
    ctx.restore();

    // 능선 두 겹. 먼 도로의 굴곡을 따라 아주 조금만 움직인다(먼 것은 덜, 가까운 것은 더).
    const ridge = (x, center, scale, phase) => {
      const u = (x - center) / W;
      return hy - H * scale * (0.5 + 0.3 * Math.sin(u * 5.3 + phase) + 0.16 * Math.sin(u * 11.7 + phase * 2.3) + 0.07 * Math.sin(u * 27 + phase * 0.7));
    };
    [[drift, 0.085, 0.9, paint.ridgeFar], [drift * 1.7, 0.052, 3.1, paint.ridge]].forEach(([shift, scale, phase, color]) => {
      ctx.fillStyle = ink(color);
      ctx.beginPath();
      ctx.moveTo(-pad, hy + 1);
      for (let x = -pad; x <= W + pad; x += 6) ctx.lineTo(x, ridge(x, W / 2 + shift, scale, phase));
      ctx.lineTo(W + pad, hy + 1);
      ctx.closePath();
      ctx.fill();
    });

    // 능선 아래 마을의 불빛 몇 점.
    for (let at = 0; at < 14; at += 1) {
      const x = W / 2 + drift * 1.7 + (noiseAt(at * 5 + 31) - 0.5) * W * 1.05;
      const y = hy - 1 - noiseAt(at * 5 + 32) * H * 0.012;
      ctx.fillStyle = ink(paint.town, 0.35 + 0.5 * noiseAt(at * 5 + 33));
      ctx.fillRect(x, y, 1.4, 1.2);
    }
  }

  function paintGround(ctx, W) {
    const { hy, depth, n } = table;
    const pad = look.pad;
    ctx.fillStyle = ink(paint.grass);
    ctx.fillRect(-pad, hy, W + pad * 2, depth + pad);

    // 잔디 띠: 거리에 따라 명암이 번갈아 바뀌어 속도감을 준다. 땅이 평평하므로 띠는 가로줄이다.
    const size = look.bandMeters;
    ctx.fillStyle = ink(paint.grassAlt);
    for (let k = Math.floor(drive.travelled / size) - 2; ; k += 1) {
      const near = k * size - drive.travelled;
      if (near > look.bandLimit) break;
      if (k % 2 === 0) continue;
      const y0 = hy + clamp(rowAt(near + size), 0, n);
      const y1 = hy + clamp(rowAt(near), 0, n);
      if (y1 - y0 > 0.2) ctx.fillRect(-pad, y0, W + pad * 2, y1 - y0);
    }

    // 노면은 단색이다. 속도감은 럼블 띠와 차선 점선이 맡는다.
    ctx.fillStyle = ink(paint.asphalt);
    ctx.beginPath();
    strip(ctx, -road.halfWidth, road.halfWidth, 0, n, 0);
    ctx.fill();

    // 럼블 띠: 도로 양쪽 가장자리의 적·백 칸.
    [paint.rumbleRed, paint.rumblePale].forEach((color, parity) => {
      ctx.fillStyle = ink(color);
      ctx.beginPath();
      for (let k = Math.floor(drive.travelled / size) - 2; ; k += 1) {
        const near = k * size - drive.travelled;
        if (near > look.bandLimit) break;
        if ((((k % 2) + 2) % 2) !== parity) continue;
        const from = rowAt(near + size);
        const to = rowAt(near);
        strip(ctx, -road.halfWidth - look.rumbleWidth, -road.halfWidth, from, to, 1.2);
        strip(ctx, road.halfWidth, road.halfWidth + look.rumbleWidth, from, to, 1.2);
      }
      ctx.fill();
    });
  }

  // 전조등: 여기까지 그린 땅은 "다 밝은" 그림이다. 불빛이 닿지 않는 만큼을 곱해서 어둡게 한다.
  function paintBeam(ctx, W, H) {
    const { hy, depth } = table;
    const pad = look.pad;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-pad, hy, W + pad * 2, depth + pad);
    ctx.clip();
    ctx.globalCompositeOperation = "multiply";
    // 거리: 먼 쪽은 불빛이 닿지 않는다.
    ctx.fillStyle = depthGradient(ctx, (ahead) => ink(blend(paint.night, full, litAt(ahead))));
    ctx.fillRect(-pad, hy, W + pad * 2, depth + pad);
    // 옆: 불빛은 차 앞에서 부채꼴로 퍼진다. 우측통행의 하향등이라 오른쪽이 조금 더 멀리 간다.
    const carScreenX = W / 2 + road.driverOffset * W * road.unitRatio;
    ctx.translate(carScreenX + W * 0.03, hy + depth * 0.5);
    ctx.scale(W * 0.6, depth * 0.95);
    const spread = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    spread.addColorStop(0, ink(full));
    spread.addColorStop(0.45, ink(blend(paint.night, full, 0.86)));
    spread.addColorStop(0.75, ink(blend(paint.night, full, 0.42)));
    spread.addColorStop(1, ink(blend(paint.night, full, 0.14)));
    ctx.fillStyle = spread;
    ctx.fillRect(-3, -3, 6, 6);
    ctx.restore();

    // 노면에 고인 빛(따뜻한 기운만 살짝 더한다).
    ctx.save();
    ctx.beginPath();
    ctx.rect(-pad, hy, W + pad * 2, depth + pad);
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(carScreenX + W * 0.02, hy + depth * 0.62);
    ctx.scale(W * 0.34, depth * 0.5);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    pool.addColorStop(0, ink(paint.beam, 0.13));
    pool.addColorStop(1, ink(paint.beam, 0));
    ctx.fillStyle = pool;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function paintMarkings(ctx) {
    const { n } = table;
    const w = look.lineWidth;
    const half = road.halfWidth;
    const white = depthGradient(ctx, (ahead) => ink(paint.line, markAt(ahead)));
    const yellow = depthGradient(ctx, (ahead) => ink(paint.center, markAt(ahead)));

    ctx.fillStyle = white;
    ctx.beginPath();
    // 양쪽 가장자리의 흰 실선.
    strip(ctx, -half + w * 0.6, -half + w * 1.6, 0, n, 1);
    strip(ctx, half - w * 1.6, half - w * 0.6, 0, n, 1);
    // 같은 방향 차선끼리는 넘어도 되는 흰 점선으로 나눈다.
    const size = look.dashMeters;
    for (let k = Math.floor(drive.travelled / size) - 2; ; k += 1) {
      const near = k * size - drive.travelled;
      if (near > road.lookLimit) break;
      if (k % 2 !== 0) continue;
      const from = rowAt(near + size);
      const to = rowAt(near);
      for (let lane = 1; lane < road.lanesPerSide; lane += 1) {
        const shift = road.laneHalf * 2 * lane;
        strip(ctx, -shift - w / 2, -shift + w / 2, from, to, 1);
        strip(ctx, shift - w / 2, shift + w / 2, from, to, 1);
      }
    }
    ctx.fill();

    // 중앙선은 넘으면 안 되는 선이므로 끊기지 않는 노란 실선 두 줄로 그린다.
    ctx.fillStyle = yellow;
    ctx.beginPath();
    strip(ctx, -w * 1.8, -w * 0.8, 0, n, 1);
    strip(ctx, w * 0.8, w * 1.8, 0, n, 1);
    ctx.fill();
  }

  // 내 쪽 갓길 바깥의 가드레일. 기둥 위치를 월드 격자에 고정한다(그리기 범위에 맞춰 잡으면 매 프레임 어긋나 깜박인다).
  function paintRoadside(ctx, W) {
    const { hy, depth } = table;
    const unitPx = W * road.unitRatio;
    const camera = cameraX();
    const spacing = scenery.fenceSpacing;
    // 눈높이보다 낮은 보는 내 옆을 지나 화면 아래로 빠질 때까지 보인다. 그만큼 뒤쪽 기둥까지 잇는다.
    const first = Math.ceil((drive.travelled - look.railBehind) / spacing);
    const last = Math.floor((drive.travelled + road.drawLimit) / spacing);
    const lateralOf = (ahead) => roadCenterAhead(ahead) + road.halfWidth + scenery.fenceOutside;

    const place = (index) => {
      const p = perspectiveAt(index * spacing);
      const ahead = index * spacing - drive.travelled;
      return { x: W / 2 + (lateralOf(ahead) - camera) * unitPx * p, y: hy + p * depth, unit: unitPx * p, ahead };
    };
    const stands = (index) => noiseAt(Math.floor(index / scenery.fenceRun)) <= scenery.fenceDensity;
    // 먼 것부터 그려서 가까운 것이 위로 오게 한다. 없는 자리는 null로 남겨 이어짐을 끊는다.
    // 발밑(보닛 아래)까지 이어 그려야 가드레일이 허공에서 끊기지 않는다.
    const posts = [];
    for (let index = last; index >= first; index -= 1) posts.push(stands(index) ? place(index) : null);

    // 가드레일은 불빛을 받은 만큼만 보인다. 먼 쪽에는 반사 표지의 점만 남는다.
    const top = scenery.fenceHeight;
    // 전조등은 앞을 비춘다. 내 옆과 뒤의 보는 빛을 덜 받는다.
    const beside = (ahead) => clamp((ahead + 6) / 16, 0.22, 1);
    const steel = (ahead, gain) => ink(blend(paint.night, paint.rail, litAt(ahead) * beside(ahead) * gain));
    for (let at = 0; at < posts.length - 1; at += 1) {
      const far = posts[at];
      const near = posts[at + 1];
      if (far === null || near === null) continue;
      const ahead = (far.ahead + near.ahead) / 2;
      // 물결 모양 보(W-beam): 넓은 띠 하나에 가운데 골의 그늘 한 줄.
      const band = (from, to, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(far.x, far.y - top * from * far.unit);
        ctx.lineTo(near.x, near.y - top * from * near.unit);
        ctx.lineTo(near.x, near.y - top * to * near.unit);
        ctx.lineTo(far.x, far.y - top * to * far.unit);
        ctx.closePath();
        ctx.fill();
      };
      band(0.92, 0.6, steel(ahead, 0.8));
      band(0.92, 0.86, steel(ahead, 1));
      band(0.78, 0.73, steel(ahead, 0.45));
    }
    // 덩어리의 양 끝: 보를 땅으로 비스듬히 내려 묻는다(뚝 잘린 단면으로 끝나지 않게).
    posts.forEach((post, at) => {
      if (post === null) return;
      const index = last - at;
      [[at - 1, index + 0.6], [at + 1, index - 0.6]].forEach(([neighbor, endIndex]) => {
        if (neighbor >= 0 && neighbor < posts.length && posts[neighbor] !== null) return;
        if (neighbor < 0 || neighbor >= posts.length) { if (stands(last - neighbor)) return; }
        const end = place(endIndex);
        ctx.fillStyle = steel(post.ahead, 0.8);
        ctx.beginPath();
        ctx.moveTo(post.x, post.y - top * 0.92 * post.unit);
        ctx.lineTo(end.x, end.y - top * 0.12 * end.unit);
        ctx.lineTo(end.x, end.y);
        ctx.lineTo(post.x, post.y - top * 0.6 * post.unit);
        ctx.closePath();
        ctx.fill();
      });
    });
    posts.forEach((post, at) => {
      if (post === null) return;
      const width = Math.max(1, post.unit * 0.055);
      ctx.fillStyle = steel(post.ahead, 0.5);
      ctx.fillRect(post.x - width / 2, post.y - top * post.unit * 0.6, width, top * post.unit * 0.6);
      // 반사 표지: 기둥 둘에 하나. 불빛보다 멀리서부터 보이고, 지나가며 빠르게 흐른다.
      if ((last - at) % 2 !== 0) return;
      const dot = Math.max(1.3, post.unit * 0.055);
      ctx.fillStyle = ink(paint.reflector, markAt(post.ahead));
      ctx.beginPath();
      ctx.arc(post.x, post.y - top * post.unit * 0.76, dot / 2 + 0.3, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function paintTraffic(ctx, W, H) {
    const { hy, depth } = table;
    const unitPx = W * road.unitRatio;
    const camera = cameraX();
    const visible = drive.traffic
      .map((car) => ({ car, p: perspectiveAt(car.distance) }))
      .filter((entry) => entry.p > look.lampNear && entry.p < look.lampFar)
      .sort((a, b) => a.p - b.p);   // 먼 차부터 그린다

    visible.forEach(({ car, p }) => {
      const unit = unitPx * p;
      const x = W / 2 + (oncomingLateral(car) - camera) * unit;
      const groundY = hy + p * depth;
      const bodyWidth = oncoming.halfWidth * 2 * unit;
      const bodyHeight = look.carBody * unit;      // 차 전체의 높이
      const ahead = car.distance - drive.travelled;
      const lamp = car.warm ? paint.lampWarm : paint.lampCool;
      const lampY = groundY - bodyHeight * 0.44;

      // 밤에는 차체보다 불빛이 먼저 보인다. 차체는 내 전조등이 닿을 만큼 가까워져야 어두운 윤곽으로 드러난다.
      if (bodyWidth > 5) {
        const lit = litAt(ahead) * 0.6;
        const lower = bodyHeight * 0.58;            // 범퍼에서 보닛까지
        const cabinTop = groundY - bodyHeight;
        const cabinFoot = groundY - lower;
        const tone = (gain) => ink(blend(paint.night, paint.carBody, lit * gain));
        // 바닥의 그림자와 바퀴
        ctx.fillStyle = ink(paint.night, 0.6);
        ctx.beginPath();
        ctx.ellipse(x, groundY, bodyWidth * 0.6, bodyHeight * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink(paint.night);
        [-1, 1].forEach((side) => ctx.fillRect(x + side * bodyWidth * 0.4 - bodyWidth * 0.08, groundY - bodyHeight * 0.2, bodyWidth * 0.16, bodyHeight * 0.2));
        // 지붕과 앞유리: 위가 좁은 사다리꼴
        ctx.fillStyle = tone(0.75);
        ctx.beginPath();
        ctx.moveTo(x - bodyWidth * 0.44, cabinFoot + 1);
        ctx.lineTo(x - bodyWidth * 0.33, cabinTop + bodyHeight * 0.04);
        ctx.quadraticCurveTo(x, cabinTop - bodyHeight * 0.03, x + bodyWidth * 0.33, cabinTop + bodyHeight * 0.04);
        ctx.lineTo(x + bodyWidth * 0.44, cabinFoot + 1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = ink(paint.night, 0.9);
        ctx.beginPath();
        ctx.moveTo(x - bodyWidth * 0.39, cabinFoot);
        ctx.lineTo(x - bodyWidth * 0.3, cabinTop + bodyHeight * 0.09);
        ctx.lineTo(x + bodyWidth * 0.3, cabinTop + bodyHeight * 0.09);
        ctx.lineTo(x + bodyWidth * 0.39, cabinFoot);
        ctx.closePath();
        ctx.fill();
        // 아래 몸통
        ctx.fillStyle = tone(1);
        ctx.beginPath();
        ctx.roundRect(x - bodyWidth / 2, cabinFoot, bodyWidth, lower - bodyHeight * 0.1, bodyWidth * 0.07);
        ctx.fill();
        ctx.fillStyle = tone(0.55);
        ctx.fillRect(x - bodyWidth * 0.3, groundY - bodyHeight * 0.3, bodyWidth * 0.6, bodyHeight * 0.1);
      }

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      // 노면에 비친 빛: 차 앞(내 쪽)으로 길게 늘어진다.
      if (bodyWidth > 3) {
        ctx.save();
        ctx.translate(x, groundY + bodyHeight * 0.25);
        ctx.scale(bodyWidth * 1.5, bodyHeight * 0.75);
        const spill = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        spill.addColorStop(0, ink(lamp, 0.22));
        spill.addColorStop(1, ink(lamp, 0));
        ctx.fillStyle = spill;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
      // 눈부심: 멀리서는 한 점, 가까워질수록 번진다.
      const glare = Math.max(H * 0.012, bodyWidth * 1.2);
      [-1, 1].forEach((side) => {
        const lx = x + side * bodyWidth * 0.34;
        const halo = ctx.createRadialGradient(lx, lampY, 0, lx, lampY, glare);
        halo.addColorStop(0, ink(lamp, 0.85));
        halo.addColorStop(0.12, ink(lamp, 0.4));
        halo.addColorStop(0.45, ink(lamp, 0.09));
        halo.addColorStop(1, ink(lamp, 0));
        ctx.fillStyle = halo;
        ctx.fillRect(lx - glare, lampY - glare, glare * 2, glare * 2);
      });
      // 가로로 번지는 빛줄기(유리창에 맺힌 빛).
      const streak = glare * 2.2;
      const flare = ctx.createLinearGradient(x - streak, 0, x + streak, 0);
      flare.addColorStop(0, ink(lamp, 0));
      flare.addColorStop(0.5, ink(lamp, 0.22));
      flare.addColorStop(1, ink(lamp, 0));
      ctx.fillStyle = flare;
      ctx.fillRect(x - streak, lampY - Math.max(0.5, glare * 0.012), streak * 2, Math.max(1, glare * 0.024));
      ctx.restore();

      const lampR = Math.max(0.8, bodyWidth * 0.1);
      ctx.fillStyle = ink(blend(lamp, full, 0.6));
      [-1, 1].forEach((side) => {
        ctx.beginPath();
        ctx.arc(x + side * bodyWidth * 0.34, lampY, lampR, 0, Math.PI * 2);
        ctx.fill();
      });
    });
  }

  function paintCockpit(ctx, W, H) {
    const pad = look.pad;
    const hoodTop = H * cockpit.hoodTop;
    const edgeY = hoodTop + H * cockpit.hoodDrop;
    const crownY = hoodTop - H * cockpit.hoodCrown;

    // 보닛: 발밑 노면을 가린다. 윗선에만 전조등 빛이 얇게 걸린다.
    const body = ctx.createLinearGradient(0, hoodTop - H * 0.03, 0, H);
    body.addColorStop(0, ink(paint.hoodSheen));
    body.addColorStop(0.22, ink(blend(paint.hoodSheen, paint.hood, 0.7)));
    body.addColorStop(0.6, ink(paint.hood));
    body.addColorStop(1, ink(paint.hood));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(-pad, H + pad);
    ctx.lineTo(-pad, edgeY);
    ctx.quadraticCurveTo(W * 0.5, crownY, W + pad, edgeY);
    ctx.lineTo(W + pad, H + pad);
    ctx.closePath();
    ctx.fill();
    const rim = ctx.createLinearGradient(0, 0, W, 0);
    rim.addColorStop(0, ink(paint.beam, 0));
    rim.addColorStop(0.3, ink(paint.beam, 0.2));
    rim.addColorStop(0.55, ink(paint.beam, 0.34));
    rim.addColorStop(0.8, ink(paint.beam, 0.2));
    rim.addColorStop(1, ink(paint.beam, 0));
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(1, H * 0.003);
    ctx.beginPath();
    ctx.moveTo(-pad, edgeY);
    ctx.quadraticCurveTo(W * 0.5, crownY, W + pad, edgeY);
    ctx.stroke();

    // 대시보드: 보닛 아래의 짙은 띠. 윗선 하나로만 구분한다.
    const dashY = H - H * cockpit.dashHeight;
    ctx.fillStyle = ink(paint.dash);
    ctx.fillRect(-pad, dashY, W + pad * 2, H * cockpit.dashHeight + pad);
    ctx.fillStyle = ink(paint.hoodSheen, 0.9);
    ctx.fillRect(-pad, dashY, W + pad * 2, 1);

    // 좌핸들 차량이므로 운전대는 화면 중앙보다 왼쪽에 있다. 조향에 따라 돈다.
    const wheelR = Math.min(W * cockpit.wheelRadius[0], H * cockpit.wheelRadius[1]);
    const rimWidth = Math.max(6, wheelR * 0.12);
    ctx.save();
    ctx.translate(W * cockpit.wheelX, H * cockpit.wheelY);
    ctx.rotate(drive.steer * cockpit.wheelTurn);
    ctx.lineCap = "round";
    // 살 두 개와 가운데 뭉치: 테만 떠 있으면 운전대로 읽히지 않는다.
    ctx.strokeStyle = ink(paint.wheel);
    ctx.lineWidth = Math.max(5, wheelR * 0.15);
    ctx.beginPath();
    ctx.moveTo(-wheelR * 0.94, -wheelR * 0.2);
    ctx.lineTo(-wheelR * 0.3, -wheelR * 0.14);
    ctx.moveTo(wheelR * 0.94, -wheelR * 0.2);
    ctx.lineTo(wheelR * 0.3, -wheelR * 0.14);
    ctx.stroke();
    ctx.fillStyle = ink(paint.wheel);
    ctx.beginPath();
    ctx.ellipse(0, 0, wheelR * 0.4, wheelR * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ink(paint.wheelEdge, 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, wheelR * 0.4, wheelR * 0.3, 0, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
    // 테
    ctx.strokeStyle = ink(paint.wheel);
    ctx.lineWidth = rimWidth;
    ctx.beginPath();
    ctx.arc(0, 0, wheelR, Math.PI * 1.06, Math.PI * 1.94);
    ctx.stroke();
    // 테의 윗면에 걸린 빛.
    ctx.strokeStyle = ink(paint.wheelEdge, 0.85);
    ctx.lineWidth = Math.max(1, wheelR * 0.018);
    ctx.beginPath();
    ctx.arc(0, 0, wheelR + rimWidth * 0.36, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    // 12시 표시: 핸들이 얼마나 돌아가 있는지 한눈에 읽힌다.
    ctx.strokeStyle = ink(paint.gauge, 0.95);
    ctx.lineWidth = Math.max(2, rimWidth * 0.3);
    ctx.beginPath();
    ctx.arc(0, 0, wheelR, Math.PI * 1.48, Math.PI * 1.52);
    ctx.stroke();
    ctx.restore();
  }

  // 앞유리의 테두리: 양쪽 기둥과 룸미러. 밖을 "내다보는" 느낌은 가장자리가 만든다. 도로를 가리지 않는 자리에만 둔다.
  function paintGlassFrame(ctx, W, H) {
    const pad = look.pad;
    ctx.fillStyle = ink(paint.hood);
    // 왼쪽 기둥(운전석 쪽이라 더 굵다)과 오른쪽 기둥.
    ctx.beginPath();
    ctx.moveTo(-pad, -pad);
    ctx.lineTo(W * 0.052, -pad);
    ctx.quadraticCurveTo(W * 0.02, H * 0.32, -pad, H * 0.74);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W + pad, -pad);
    ctx.lineTo(W * 0.972, -pad);
    ctx.quadraticCurveTo(W * 0.992, H * 0.3, W + pad, H * 0.6);
    ctx.closePath();
    ctx.fill();
    // 룸미러: 차의 한가운데는 운전자의 오른쪽 위다.
    const mirrorW = Math.min(W * 0.11, H * 0.33);
    const mirrorH = mirrorW * 0.3;
    const mirrorX = W * 0.655;
    ctx.fillRect(mirrorX + mirrorW * 0.44, -pad, mirrorW * 0.12, pad + H * 0.03);
    ctx.beginPath();
    ctx.roundRect(mirrorX, H * 0.022, mirrorW, mirrorH, mirrorH * 0.32);
    ctx.fill();
    // 거울에는 뒤쪽의 어두운 하늘만 비친다.
    const glass = ctx.createLinearGradient(0, H * 0.022, 0, H * 0.022 + mirrorH);
    glass.addColorStop(0, ink(paint.skyLow, 0.55));
    glass.addColorStop(1, ink(paint.skyTop, 0.2));
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.roundRect(mirrorX + mirrorH * 0.1, H * 0.022 + mirrorH * 0.1, mirrorW - mirrorH * 0.2, mirrorH * 0.8, mirrorH * 0.26);
    ctx.fill();

    // 네 귀만 어둡다. 장면이 가로로 길어서 둥근 그늘을 쓰면 좌우 3분의 1이 통째로 어두워진다. 그래서 타원으로 편다.
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(W / 2, H / 2);
    const corner = ctx.createRadialGradient(0, 0, 0.86, 0, 0, 1.42);
    corner.addColorStop(0, ink(paint.lid, 0));
    corner.addColorStop(1, ink(paint.lid, 0.62));
    ctx.fillStyle = corner;
    ctx.fillRect(-1.1, -1.1, 2.2, 2.2);
    ctx.restore();
  }

  // 눈꺼풀: 위아래에서 내려와 가운데서 만난다. 매 프레임 lid 값을 그대로 그린다(전환 효과를 따로 두지 않는다).
  function paintLids(ctx, W, H) {
    const lid = drive.lid;
    if (lid <= 0) return;
    const cover = lid * look.lidReach * H;
    // 감기는 도중에는 눈꼬리 쪽이 먼저 닫힌다. 다 뜨거나 다 감기면 곧은 선이다.
    const sag = Math.sin(Math.PI * lid) * look.lidSag * H;
    const dim = lid * look.lidDim;
    ctx.save();
    ctx.fillStyle = ink(paint.lid, dim);   // 눈이 가늘어지면 전체가 어두워진다
    ctx.fillRect(0, 0, W, H);
    ctx.shadowColor = ink(paint.lidGlow, 0.95);
    ctx.shadowBlur = H * 0.07 * view.dpr;
    // 눈꺼풀은 반투명하다. 위의 어둠과 겹쳤을 때 가려지는 정도가 shutVeil이 되도록 불투명도를 거꾸로 셈한다.
    ctx.fillStyle = ink(paint.lid, 1 - (1 - look.shutVeil) / (1 - dim));
    // 두 짝을 한 경로로 묶어 한 번에 칠한다. 따로 칠하면 다 감겼을 때 둘이 겹치는 가운데 띠(높이의 12%)만
    // 두 번 어두워져, 하필 도로의 소실점 위에 검은 줄이 생긴다.
    ctx.beginPath();
    ctx.moveTo(-40, -40);
    ctx.lineTo(W + 40, -40);
    ctx.lineTo(W + 40, cover + sag);
    ctx.quadraticCurveTo(W / 2, cover - sag, -40, cover + sag);
    ctx.closePath();
    // 아래 짝도 위 짝과 같은 방향(시계 방향)으로 돈다: 왼쪽 아래 → 눈꺼풀 선 → 오른쪽 아래.
    // 반대로 돌면 겹친 띠의 감김수가 0이 되어 그 자리만 칠해지지 않는다.
    ctx.moveTo(-40, H + 40);
    ctx.lineTo(-40, H - cover - sag);
    ctx.quadraticCurveTo(W / 2, H - cover + sag, W + 40, H - cover - sag);
    ctx.lineTo(W + 40, H + 40);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // 다 감기면 맞닿는 선에 아주 어두운 붉은 기가 남는다(눈꺼풀 너머의 빛).
    if (lid > 0.9) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(W * 0.7, H * 0.2);
      const seam = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      seam.addColorStop(0, ink(paint.lidGlow, (lid - 0.9) * 10 * look.seamGlow));
      seam.addColorStop(1, ink(paint.lidGlow, 0));
      ctx.fillStyle = seam;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }

  function render() {
    const { ctx, width: W, height: H } = view;
    if (!ctx || !W || !H) return;
    const still = prefersReducedMotion();
    buildTable(W, H);
    // 먼 도로의 굴곡만큼 하늘과 능선을 민다.
    const drift = -roadCenterAhead(road.lookLimit) * W * road.unitRatio * 0.06;

    ctx.save();
    // 떨림은 장식이다. 움직임 줄이기에서는 끈다(차선 문구가 같은 것을 말한다).
    if (drive.shake > 0 && !still) {
      const amount = drive.shake * rumble.pixels;
      ctx.translate((Math.random() - 0.5) * amount, (Math.random() - 0.5) * amount);
    }
    paintSky(ctx, W, H, drift);
    paintGround(ctx, W);
    paintBeam(ctx, W, H);
    paintMarkings(ctx);
    paintRoadside(ctx, W);
    paintTraffic(ctx, W, H);
    // 정면충돌의 순간: 마주 온 불빛이 시야를 덮었다가 잦아든다.
    if (!still && drive.result && drive.result.kind === "head-on" && drive.shake > 0) {
      ctx.fillStyle = ink(paint.lampWarm, drive.shake * drive.shake * 0.5);
      ctx.fillRect(-look.pad, -look.pad, W + look.pad * 2, H + look.pad * 2);
    }
    paintCockpit(ctx, W, H);
    paintGlassFrame(ctx, W, H);
    ctx.restore();
    paintLids(ctx, W, H);
  }

  // ══ 그래프 ══════════════════════════════════════════════════
  // 그림 2-2: 시뮬레이터 곡선. 곡선 위의 점이 곧 수면시간 슬라이더다.
  let curve = null;   // { x, y, marker }
  let curveHeld = false;

  function drawCurve() {
    const fr = chart.frame(curveNode, { height: curveLayout.height, margin: curveLayout.margin });
    const { plot } = fr;
    // 왼쪽 끝(2시간)의 점이 세로축 눈금 글자(100%)에 닿지 않게 곡선을 몇 px 들여 시작한다.
    const x = chart.scale(hoursRange.min, hoursRange.max, plot.left + curveLayout.inset, plot.right);
    const y = chart.scale(0, 1, plot.bottom, plot.top);
    chart.axisY(fr, { scale: y, ticks: [0, 0.5, 1], format: (value) => Math.round(value * 100) + "%", baseline: false });
    const ticks = [];
    for (let hour = hoursRange.min; hour <= hoursRange.max; hour += 1) ticks.push({ value: hour, label: hour % 2 === 0 ? hour + "시간" : "" });
    chart.axisX(fr, { scale: x, ticks });
    const tone = "--tone: var(--d-pressure)";
    fr.add("path", { class: "c-area", style: tone, d: chart.areaPath(severity, hoursRange.min, risk.safeHours, curveLayout.sampleStep, x, y, 0) });
    fr.add("path", { class: "c-line", style: tone, d: chart.linePath(severity, hoursRange.min, hoursRange.max, curveLayout.sampleStep, x, y) });
    // 8시간에서 바닥에 닿고 그 뒤로는 계속 0이다. 그림이 스스로 말하게 한다.
    // 주석은 두 격자선 사이의 빈 띠에 놓고 바닥에 누운 구간의 한가운데를 가리킨다. 8시간의 꺾이는 점을 가리키면
    // 지시선이 7~8시간대의 이름표가 놓일 자리를 지나간다.
    // 글자는 그림 안에 다 들어와야 한다(좁은 그림에서 오른쪽으로 잘린 적이 있다): 한 번 놓아 폭을 잰 뒤 넘친 만큼 당겨 다시 놓는다.
    const noteX = x((risk.safeHours + hoursRange.max) / 2);
    const noteAt = (dx) => chart.note(fr, { x: noteX, y: y(0), dx, dy: -curveLayout.noteLift, anchor: "middle", lines: ["8시간부터는 0%"] });
    let note = noteAt(0);
    const noteBox = note.querySelector("text").getBBox();
    const spill = noteBox.x + noteBox.width - plot.right;
    // 아주 좁은 그림에서는 누운 구간이 글자보다 한참 짧다. 글자만 오른쪽 끝에 맞춰 두고 지시선은 뺀다
    // (많이 기운 지시선은 이름표 자리를 지나간다. 글자가 바로 그 구간 위에 있어 가리키지 않아도 읽힌다).
    if (spill > 0) {
      note.remove();
      note = noteAt(-spill);
      if (spill > curveLayout.noteLean) note.querySelectorAll("line, circle").forEach((part) => part.remove());
    }
    // 점의 이름표가 피해 갈 것: 주석의 글자와 지시선
    const words = note.querySelector("text").getBBox();
    const lead = note.querySelector("line");
    const leadAt = (name) => Number(lead.getAttribute(name));
    curve = {
      x, y, plot, width: fr.width, marker: fr.layer("ms-marker"),
      noteBox: { left: words.x, right: words.x + words.width, top: words.y, bottom: words.y + words.height },
      noteLead: lead ? { x1: leadAt("x1"), y1: leadAt("y1"), x2: leadAt("x2"), y2: leadAt("y2") } : { x1: words.x, y1: words.y, x2: words.x, y2: words.y },
    };
    paintCurveMarker();
  }

  function paintCurveMarker() {
    if (!curve) return;
    const { x, y, plot, marker } = curve;
    const view = evaluate(state.hours, state.speedKmh);
    const px = x(state.hours);
    const py = y(view.probability);
    // 이름표는 곡선도 주석도 지나가지 않는 자리에 둔다. 내려가는 곡선이라 점의 오른쪽 위가 대개 비어 있고,
    // 맨 왼쪽(점이 꼭대기)에서는 오른쪽 옆이 비어 있다. 8시간 언저리에서는 주석의 지시선을 피해 자리를 바꾼다.
    const { labelChar, labelHeight, labelGap } = curveLayout;
    const labelWidth = view.probabilityText.length * labelChar;
    const places = [
      { x: px + 10, y: py - 10, anchor: "start" },   // 오른쪽 위
      { x: px - 10, y: py - 13, anchor: "end" },     // 왼쪽 위
      { x: px + 12, y: py + 4, anchor: "start" },    // 오른쪽 옆
    ];
    if (state.hours <= 3) places.unshift(places.pop());
    const boxOf = (place) => {
      const left = place.anchor === "end" ? place.x - labelWidth : place.x;
      return { left: left - labelGap, right: left + labelWidth + labelGap, top: place.y - labelHeight - labelGap, bottom: place.y + labelGap };
    };
    const inside = (box, pointX, pointY) => pointX >= box.left && pointX <= box.right && pointY >= box.top && pointY <= box.bottom;
    const clear = (box) => {
      if (box.left < plot.left || box.right > curve.width || box.top < 0) return false;
      const { noteBox, noteLead } = curve;
      if (box.left < noteBox.right && box.right > noteBox.left && box.top < noteBox.bottom && box.bottom > noteBox.top) return false;
      for (let at = 0; at <= 16; at += 1) {
        const t = at / 16;
        // 주석의 지시선
        if (inside(box, lerp(noteLead.x1, noteLead.x2, t), lerp(noteLead.y1, noteLead.y2, t))) return false;
        // 곡선
        const sx = lerp(box.left, box.right, t);
        if (sx <= plot.right && inside(box, sx, y(severity(x.invert(sx))))) return false;
      }
      return true;
    };
    const label = places.find((place) => clear(boxOf(place))) || places[0];
    marker.replaceChildren(
      WWS.create("line", { class: "ms-marker__drop", x1: px, x2: px, y1: py, y2: plot.bottom }),
      WWS.create("circle", { class: "ms-marker__ring", cx: px, cy: py, r: (curveHeld ? curveLayout.dotHeld : curveLayout.dot) + 4 }),
      WWS.create("circle", { class: "ms-marker__dot", cx: px, cy: py, r: curveHeld ? curveLayout.dotHeld : curveLayout.dot }),
      WWS.create("text", { class: "c-strong c-halo ms-marker__value", x: label.x, y: label.y, "text-anchor": label.anchor, "data-curve-label": "" }, view.probabilityText)
    );
  }

  // 그림 2-3: 책의 그림 12. 출처가 있는 데이터라 곡선과 다른 문법(가로 막대, 값은 막대 끝에 직접)으로 그린다.
  let barsBand = null;
  const barsTip = chart.tip(barsNode);
  function drawBars() {
    const rows = crashRiskData;
    const { rowHeight, barHeight, capRadius, margin } = barsLayout;
    const fr = chart.frame(barsNode, { height: margin.top + rows.length * rowHeight + margin.bottom, margin });
    const { plot } = fr;
    const x = chart.scale(0, crashRiskMax, plot.left, plot.right);
    const ticks = [];
    for (let value = 2; value <= crashRiskMax; value += 2) ticks.push({ value, label: "×" + value });
    chart.axisX(fr, { scale: x, ticks, grid: true });
    fr.add("line", { class: "c-axis", x1: plot.left, x2: plot.left, y1: plot.top, y2: plot.bottom });
    // 축 제목은 눈금 줄의 왼쪽 끝(구간 이름 기둥 아래)에 둔다.
    fr.add("text", { class: "c-quiet", x: plot.left - 10, y: plot.bottom + 18, "text-anchor": "end" }, "사고 확률");
    // 기준(7시간 이상 = 1.0배)만 점선이다.
    fr.add("line", { class: "c-base", x1: x(1), x2: x(1), y1: plot.top - 6, y2: plot.bottom });
    fr.add("text", { class: "c-quiet", x: x(1), y: plot.top - 12, "text-anchor": "middle" }, "기준 ×1");
    const current = bandFor(state.hours);
    barsBand = current.label;
    rows.forEach((row, at) => {
      const on = row === current;
      const cy = plot.top + rowHeight * (at + 0.5);
      const end = x(row.ratio);
      const top = cy - barHeight / 2;
      const r = Math.min(capRadius, (end - plot.left) / 2);
      fr.add("text", { class: on ? "c-strong" : "", x: plot.left - 10, y: cy + 4, "text-anchor": "end" }, row.name);
      // 막대의 끝(자료 쪽)만 둥글게, 뿌리는 축에 반듯하게 붙인다.
      fr.add("path", {
        class: "ms-bar" + (on ? " is-on" : ""),
        d: "M" + plot.left + " " + top + "H" + (end - r) + "Q" + end + " " + top + " " + end + " " + (top + r) + "V" + (top + barHeight - r) + "Q" + end + " " + (top + barHeight) + " " + (end - r) + " " + (top + barHeight) + "H" + plot.left + "Z",
      });
      fr.add("text", { class: "c-num c-halo" + (on ? " c-strong" : ""), x: end + 8, y: cy + 4 }, row.ratio.toFixed(1));
      // 막대보다 넓은 줄 전체가 값을 읽는 자리다.
      const hit = fr.add("rect", { class: "ms-bar__hit", x: 0, y: cy - rowHeight / 2, width: fr.width, height: rowHeight });
      hit.addEventListener("pointerenter", () => barsTip.show(end, cy - rowHeight / 2, row.name + " 수면", [{ key: "band", tone: on ? "var(--moon)" : "var(--d-ref)", name: "사고율", value: row.ratio.toFixed(1) + "배" }]));
      hit.addEventListener("pointerleave", () => barsTip.hide());
    });
  }

  function paintTables() {
    const curveRows = [];
    for (let hours = hoursRange.min; hours <= hoursRange.max + 1e-9; hours += hoursRange.step) {
      const view = evaluate(hours, state.speedKmh);
      curveRows.push([view.hoursText, view.probabilityText, view.closeText]);
    }
    chart.table($("ms-curve-table"), {
      caption: "수면시간별 눈이 감길 확률과 한 번 감겨 있는 시간(시뮬레이터 곡선, 게임용으로 조정한 값)",
      columns: ["수면시간", "눈이 감길 확률", "한 번 감기면"],
      rows: curveRows,
    });
    chart.table($("ms-bars-table"), {
      caption: "수면시간별 자동차 사고율(7시간 이상 = 1.0배). 출처: AAA Foundation for Traffic Safety, Tefft (2016)",
      columns: ["지난 24시간의 수면시간", "사고율(배)"],
      rows: crashRiskData.map((row) => [row.name, row.ratio.toFixed(1)]),
    });
  }

  // ══ 화면 맞추기 ═════════════════════════════════════════════
  function hintText() {
    if (phase === "driving") return hints.driving;
    if (lastRunHours !== null && lastRunHours !== state.hours) return hints.changed;
    return hints.idle;
  }

  // 고른 값(수면시간·속도)에서 나오는 글과 그림을 한꺼번에 맞춘다.
  function paintSetting() {
    const view = evaluate(state.hours, state.speedKmh);
    setOut("hours", view.hoursText);
    setOut("probability", view.probabilityText);
    setOut("probabilityHint", view.probabilityHint);
    setOut("close", view.closeText);
    setOut("closeHint", view.closeHint);
    setOut("meters", view.metersText);
    setOut("speedHint", view.speedHint);
    setOut("fourSeconds", view.fourSeconds);
    setOut("realSay", view.band.ratio === 1
      ? "지금 고른 " + view.hoursText + "은 기준이 되는 구간입니다. 실제 통계의 사고율 1.0배가 여기입니다."
      : "지금 고른 " + view.hoursText + "은 " + view.band.name + " 구간입니다. 실제 통계에서 사고율은 7시간 이상 잔 사람의 " + view.band.ratio.toFixed(1) + "배였습니다.");
    root.dataset.band = view.band.label;
    paintStatus();
    paintCurveMarker();
    if (barsBand !== view.band.label) drawBars();
    WWS.pressed(tryButtons, (button) => WWS.sameState(state, tries[button.dataset.try].set));
  }

  function paintStatus() {
    const view = evaluate(state.hours, state.speedKmh);
    const main = narrating === "run" && drive.result ? resultTexts(drive.result).body : view.sentence;
    setOut("statusMain", main);
    setOut("statusHint", hintText());
  }

  function paintPhase() {
    root.dataset.phase = phase;
    frame.dataset.phase = phase;
    resultNode.hidden = phase !== "result";
    $("ms-ready").hidden = phase !== "ready";
    $("ms-dash").hidden = phase !== "driving";
    $("ms-strip-setting").hidden = phase === "result";
    $("ms-strip-record").hidden = phase !== "result";
  }

  function paintResult() {
    const texts = resultTexts(drive.result);
    setOut("resKicker", texts.kicker);
    setOut("resTitle", texts.title);
    // 큰 문장: 두 문장을 저마다 한 덩어리로 묶어 줄이 문장 사이에서 먼저 갈리게 하고, "몇 초, 몇 미터"만 굵게 세운다.
    // 글자는 texts.headline과 같다.
    const [first, second] = texts.headlineParts;
    const [lead, tail] = texts.emphasis ? second.split(texts.emphasis) : [second, ""];
    (outs.resHeadline || []).forEach((node) => node.replaceChildren(
      el("span", { text: first }), " ",
      el("span", {}, texts.emphasis ? [lead, el("b", { text: texts.emphasis }), tail] : [lead])
    ));
    setOut("resReasonLabel", texts.reasonLabel);
    setOut("resReason", texts.reason);
    setOut("resTime", texts.time);
    setOut("resClosures", texts.closures);
    setOut("resBlind", texts.blind);
    setOut("resReal", texts.real);
  }

  const say = (text) => { liveNode.textContent = text; };

  // 달리는 동안 프레임마다 맞추는 글. 장면에는 도로만 두고, 차선 문구와 눈 감은 동안의 거리만 얹는다.
  function syncScene() {
    const blind = drive.eye !== "open";
    const shut = drive.lid > look.shutAt;
    // 눈이 감긴 동안에는 도로도 차선 표시도 흐릿하게만 보인다(styles.css). 보이지만 고칠 수는 없다.
    if (frame.dataset.eye !== drive.eye) { frame.dataset.eye = drive.eye; root.dataset.eye = drive.eye; }
    if (frame.dataset.shut !== String(shut)) {
      frame.dataset.shut = String(shut);
      // 화면 문구와 같은 말로 알린다.
      if (shut && phase === "driving") say(blindWords.shut);
    }
    blindNode.hidden = !(blind && phase === "driving") && !(drive.lid > 0 && phase !== "ready");
    if (!blindNode.hidden) {
      // 숫자는 눈이 거의 다 감긴 뒤에 떠오른다(감기는 도중의 도로 위에 겹치지 않게).
      blindNode.style.opacity = clamp((drive.lid - look.figureFrom) / (1 - look.figureFrom), 0, 1).toFixed(3);
      const meters = drive.result ? drive.result.blindDistance : drive.blindDistance;
      setOut("blindLive", String(Math.round(meters)));
      const ignored = drive.held.left !== drive.applied.left || drive.held.right !== drive.applied.right;
      setOut("blindWheel", ignored ? blindWords.ignored : blindWords.frozen);
      wheelNode.style.setProperty("--turn", (drive.steer * cockpit.wheelTurn).toFixed(3) + "rad");
    }
    if (phase === "driving") {
      const lane = laneState();
      setOut("lane", lane.label);
      laneNodes.forEach((node) => { if (node.dataset.level !== lane.level) node.dataset.level = lane.level; });
      const left = (((clamp(lane.deviation, -1, 1) + 1) / 2) * 100).toFixed(1) + "%";
      laneDots.forEach((dot) => { dot.style.left = left; });
    }
    // 장면 안의 한 줄: 출발 직후 한 번, 그리고 눈이 감기지 않는 판에서 1분이 지났을 때.
    let cue = "";
    if (phase === "driving" && !blind) {
      if (drive.elapsed < timing.startCueSeconds) cue = "start";
      else if (drive.settings.probability <= 0 && drive.elapsed >= timing.calmCueSeconds) cue = "calm";
    }
    if (cue !== cueShown) {
      cueShown = cue;
      cueNode.hidden = cue === "";
      if (cue) { cueNode.textContent = cues[cue]; if (cue === "calm") say(cues.calm); }
    }
  }

  // ══ 진행 ════════════════════════════════════════════════════
  function onFinish() {
    const crashed = drive.status === "crashed";
    phase = "aftermath";
    aftermathLeft = crashed ? timing.crashViewSeconds : timing.stopViewSeconds;
    narrating = "run";
    paintResult();
    paintPhase();
    paintStatus();
    const texts = resultTexts(drive.result);
    say(texts.kicker + ". " + texts.reason + ". " + texts.title + ".");
  }

  // 한 프레임: 모델 한 단계 → 화면 글 → 그림. 검증 스크립트는 rAF를 세워 두고 이 함수를 직접 민다.
  function tick(dt) {
    const before = drive.status;
    step(dt);
    if (before === "driving" && drive.status !== "driving") onFinish();
    if (phase === "aftermath") {
      aftermathLeft -= dt;
      // 눈이 다 뜨고, 상황을 볼 시간이 지난 뒤에 결과를 올린다.
      if (aftermathLeft <= 0 && drive.lid <= 0) {
        phase = "result";
        paintPhase();
        WWS.flash(statusNode, "is-fresh");
      }
    }
    syncScene();
    render();
  }

  const loop = WWS.loop((dt) => {
    tick(dt);
    // 움직임 줄이기: 판이 끝나면 뒤에서 차가 계속 지나가는 장식을 멈춘다.
    if (phase === "result" && prefersReducedMotion() && drive.lid <= 0) loop.stop();
  });

  // 출발하면 장면과 조향 단추가 화면 안에 다 들어와야 한다(가로로 든 휴대전화에서는 제목부가 장면을 밀어낸다).
  function showScene() {
    const view = frame.closest(".stage__view");
    const header = document.querySelector(".site-header");
    const top = header ? header.getBoundingClientRect().bottom : 0;
    const box = view.getBoundingClientRect();
    if (box.top >= top - 1 && box.bottom <= window.innerHeight + 1) return;
    window.scrollBy({ top: box.top - top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function start() {
    startDrive(state.hours, state.speedKmh);
    lastRunHours = state.hours;
    phase = "driving";
    narrating = "setting";
    cueShown = "";
    cueNode.hidden = true;
    say("");
    paintPhase();
    paintStatus();
    syncScene();
    render();
    // 출발하면 키 입력이 곧바로 장면으로 가야 한다.
    frame.focus({ preventScroll: true });
    showScene();
    loop.start();
  }

  function stop() {
    if (phase !== "driving") return;
    stopDrive();
    onFinish();
    syncScene();
    render();
  }

  function setHours(hours) {
    const next = clamp(hours, hoursRange.min, hoursRange.max);
    if (next === state.hours) return;
    state.hours = next;
    // 조절을 만지면 해설은 다시 "고른 값"을 말한다.
    narrating = "setting";
    hoursScrub.set(next);
    paintSetting();
  }

  function setSpeed(speedKmh) {
    state.speedKmh = clamp(speedKmh, speedRange.min, speedRange.max);
    // 속도는 주행 중에도 바로 반영된다. 굴곡용 거리를 따로 두어 도로가 튀지 않는다.
    drive.speed = state.speedKmh / 3.6;
    speedSlider.set(state.speedKmh);
    paintSetting();
    if (!loop.running) render();
  }

  // ══ 조작 묶기 ═══════════════════════════════════════════════
  // 수면시간: 곡선이 곧 슬라이더다. 누르거나 끌면 0.5시간 단위로 붙는다. 방향키로도 같다.
  const hoursScrub = chart.hover(curveNode, {
    mode: "scrub",
    from: hoursRange.min,
    to: hoursRange.max,
    start: hoursRange.start,
    step: hoursRange.step,
    bigStep: hoursRange.bigStep,
    toValue: (px) => (curve ? curve.x.invert(px) : state.hours),
    format: (hours) => { const view = evaluate(hours, state.speedKmh); return view.hoursText + ", 눈이 감길 확률 " + view.probabilityText; },
    onChange: (hours) => { state.hours = hours; narrating = "setting"; paintSetting(); },
  });
  // 끄는 동안 점이 커진다(잡았다는 표시).
  const holdCurve = (held) => { if (curveHeld !== held) { curveHeld = held; paintCurveMarker(); } };
  curveNode.addEventListener("pointerdown", () => holdCurve(true));
  ["pointerup", "pointercancel", "lostpointercapture", "pointerleave"].forEach((name) => curveNode.addEventListener(name, () => holdCurve(false)));

  const speedSlider = WWS.bindSlider(speedInput, {
    format: (value) => value + " km/h",
    onInput: (value) => setSpeed(value),
  });

  $("ms-start").addEventListener("click", start);
  $("ms-again").addEventListener("click", start);
  $("ms-stop").addEventListener("click", stop);

  // 방향키는 주행 중일 때만 가로챈다. 그때에도 값을 옮기는 조절(속도 슬라이더, 곡선)에 초점이 있으면 그 조절의 것이다.
  const steerKeys = { ArrowLeft: "left", ArrowRight: "right" };
  const isValueControl = (node) => Boolean(node && node.matches && node.matches('input[type="range"], [role="slider"]'));
  window.addEventListener("keydown", (event) => {
    const direction = steerKeys[event.key];
    if (direction) {
      if (phase !== "driving" || isValueControl(event.target)) return;
      event.preventDefault();
      pressKey(direction, true);
      return;
    }
    // 그만 달리기: 장면 안에서 Esc.
    if (event.key === "Escape" && phase === "driving" && event.target instanceof Node && root.contains(event.target)) { stop(); return; }
    // 출발 단축키는 장면에 초점이 있을 때만. 링크나 다른 단추의 Enter를 빼앗지 않는다.
    if ((event.key === " " || event.key === "Enter") && event.target === frame && (phase === "ready" || phase === "result")) {
      event.preventDefault();
      start();
    }
  });
  window.addEventListener("keyup", (event) => {
    const direction = steerKeys[event.key];
    if (direction) pressKey(direction, false);
  });
  // 창이 초점을 잃으면 누르고 있던 조향을 모두 푼다(키가 눌린 채 남지 않게).
  window.addEventListener("blur", () => { pressKey("left", false); pressKey("right", false); });

  // 터치 조향: 누르고 있는 동안만. 손가락이 떨어지거나 밖으로 나가면 푼다.
  document.querySelectorAll("[data-steer]").forEach((button) => {
    const direction = button.dataset.steer;
    const release = () => { pressKey(direction, false); button.classList.remove("is-held"); };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pressKey(direction, true);
      button.classList.add("is-held");
    });
    ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"].forEach((name) => button.addEventListener(name, release));
    // 키보드로 이 단추에 왔다면 Space·Enter를 누르고 있는 동안 조향한다.
    button.addEventListener("keydown", (event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); pressKey(direction, true); button.classList.add("is-held"); } });
    button.addEventListener("keyup", (event) => { if (event.key === " " || event.key === "Enter") release(); });
    button.addEventListener("blur", release);
    // 길게 누르면 뜨는 메뉴가 조향을 끊지 않게.
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  });

  // 해보기: 상태를 걸고 → 장면을 짚고 → 안 보이면 굴린다.
  tryButtons.forEach((button) => {
    const item = tries[button.dataset.try];
    WWS.bindTry(button, {
      apply() {
        if (item.set.hours !== undefined) setHours(item.set.hours);
        if (item.set.speedKmh !== undefined) setSpeed(item.set.speedKmh);
        if (item.run) start();
      },
      points: () => (item.run ? [frame] : [$("ms-speed-box"), statusNode]),
      focus: item.run ? frame : speedInput,
    });
  });

  // ══ 처음 그리기 ═════════════════════════════════════════════
  loadPaint();
  // 도판 번호는 nav.js가 매긴다. 결과에서 그림 12로 건너가는 고리가 그 번호를 그대로 부른다.
  setOut("figReal", $("ms-fig-bars").querySelector(".figcap__no").textContent.trim());
  drive.carX = roadCenterAt(0) + road.homeLane;
  spawnTraffic();   // 멈춰 있는 첫 장면에도 먼 불빛 하나가 있다
  view = WWS.canvas(canvasNode, { onResize: () => { if (!loop.running) render(); } });
  WWS.observeWidth(curveNode, drawCurve);
  WWS.observeWidth(barsNode, drawBars);
  paintTables();
  paintPhase();
  paintSetting();
  syncScene();
  render();

  // 검증 스크립트가 화면과 같은 함수를 부를 수 있게 내놓는다.
  window.WWS_MICROSLEEP = {
    constants: { risk, hoursRange, speedRange, crashRiskData, crashRiskMax, checkInterval, reopenGrace, lidCloseTime, lidOpenTime, closeJitter, speedRef, road, oncoming, scenery, steerRate, maxLateral, curveAmplitude, rumble, laneWords, cockpit, timing },
    severity, riskFor, meanTimeToClosure, roadCenterAt, roadCenterAhead, noiseAt, bandFor, evaluate, resultTexts, readout,
    hints, cues, blindWords,
    // 모델만: 화면을 건드리지 않는다(통계용으로 수천 판을 돌릴 때 쓴다).
    model: {
      drive, hooks, step, laneState,
      start: startDrive, stop: stopDrive, press: pressKey,
      offset: laneOffset, deviation: laneDeviation,
      setSpeed(speedKmh) { drive.speed = speedKmh / 3.6; },
    },
    // 화면까지: 단추와 키가 하는 일과 같다.
    get state() { return { hours: state.hours, speedKmh: state.speedKmh, phase, looping: loop.running }; },
    setHours, setSpeed, start, stop, tick,
  };
})();
