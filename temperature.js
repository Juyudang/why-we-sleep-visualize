/* 06 밤에는 선선하게 — 옆에서 본 침실, 열화상으로 그린 사람, 하룻밤의 심부 온도.
   모델(수식과 상수)은 옛 화면에서 한 글자도 바꾸지 않고 옮겼다. 화면은 처음부터 다시 지었다. */
(function () {
  "use strict";

  const WWS = window.WWS;
  if (!WWS || !(WWS.version >= 4)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const clamp = WWS.clamp;

  /* ── 튜닝 상수: 모델 ───────────────────────────────────────────────
     체온 조절 연구의 경향을 옮긴 개념 모델이다. 책에서 온 숫자는 idealRoom(18.3도)과 nightGoal(1도) 둘뿐이고,
     나머지는 장면이 의도한 대로 굴러가게 하려고 정한 값이다. 검증 벡터가 이 값들에 묶여 있다. */
  const night = { start: 22, bedtime: 23, end: 28 };
  const stepHours = 1 / 60;

  // 하루주기가 끌고 가는 심부 온도의 목표. 23:54 무렵을 중심으로 내려간다
  const circadian = { peak: 37.05, floor: 36.25, mid: 23.9, width: 1.05 };
  const startCore = 37.0;
  // 누운 뒤 심부가 목표에서 벗어날 수 있는 폭: 열을 넉넉히 버리면 아래로, 못 버리면 위로
  const drift = { dip: 0.45, hot: 0.42, reserveSpan: 1.6, preDip: 0.2 };
  const coolRate = 3;
  const rateCap = { fall: 1.5, rise: 0.9 };
  // 누운 몸이 내보내야 하는 열(= 열 방출 100%). 깨어 움직이는 동안은 그 wakeLoad배다
  const needed = 0.42;
  const wakeLoad = 1.9;

  const seasons = {
    spring: { label: "봄·가을", outdoor: 14, defaultRoom: 22, pull: 0.3 },
    summer: { label: "한여름", outdoor: 26, defaultRoom: 28, pull: 0.35 },
    winter: { label: "한겨울", outdoor: 0, defaultRoom: 20, pull: 0.14 },
  };
  // 선풍기는 바람(airflow)만 바꾸고, 에어컨만 방을 설정 온도로 빨리 끌고 간다(roomTau)
  const cooling = {
    none: { label: "없음", airflow: 1, roomTau: 3.2 },
    fan: { label: "선풍기", airflow: 1.42, roomTau: 3.2 },
    ac: { label: "에어컨", airflow: 1.16, roomTau: 0.65 },
  };
  const outfits = {
    bare: { label: "속옷 차림", insul: 0.06 },
    light: { label: "반팔 반바지", insul: 0.14 },
    pajama: { label: "긴팔 잠옷", insul: 0.24 },
    fleece: { label: "기모 수면잠옷", insul: 0.34 },
  };
  const beddings = {
    sheet: { label: "홑이불", insul: 0.16 },
    summer: { label: "여름 이불", insul: 0.3 },
    winter: { label: "겨울 이불", insul: 0.46 },
  };
  const maxInsul = 0.85;
  const showers = {
    none: { label: "안 함", boost: 0, heat: 0 },
    cool: { label: "미지근한 샤워", boost: 0.16, heat: 0.03 },
    warm: { label: "따뜻한 샤워", boost: 0.3, heat: 0.12 },
    bath: { label: "따뜻한 목욕", boost: 0.44, heat: 0.26 },
  };
  const showerCurve = { rise: 12, fall: 110, peak: 0.7, heatFall: 22 };
  const vaso = { base: 0.26, gain: 0.54, mid: 23.2, width: 0.72 };
  const gate = { coldFloor: 6, coldFull: 16, min: 0.18, warmStart: 24, warmSpan: 8, warmMax: 0.25 };
  const skinMix = { neutral: 34, distalBase: 0.2, distalGain: 0.55, proxBase: 0.56, proxGain: 0.18 };
  const heatPaths = {
    refGap: 9, trunkBase: 0.45, distalW: 0.62, trunkW: 0.55, sweatW: 0.3,
    sweatStart: 26.5, sweatSpan: 6, coveredHands: 0.75, coveredAir: 0.45,
  };
  const comfort = {
    sweatWeight: 0.8, coldStart: 17, coldSpan: 9, coldWeight: 0.9,
    airflowRelief: 0.9, dropPenalty: 0.35, wakeGain: 1.6,
  };
  const onsetDrop = 0.55;
  const nightGoal = 1;
  const idealRoom = 18.3;

  const defaults = {
    season: "spring", roomStart: 22, cooling: "none", acSet: 24,
    outfit: "light", bedding: "summer", shower: "none", showerBefore: 60, handsOut: true,
  };
  // 회색 비교선: 책의 침실 온도(18.3도)에 한 시간 전 목욕을 더한 밤. 슬라이더로는 18.3을 만들 수 없어 따로 둔다
  const idealSettings = {
    season: "spring", roomStart: idealRoom, cooling: "none", acSet: 24,
    outfit: "light", bedding: "summer", shower: "bath", showerBefore: 60, handsOut: true,
  };

  /* ── 튜닝 상수: 해보기 ─────────────────────────────────────────────
     상태 '전체'를 건다. 설명 문장에 적힌 숫자(44분 · 99분 · 113분 · 54분 · 17분 · 30분 · 89분)는 이 상태들의 결과다.
     에어컨 장면은 방이 설정보다 더운 조건(한여름 28도, 24도 설정)에서만 쓴다 — 설정이 방보다 높으면 모델은 방을 데운다. */
  const summerNight = Object.assign({}, defaults, { season: "summer", roomStart: 28 });
  const winterNight = Object.assign({}, defaults, { season: "winter", roomStart: 12 });
  const presets = {
    base: defaults,
    tuck: Object.assign({}, defaults, { handsOut: false }),
    summer: summerNight,
    fan: Object.assign({}, summerNight, { cooling: "fan" }),
    ac: Object.assign({}, summerNight, { cooling: "ac", acSet: 24 }),
    bathEarly: Object.assign({}, defaults, { shower: "bath", showerBefore: 60 }),
    bathLate: Object.assign({}, defaults, { shower: "bath", showerBefore: 0 }),
    winter: winterNight,
    winterTuck: Object.assign({}, winterNight, { handsOut: false }),
  };

  /* ── 튜닝 상수: 화면 ─────────────────────────────────────────────── */
  const nightSeconds = 18;           // 1배속으로 한 밤(22시~새벽 4시)이 지나가는 시간
  const ghostHoldMs = 6000;          // 바꾸기 직전의 밤을 붙들어 두는 시간
  const scrubBigStep = 0.5;          // Shift + 방향키 한 칸(시간)
  const wakeEyesHours = 8 / 60;      // 밤중에 깬 뒤 눈을 뜨고 있는 시간(그림용)
  const tryShowHour = 24;            // 해보기를 취침 전 시각에 누르면 자정으로 옮겨 이불을 덮은 모습을 보인다
  // 아지랑이는 손발 경로의 몫(내보내야 하는 열 대비)만 따른다. from 아래는 안 보이고 from + span 에서 가장 진하다
  const plume = { from: 0.3, span: 1.4, noteFrom: 0.5 };
  const pathsMax = 4.4;              // 몫 막대의 오른쪽 끝: 내보내야 하는 열의 440%. 조절의 모든 조합(39,600가지)에서 가장 큰 값이 425%다
  const marks = { steamFull: 0.12, sweatFull: 0.4, chillFull: 0.4 };
  // 이불(장면 좌표). footOut 은 정강이, footIn 은 발끝 너머다. 누운 몸의 윗선(lieTop)을 따라 덮인다
  const duvet = {
    headX: 374, footOut: 724, footIn: 826, bedTop: 300, slideMs: 380, flatLift: 1.3, cuffLean: 14, cuffWidth: 15, corner: 13,
    loft: { sheet: 3, summer: 8, winter: 15 },
    hem: { sheet: 352, summer: 358, winter: 364 },
    puff: { sheet: [0, 60], summer: [1.6, 86], winter: [3.6, 54] },   // [봉긋한 높이, 누빔 간격]
  };
  const lieTop = [[372, 243], [386, 230], [406, 219], [428, 216], [460, 220], [494, 228], [556, 236], [634, 245], [666, 249],
    [706, 259], [746, 267], [760, 250], [772, 234], [786, 222], [800, 219], [810, 226], [812, 256], [816, 286], [824, 300]];
  const armTop = [[378, 244], [408, 237], [440, 252], [472, 266], [502, 250], [532, 233], [572, 221], [590, 228], [594, 242]];
  // 옷: 덮는 범위(장면 좌표. 누운 그림이라 가로 x로 잰다)와 누르는 진하기
  const wearMap = {
    bare: { top: false, tint: 0.12, lieSleeve: 0, lieLeg: 50 },
    light: { top: true, tint: 0.14, lieSleeve: 54, lieLeg: 100 },
    pajama: { top: true, tint: 0.2, lieSleeve: 156, lieLeg: 224 },
    fleece: { top: true, tint: 0.32, lieSleeve: 156, lieLeg: 224 },
  };
  const views = { full: { x: 0, y: 0, width: 1000, height: 440 }, narrow: { x: 226, y: 20, width: 740, height: 420 } };
  const pinsAt = {
    full: { duvet: { x: 640, y: 420, align: "start" }, window: { x: 300, y: 26, align: "start" }, ac: { x: 954, y: 26, align: "end" }, fan: { x: 950, y: 176, align: "end" } },
    narrow: { duvet: { x: 648, y: 424, align: "start" }, window: { x: 375, y: 108 }, ac: { x: 879, y: 65 }, fan: { x: 908, y: 300 } },
  };
  const pinDotBelowScale = 0.6;      // 전체 그림이 이보다 작게 그려지면 에어컨 · 선풍기 이름표를 점으로 바꾼다
  const thermoAt = { x: 127, y: 299 };
  const thermoMinScale = 0.66;       // 그림이 이보다 작게 그려지면 온도계를 협탁에서 왼쪽 아래 모서리로 옮긴다
  // 주석 "손발은 방열판이다": 넉넉하면 두 아지랑이 사이에서 발 쪽을 가리키고(side), 좁으면 두 아지랑이 위에 얹는다(over)
  const noteAt = { side: { x: 772, y: 186 }, over: { x: 680, y: 124 }, sideFromScale: 0.84, hideBelowScale: 0.6 };
  // 세로 범위는 조절의 모든 조합에서 나온 값(심부 35.82~37.26도, 방 10.6~32.0도)을 담는다
  // fillMax: 쪽 넘김 화면에서 그림이 한 쪽을 채울 때의 높이 한도
  const chartSize = { height: 348, fillMax: 520, narrowHeight: 318, narrowBelow: 560, roomBand: 52, roomGap: 30, coreMin: 35.7, coreMax: 37.4, roomMin: 8, roomMax: 34 };
  const tryAgainst = { fan: "summer", ac: "summer", bathLate: "bathEarly", winterTuck: "winter" };
  const roomValueInset = 44;         // 방 온도 선 양 끝의 값 글자("22.0°")가 차지하는 폭
  const offReason = { ac: "에어컨일 때만 쓰임", before: "씻을 때만 쓰임" };

  /* ── 모델 ───────────────────────────────────────────────────────── */
  function circadianTarget(hour) {
    const span = circadian.peak - circadian.floor;
    return circadian.floor + span / (1 + Math.exp((hour - circadian.mid) / circadian.width));
  }
  function vasoBase(hour) {
    return vaso.base + vaso.gain / (1 + Math.exp(-(hour - vaso.mid) / vaso.width));
  }
  function showerHour(s) { return night.bedtime - s.showerBefore / 60; }
  // 따뜻한 물은 혈관을 먼저 연다(빨리 오르고 천천히 꺼진다)
  function showerBoost(hour, s) {
    const spec = showers[s.shower];
    if (spec.boost === 0) return 0;
    const minutes = (hour - showerHour(s)) * 60;
    if (minutes < 0) return 0;
    const shape = (1 - Math.exp(-minutes / showerCurve.rise)) * Math.exp(-minutes / showerCurve.fall);
    return (spec.boost * shape) / showerCurve.peak;
  }
  // 씻은 직후에는 몸에 들어온 열이 남는다. 그래서 눕기 직전보다 한 시간 전이 낫다
  function showerHeat(hour, s) {
    const spec = showers[s.shower];
    if (spec.heat === 0) return 0;
    const minutes = (hour - showerHour(s)) * 60;
    if (minutes < 0) return 0;
    return spec.heat * Math.exp(-minutes / showerCurve.heatFall);
  }
  function gradient(delta) { return clamp(delta / heatPaths.refGap, 0, 1.6); }
  // 에어컨만 방을 설정 온도로 끌고 간다. 그 밖에는 바깥 기온 쪽으로 조금 끌려갈 뿐이다
  function roomTargetOf(s) {
    const season = seasons[s.season];
    if (s.cooling === "ac") return s.acSet;
    return s.roomStart + (season.outdoor - s.roomStart) * season.pull;
  }

  function simulate(settings) {
    const cool = cooling[settings.cooling];
    const wear = outfits[settings.outfit].insul;
    const covered = clamp(wear + beddings[settings.bedding].insul, 0, maxInsul);
    const roomTarget = roomTargetOf(settings);

    let room = settings.roomStart;
    let coreBase = startCore;
    let arousalDebt = 0;
    const samples = [];
    const wakeHours = [];
    let onsetHour = null;

    // 시각은 반드시 누적 덧셈으로 센다(22 + i/60 이 아니다). 옛 화면의 부동소수 오차까지 같아야
    // "눕는 분(표본 60)"과 잠든 분이 같은 표본에 떨어진다. 표본은 361개다.
    for (let hour = night.start; hour <= night.end + 1e-9; hour += stepHours) {
      const inBed = hour >= night.bedtime - 1e-9;
      const insul = inBed ? covered : wear;
      const handsOut = inBed ? settings.handsOut : true;

      const core = coreBase + showerHeat(hour, settings);
      const ambCovered = room + insul * (skinMix.neutral - room);
      const ambDistal = handsOut ? room : ambCovered;

      // 손발 혈관: 추우면 닫히고(cold), 이불 속이 더우면 조금 더 열린다(warm)
      const cold = clamp((ambDistal - gate.coldFloor) / (gate.coldFull - gate.coldFloor), gate.min, 1);
      const warm = clamp((ambCovered - gate.warmStart) / gate.warmSpan, 0, gate.warmMax);
      const perfusion = clamp(vasoBase(hour) * cold + showerBoost(hour, settings) + warm, 0, 1);

      const distal = ambDistal + (core - ambDistal) * (skinMix.distalBase + skinMix.distalGain * perfusion);
      const prox = ambCovered + (core - ambCovered) * (skinMix.proxBase + skinMix.proxGain * perfusion);

      const airflow = 1 + (cool.airflow - 1) * (handsOut ? 1 : heatPaths.coveredAir);
      const distalPath = perfusion * gradient(distal - ambDistal) * airflow * (handsOut ? 1 : heatPaths.coveredHands);
      const trunkPath = heatPaths.trunkBase * gradient(prox - ambCovered) * (1 - insul * 0.5);
      const sweatRaw = clamp((ambCovered - heatPaths.sweatStart) / heatPaths.sweatSpan, 0, 1);
      const dump = heatPaths.distalW * distalPath + heatPaths.trunkW * trunkPath + heatPaths.sweatW * sweatRaw * airflow;

      // 땀은 열은 빼지만 잠은 깨운다. 바람은 그 불쾌감을 덜어 준다
      const coldStress = handsOut ? clamp((comfort.coldStart - ambDistal) / comfort.coldSpan, 0, 1) : 0;
      const relief = clamp(1 - (airflow - 1) * comfort.airflowRelief, 0.3, 1);
      const discomfort = clamp(sweatRaw * comfort.sweatWeight * relief + coldStress * comfort.coldWeight, 0, 1.2);

      const drop = startCore - core;
      if (inBed && onsetHour === null && drop >= onsetDrop + discomfort * comfort.dropPenalty) onsetHour = hour;
      const asleep = onsetHour !== null && hour >= onsetHour;
      if (asleep) {
        arousalDebt += discomfort * comfort.wakeGain * stepHours;
        if (arousalDebt >= 1) { arousalDebt -= 1; wakeHours.push(hour); }
      }

      samples.push({
        hour, core, room, distal, prox, perfusion, dump, discomfort, drop, asleep,
        // 아래는 화면이 읽으려고 덧붙인 것이다. 위의 값을 만드는 데에는 쓰이지 않는다
        inBed,
        handsOut,
        threshold: onsetDrop + discomfort * comfort.dropPenalty,
        byDistal: heatPaths.distalW * distalPath,
        byTrunk: heatPaths.trunkW * trunkPath,
        bySweat: heatPaths.sweatW * sweatRaw * airflow,
        sweatPart: sweatRaw * comfort.sweatWeight * relief,
        coldPart: coldStress * comfort.coldWeight,
        load: needed * (inBed ? 1 : wakeLoad),
      });

      const load = needed * (inBed ? 1 : wakeLoad);
      const reserve = clamp((dump - load) / (load * drift.reserveSpan), 0, 1);
      const deficit = clamp(1 - dump / load, 0, 1);
      const target = circadianTarget(hour);
      const rate = clamp(coolRate * (load - dump), -rateCap.fall, rateCap.rise);
      coreBase = clamp(
        coreBase + rate * stepHours,
        inBed ? target - drift.dip * reserve : startCore - drift.preDip,
        inBed ? target + drift.hot * deficit : startCore
      );
      room += (roomTarget - room) * (stepHours / cool.roomTau);
    }

    const last = samples[samples.length - 1];
    const lowest = samples.reduce((min, s) => Math.min(min, s.core), startCore);
    return {
      samples, wakeHours, onsetHour,
      latency: onsetHour === null ? null : Math.round((onsetHour - night.bedtime) * 60),
      lowest, totalDrop: startCore - lowest, finalRoom: last.room, roomTarget,
    };
  }

  /* ── 읽는 법: 표기와 해설 문장 ────────────────────────────────────── */
  // 표본 번호 = 22시부터 지난 분. 23:00(표본 60)부터 누워 있다 — 판정은 모델의 inBed 한 곳에서만 한다
  function indexAt(hour) { return clamp(Math.round((hour - night.start) / stepHours), 0, 360); }
  function sampleAt(result, hour) { return result.samples[indexAt(hour)]; }

  // 전자시계 표기("00:30", 시도 두 자리)는 공용 formatClock의 { pad: true }가 맡는다.
  // 분으로 반올림해 적으므로 누적 오차가 낀 시각(23.7333…)도 23:44로 적힌다
  function clockLabel(hour) { return WWS.formatClock(hour, { pad: true }); }
  function latencyText(result) {
    if (result.latency === null) return "새벽까지 못 잠";
    if (result.latency <= 0) return "곧바로";
    return result.latency + "분";
  }
  function wakeText(result) { return result.wakeHours.length === 0 ? "없음" : result.wakeHours.length + "번"; }
  function coreText(sample) { return sample.core.toFixed(2) + "°C"; }
  // 반올림한 값이 0.00이면 부호를 붙이지 않는다(옛 화면은 −0.00°C / +0.00°C 라고 적었다)
  function dropText(sample) {
    const shown = Math.abs(sample.drop).toFixed(2);
    if (Number(shown) === 0) return shown + "°C";
    return (sample.drop < 0 ? "+" : "−") + shown + "°C";
  }
  function roomText(celsius) { return celsius.toFixed(1) + "°C"; }
  function percentOfNeed(value) { return Math.round((value / needed) * 100); }
  function showerBeforeText(minutes) { return minutes === 0 ? "취침 직전" : minutes + "분 전"; }

  // 해설 문장. 첫 문장은 작성자의 것 그대로이고, 권유·이유인 둘째 문장은 이 모델에서 참일 때만 붙인다
  function statusFor(settings, result, sample) {
    const latency = latencyText(result);
    if (result.latency === null) {
      const insul = clamp(outfits[settings.outfit].insul + beddings[settings.bedding].insul, 0, maxInsul);
      const bedAmbient = sample.room + insul * (skinMix.neutral - sample.room);
      if (bedAmbient > heatPaths.sweatStart + 2) {
        return { key: "stuck-hot", main: "심부 온도가 문턱까지 안 내려갑니다. 이불 속이 이미 피부 온도라 열이 갈 곳이 없습니다.", hint: "이불이나 옷부터 얇게 해보세요." };
      }
      if (settings.handsOut && sample.room < comfort.coldStart) {
        return { key: "stuck-cold", main: "너무 춥습니다. 손발의 혈관이 닫혀서, 방이 찬데도 오히려 열을 못 내보냅니다.", hint: "" };
      }
      return { key: "stuck", main: "새벽 4시까지 심부 온도가 잠드는 문턱까지 내려가지 않았습니다.", hint: "" };
    }
    if (!settings.handsOut) {
      // 추운 방에서는 손발을 내놓으면 오히려 못 잔다. 실제로 줄어드는 밤에만 권한다
      const out = simulate(Object.assign({}, settings, { handsOut: true }));
      const helps = out.latency !== null && out.latency < result.latency;
      return {
        key: "tucked",
        main: "손발을 이불 속에 넣으면 열을 내보낼 창구가 막힙니다.",
        hint: helps ? "내놓기만 해도 " + WWS.josa(latency, "이/가") + " 크게 줄어듭니다." : "",
      };
    }
    if (result.wakeHours.length >= 2) {
      // 시려서 깬 밤에 "방은 계속 더워서"라고 말하지 않는다: 잠든 동안의 불쾌감을 땀 몫과 시린 몫으로 나눠 본다
      let sweat = 0;
      let chill = 0;
      result.samples.forEach((s) => { if (s.asleep) { sweat += s.sweatPart; chill += s.coldPart; } });
      return {
        key: "waking",
        main: "잠들기는 했지만 밤새 " + result.wakeHours.length + "번 깹니다.",
        hint: chill > sweat ? "" : "잠든 뒤에도 방은 계속 더워서, 열을 못 버린 채로 자는 밤입니다.",
      };
    }
    if (settings.shower === "none" && result.latency > 30) {
      return { key: "slow", main: "잘 내려가고는 있습니다.", hint: "자기 전 따뜻한 물로 씻으면 피가 표면으로 올라와 훨씬 빨리 떨어집니다." };
    }
    if (result.latency <= 20) {
      return { key: "good", main: "좋습니다. 손발이 붉어지면서 심부의 열이 그쪽으로 빠져나가고 있습니다.", hint: "" };
    }
    // 18.3도는 책의 기준점이지 이 모델의 최적점이 아니다. 옮겨서 실제로 빨라지는 밤에만 권한다
    let faster = false;
    if (settings.roomStart > idealRoom) {
      const moved = Object.assign({}, settings, { roomStart: idealRoom });
      if (settings.cooling === "ac") moved.acSet = Math.min(settings.acSet, idealRoom);
      const cooler = simulate(moved);
      faster = cooler.latency !== null && cooler.latency < result.latency;
    }
    return {
      key: "fine",
      main: latency + " 만에 잠듭니다.",
      hint: faster ? "방 온도를 18.3도 쪽으로 내려보면 더 빨라집니다." : "",
    };
  }

  /* ── 열화상 색 ────────────────────────────────────────────────────
     정거장의 온도는 여기, 색은 CSS의 --tp-thermal-0…6 한 곳에 있다. 몸의 색과 눈금 막대가 같은 정의에서 나온다. */
  const thermalStops = [22, 26, 29.5, 32, 34, 35.8, 37.4];
  const thermalScaleTicks = [22, 26, 30, 34, 37];
  let thermalRgb = null;
  function readThermal() {
    thermalRgb = thermalStops.map((_, at) => {
      const hex = WWS.token("--tp-thermal-" + at).replace("#", "");
      return [0, 2, 4].map((from) => parseInt(hex.slice(from, from + 2), 16));
    });
  }
  function toHex(channels) { return "#" + channels.map((c) => c.toString(16).padStart(2, "0")).join(""); }
  function thermalChannels(celsius) {
    if (!thermalRgb) readThermal();
    const lastAt = thermalStops.length - 1;
    if (celsius <= thermalStops[0]) return thermalRgb[0];
    if (celsius >= thermalStops[lastAt]) return thermalRgb[lastAt];
    for (let i = 1; i <= lastAt; i += 1) {
      if (celsius > thermalStops[i]) continue;
      const t = (celsius - thermalStops[i - 1]) / (thermalStops[i] - thermalStops[i - 1]);
      return thermalRgb[i - 1].map((c, k) => Math.round(c + (thermalRgb[i][k] - c) * t));
    }
    return thermalRgb[lastAt];
  }
  function thermalColor(celsius) { return toHex(thermalChannels(celsius)); }

  // 부위별 온도: 심부에서 멀수록, 혈관이 닫혀 있을수록 식는다. 손과 발은 말단 피부 온도 그대로다
  const bodyParts = {
    core: ["core", 0], head: ["trunk", 0.9], neck: ["trunk", 0.4], torso: ["trunk", 0], hip: ["trunk", -0.3],
    thigh: ["limb", 0], shin: ["limb", -0.8], arm: ["limb", -0.2], forearm: ["limb", -0.6],
    hand: ["distal", 0], foot: ["distal", 0],
  };
  function partTemperature(sample, part) {
    const kind = bodyParts[part][0];
    const offset = bodyParts[part][1];
    if (kind === "core") return sample.core + offset;
    if (kind === "trunk") return sample.prox + offset;
    if (kind === "limb") return (sample.prox + sample.distal) / 2 + offset;
    return sample.distal + offset;
  }

  window.WWS_TEMPERATURE = {
    simulate, evaluate: simulate, defaults, idealSettings, presets, statusFor,
    sampleAt, indexAt, clockLabel, latencyText, wakeText, coreText, dropText, roomText, percentOfNeed, showerBeforeText,
    thermalColor, thermalStops, thermalScaleTicks, partTemperature, bodyParts,
    constants: {
      night, stepHours, circadian, startCore, drift, coolRate, rateCap, needed, wakeLoad, seasons, cooling, outfits, beddings,
      maxInsul, showers, showerCurve, vaso, gate, skinMix, heatPaths, comfort, onsetDrop, nightGoal, idealRoom,
    },
  };

  /* ── 화면 ───────────────────────────────────────────────────────── */
  const root = document.getElementById("tp-root");
  if (!root) return;
  const $ = (id) => document.getElementById(id);
  const chart = WWS.chart;
  const svg = $("tp-svg");
  const frameEl = svg.closest(".scene__frame");
  const over = WWS.overlay(svg);
  const narrowQuery = window.matchMedia("(max-width: 719px)");
  const reduced = () => WWS.prefersReducedMotion();

  const state = Object.assign({}, defaults);
  let result = simulate(state);
  const idealResult = simulate(idealSettings);
  const ghost = WWS.ghost(ghostHoldMs, () => { renderNight(); drawChart(); });

  // 같은 값이 여러 곳(계기반 · 결과 줄 · 온도계)에 적힌다. 이름으로 한꺼번에 쓴다
  const outs = {};
  root.querySelectorAll("[data-out]").forEach((node) => { (outs[node.dataset.out] = outs[node.dataset.out] || []).push(node); });
  function setOut(name, text) { (outs[name] || []).forEach((node) => { if (node.textContent !== text) node.textContent = text; }); }
  function setData(node, name, value) { if (node.dataset[name] !== value) node.dataset[name] = value; }

  /* ── 장면 ── */
  const partNodes = {};
  svg.querySelectorAll("[data-part]").forEach((node) => { (partNodes[node.dataset.part] = partNodes[node.dataset.part] || []).push(node); });
  const partColor = {};
  function paintBody(sample) {
    Object.keys(partNodes).forEach((part) => {
      const color = thermalColor(partTemperature(sample, part));
      if (partColor[part] === color) return;
      partColor[part] = color;
      partNodes[part].forEach((node) => { node.style.fill = color; });
    });
  }

  function interp(table, x) {
    if (x <= table[0][0]) return table[0][1];
    for (let i = 1; i < table.length; i += 1) {
      if (x > table[i][0]) continue;
      const a = table[i - 1];
      const b = table[i];
      return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    }
    return table[table.length - 1][1];
  }
  // 이불의 윗선: 몸의 윗선을 조금 뭉개고(천은 모서리를 따라가지 않는다) 솜 두께만큼 띄운다
  function duvetTop(x, lying, armUnder, bedding) {
    const bodyAt = (at) => {
      if (!lying) return duvet.bedTop - 2;
      const body = interp(lieTop, at);
      const inArm = armUnder && at >= armTop[0][0] && at <= armTop[armTop.length - 1][0];
      return inArm ? Math.min(body, interp(armTop, at)) : body;
    };
    const body = Math.min((bodyAt(x - 16) + bodyAt(x - 8) + 2 * bodyAt(x) + bodyAt(x + 8) + bodyAt(x + 16)) / 6, bodyAt(x) + 1);
    const puff = duvet.puff[bedding];
    return body - duvet.loft[bedding] * (lying ? 1 : duvet.flatLift) - puff[0] * Math.abs(Math.sin((Math.PI * (x - duvet.headX)) / puff[1]));
  }
  const duvetEls = { group: $("tp-duvet"), body: $("tp-duvet-body"), cuff: $("tp-duvet-cuff"), stitch: $("tp-duvet-stitch"), edge: $("tp-duvet-edge") };
  // 취침 전에는 편 이불 위에 누워 있고(이불이 몸 뒤), 취침 뒤에는 이불이 몸을 덮는다(몸 → 이불 속 팔 → 이불 → 이불 위 팔).
  // SVG는 문서에 놓인 순서가 곧 앞뒤라, 이불 묶음을 옮겨 심어 앞뒤를 바꾼다.
  const bodyEl = $("tp-lie");
  const armOverEl = $("tp-arm-over");
  function layDuvet(covering) {
    const next = covering ? armOverEl : bodyEl;
    if (duvetEls.group.nextElementSibling !== next) next.parentNode.insertBefore(duvetEls.group, next);
  }
  const duvetNow = { extent: duvet.footOut, target: duvet.footOut, from: duvet.footOut, started: 0, key: "" };
  function drawDuvet(lying) {
    const bedding = state.bedding;
    const end = duvetNow.extent;
    const key = [lying, bedding, state.handsOut, end.toFixed(1)].join("|");
    if (key === duvetNow.key) return;
    duvetNow.key = key;
    const f = (value) => value.toFixed(1);
    const top = (x) => duvetTop(x, lying, !state.handsOut, bedding);
    const hem = duvet.hem[bedding];
    const bedTop = duvet.bedTop;
    const head = duvet.headX;
    const lean = duvet.cuffLean;       // 깃은 가슴 쪽으로 비스듬히 접힌다
    const round = duvet.corner;
    // 윗선: 깃의 위쪽 끝에서 발치까지
    let contour = "M" + f(head + lean) + " " + f(top(head + lean));
    for (let x = head + lean + 5; x < end; x += 5) contour += "L" + f(x) + " " + f(top(x));
    contour += "L" + f(end) + " " + f(top(end));
    // 발치: 끝이 둥글게 말려 내려와 침대 옆으로 늘어진다
    const endTop = top(end);
    let d = contour;
    d += "C" + f(end + 9) + " " + f(endTop + 2) + " " + f(end + 11) + " " + f(Math.max(endTop + 6, bedTop - 10)) + " " + f(end + 8) + " " + f(bedTop + 2);
    d += "C" + f(end + 9) + " " + f(bedTop + 16) + " " + f(end + 6) + " " + f(hem - round - 6) + " " + f(end + 4) + " " + f(hem - round);
    d += "Q" + f(end + 3) + " " + f(hem) + " " + f(end - round + 2) + " " + f(hem);
    // 밑단: 왼쪽으로 가며 얕은 물결
    let wave = 0;
    const left = head - 6 + round;
    for (let x = end - round + 2; x > left; x -= 52) {
      const next = Math.max(x - 52, left);
      d += "Q" + f((x + next) / 2) + " " + f(hem + (wave % 2 ? -2.5 : 3)) + " " + f(next) + " " + f(hem);
      wave += 1;
    }
    d += "Q" + f(head - 7) + " " + f(hem) + " " + f(head - 7) + " " + f(hem - round);
    d += "C" + f(head - 8) + " " + f(hem - 24) + " " + f(head - 6) + " " + f(bedTop + 12) + " " + f(head - 2) + " " + f(bedTop);
    d += "L" + f(head + lean) + " " + f(top(head + lean)) + "Z";
    duvetEls.body.setAttribute("d", d);
    duvetEls.edge.setAttribute("d", contour);
    // 깃: 접어 넘긴 윗단. 가장자리를 따라 같은 폭으로 내려간다
    const band = duvet.cuffWidth;
    duvetEls.cuff.setAttribute("d", "M" + f(head + lean) + " " + f(top(head + lean)) + "L" + f(head + lean + band) + " " + f(top(head + lean + band))
      + "L" + f(head - 2 + band) + " " + f(bedTop) + "C" + f(head - 6 + band) + " " + f(bedTop + 12) + " " + f(head - 8 + band) + " " + f(hem - 24) + " " + f(head - 7 + band) + " " + f(hem - 1)
      + "L" + f(head - 7 + round) + " " + f(hem) + "Q" + f(head - 7) + " " + f(hem) + " " + f(head - 7) + " " + f(hem - round)
      + "C" + f(head - 8) + " " + f(hem - 24) + " " + f(head - 6) + " " + f(bedTop + 12) + " " + f(head - 2) + " " + f(bedTop) + "Z");
    // 누빔선은 몸의 굴곡을 넘어 침대 모서리에서 한 번 꺾인다. 홑이불에는 누빔이 없고 주름 두 줄만 있다
    let stitch = "M" + f(head + band + 4) + " " + f(bedTop + 3) + "L" + f(end + 6) + " " + f(bedTop + 3);
    const period = duvet.puff[bedding][1];
    if (duvet.puff[bedding][0] > 0) {
      for (let x = head + lean + period; x < end - 16; x += period) {
        stitch += "M" + f(x) + " " + f(top(x) + 2) + "C" + f(x - 4) + " " + f(top(x) + 18) + " " + f(x + 3) + " " + f(bedTop - 6) + " " + f(x) + " " + f(bedTop + 3)
          + "C" + f(x - 3) + " " + f(bedTop + 18) + " " + f(x + 2) + " " + f(hem - 16) + " " + f(x - 2) + " " + f(hem - 3);
      }
    } else {
      stitch += "M" + f(head + 96) + " " + f(bedTop + 8) + "C" + f(head + 110) + " " + f(bedTop + 24) + " " + f(head + 100) + " " + f(hem - 18) + " " + f(head + 108) + " " + f(hem - 4)
        + "M" + f(end - 70) + " " + f(bedTop + 8) + "C" + f(end - 84) + " " + f(bedTop + 26) + " " + f(end - 72) + " " + f(hem - 18) + " " + f(end - 80) + " " + f(hem - 4);
    }
    duvetEls.stitch.setAttribute("d", stitch);
  }
  // 손발을 넣고 빼면 이불 끝이 미끄러지듯 움직인다(움직임 줄이기에서는 곧바로)
  const duvetSlide = WWS.loop((dt, now) => {
    const t = clamp((now - duvetNow.started) / duvet.slideMs, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    duvetNow.extent = duvetNow.from + (duvetNow.target - duvetNow.from) * eased;
    drawDuvet(svg.dataset.stage === "bed");
    if (t >= 1) duvetSlide.stop();
  });
  function aimDuvet(instant) {
    const target = state.handsOut ? duvet.footOut : duvet.footIn;
    if (target === duvetNow.target && !instant) return;
    duvetNow.target = target;
    if (instant || reduced()) { duvetSlide.stop(); duvetNow.extent = target; return; }
    duvetNow.from = duvetNow.extent;
    duvetNow.started = performance.now();
    duvetSlide.start();
  }

  const clothEls = {};
  svg.querySelectorAll("[data-cloth]").forEach((node) => { clothEls[node.dataset.cloth] = node; });
  function dressUp() {
    const wear = wearMap[state.outfit];
    setData(svg, "outfit", state.outfit);
    svg.style.setProperty("--tp-cloth", String(wear.tint));
    clothEls["lie-top"].toggleAttribute("hidden", !wear.top);
    clothEls["lie-sleeve"].toggleAttribute("hidden", !wear.top);
    clothEls["lie-sleeve"].setAttribute("width", String(wear.lieSleeve));
    clothEls["lie-bottom"].setAttribute("width", String(wear.lieLeg));
  }

  const noteFeet = $("tp-note-feet");
  function renderScene(sample, hour) {
    const lying = sample.inBed;
    setData(svg, "stage", lying ? "bed" : "before");
    setData(svg, "hands", state.handsOut ? "out" : "in");
    // 모델의 규칙: 취침 전에는 이불을 덮지 않아 손발이 늘 나와 있다. exposed 는 '지금 그림에서' 손발이 밖에 있는가다
    setData(svg, "exposed", sample.handsOut ? "on" : "off");
    setData(svg, "season", state.season);
    setData(svg, "cooling", state.cooling);
    setData(svg, "bedding", state.bedding);
    const justWoke = result.wakeHours.some((woke) => hour >= woke - 1e-9 && hour < woke + wakeEyesHours);
    setData(svg, "asleep", sample.asleep ? "on" : "off");
    setData(svg, "eyes", lying && sample.asleep && !justWoke ? "closed" : "open");
    paintBody(sample);

    const share = sample.byDistal / needed;
    const plumeNow = sample.handsOut ? clamp((share - plume.from) / plume.span, 0, 1) : 0;
    svg.style.setProperty("--plume", plumeNow.toFixed(2));
    svg.style.setProperty("--steam", clamp(showerHeat(hour, state) / marks.steamFull, 0, 1).toFixed(2));
    svg.style.setProperty("--sweat", clamp(sample.sweatPart / marks.sweatFull, 0, 1).toFixed(2));
    svg.style.setProperty("--chill", clamp(sample.coldPart / marks.chillFull, 0, 1).toFixed(2));
    setData(noteFeet, "shown", String(lying && state.handsOut && plumeNow >= plume.noteFrom));
    layDuvet(lying);
    drawDuvet(lying);
    renderPins(lying);
  }

  /* ── 이름표: 장면 속 물건의 단추 ── */
  const pins = {};
  root.querySelectorAll("[data-pin]").forEach((button) => { pins[button.dataset.pin] = button; });
  const leads = svg.querySelectorAll('[data-lead="duvet"]');
  const seasonOrder = ["spring", "summer", "winter"];
  function describePin(button, now, next, pressed) {
    const stateEl = button.querySelector("[data-pin-state]");
    if (stateEl.textContent !== now) stateEl.textContent = now;
    const name = button.querySelector(".pin__name").textContent;
    button.setAttribute("aria-label", name + ", " + now + ". 누르면 " + WWS.josa(next, "으로/로") + " 바뀝니다.");
    if (pressed === null) button.removeAttribute("aria-pressed"); else button.setAttribute("aria-pressed", String(pressed));
    button.classList.toggle("is-on", Boolean(pressed));
  }
  let pinKey = "";
  function renderPins(lying) {
    const key = [lying, state.handsOut, state.season, state.cooling, state.acSet].join("|");
    if (key === pinKey) return;
    pinKey = key;
    // 취침 전에는 '오늘 밤 어떻게 잘지'를, 이불을 덮은 뒤에는 지금의 모습을 적는다. 점과 글자는 같은 값(손발 설정)을 따른다
    const handsWord = (out) => (lying ? (out ? "손발 내놓음" : "손발 넣음") : (out ? "손발 내놓고 잠" : "손발 넣고 잠"));
    describePin(pins.duvet, handsWord(state.handsOut), handsWord(!state.handsOut), state.handsOut);
    const nextSeason = seasonOrder[(seasonOrder.indexOf(state.season) + 1) % seasonOrder.length];
    describePin(pins.window, seasons[state.season].label, seasons[nextSeason].label, null);
    describePin(pins.ac, state.cooling === "ac" ? roomText(state.acSet) : "꺼짐", state.cooling === "ac" ? "꺼짐" : roomText(state.acSet), state.cooling === "ac");
    describePin(pins.fan, state.cooling === "fan" ? "켜짐" : "꺼짐", state.cooling === "fan" ? "꺼짐" : "켜짐", state.cooling === "fan");
  }
  const sceneActions = {
    duvet: () => commit({ handsOut: !state.handsOut }),
    window: () => { const next = seasonOrder[(seasonOrder.indexOf(state.season) + 1) % seasonOrder.length]; commit({ season: next, roomStart: seasons[next].defaultRoom }); },
    ac: () => commit({ cooling: state.cooling === "ac" ? "none" : "ac" }),
    fan: () => commit({ cooling: state.cooling === "fan" ? "none" : "fan" }),
  };
  function act(name) {
    if (name === "duvet") pins.duvet.classList.remove("tp-pin--invite");
    sceneActions[name]();
  }
  Object.keys(pins).forEach((name) => pins[name].addEventListener("click", () => act(name)));
  svg.querySelectorAll("[data-hit]").forEach((hit) => {
    hit.addEventListener("click", () => act(hit.dataset.hit));
    // 그림을 가리키면 그 이름표가 밝아진다: 그림과 단추가 같은 것임을 보인다
    hit.addEventListener("pointerenter", () => pins[hit.dataset.hit].classList.add("is-hot"));
    hit.addEventListener("pointerleave", () => { if (hit.dataset.hit !== "duvet") pins[hit.dataset.hit].classList.remove("is-hot"); });
  });
  pins.duvet.classList.add("tp-pin--invite");

  const thermo = $("tp-thermo");
  function placeScene() {
    const narrow = narrowQuery.matches;
    const view = narrow ? views.narrow : views.full;
    over.setView(view);
    const scale = frameEl.clientWidth / view.width;
    const at = narrow ? pinsAt.narrow : pinsAt.full;
    Object.keys(pins).forEach((name) => {
      const pin = pins[name];
      // 그림이 작으면 글자 이름표끼리 부딪친다. 주 조작(이불)만 글자를 남기고, 잘린 그림에서는 나머지를,
      // 작은 전체 그림에서는 오른쪽에 몰린 에어컨 · 선풍기를 물건 위의 점으로 바꾼다. 이름은 보조기기에 그대로 남는다
      const dot = name !== "duvet" && (narrow || (scale < pinDotBelowScale && name !== "window"));
      const spot = dot ? pinsAt.narrow[name] : at[name];
      over.place(pin, spot);
      pin.classList.toggle("pin--dot", dot);
      if (spot.align) pin.dataset.align = spot.align; else pin.removeAttribute("data-align");
    });
    leads.forEach((lead) => {
      if (lead.tagName === "path") lead.setAttribute("d", "M" + at.duvet.x + " " + (at.duvet.y - 8) + "V362");
      else lead.setAttribute("cx", String(at.duvet.x));
    });
    over.place(thermo, thermoAt);
    const side = scale >= noteAt.sideFromScale;
    noteFeet.classList.toggle("tp-note--over", !side);
    over.place(noteFeet, side ? noteAt.side : noteAt.over, { fit: "hide" });
    // 그림이 작으면 온도계가 협탁보다 커진다. 그때는 왼쪽 아래 모서리에 한 줄로 줄여 앉힌다(값은 같다)
    thermo.dataset.mode = narrow || scale < thermoMinScale ? "corner" : "stand";
    noteFeet.hidden = scale < noteAt.hideBelowScale;
  }

  /* ── 조절 ── */
  const controls = {
    season: WWS.bindSegmented($("tp-seg-season"), (value) => {
      // 계절을 바꾸면 방 온도가 그 계절의 흔한 값으로 따라간다
      if (value !== state.season) commit({ season: value, roomStart: seasons[value].defaultRoom });
    }),
    room: WWS.bindSlider($("tp-room"), { format: roomText, onInput: (value) => commit({ roomStart: value }, { continuous: true }), onChange: () => ghost.settle() }),
    cooling: WWS.bindSegmented($("tp-seg-cooling"), (value) => commit({ cooling: value })),
    ac: WWS.bindSlider($("tp-ac-set"), { format: roomText, widest: offReason.ac, onInput: (value) => commit({ acSet: value }, { continuous: true }), onChange: () => ghost.settle() }),
    outfit: WWS.bindSegmented($("tp-seg-outfit"), (value) => commit({ outfit: value })),
    bedding: WWS.bindSegmented($("tp-seg-bedding"), (value) => commit({ bedding: value })),
    hands: WWS.bindSwitch($("tp-hands"), { words: ["이불 속", "내놓음"], onChange: (on) => { pins.duvet.classList.remove("tp-pin--invite"); commit({ handsOut: on }); } }),
    shower: WWS.bindSegmented($("tp-seg-shower"), (value) => commit({ shower: value })),
    before: WWS.bindSlider($("tp-before"), { format: showerBeforeText, widest: offReason.before, onInput: (value) => commit({ showerBefore: value }, { continuous: true }), onChange: () => ghost.settle() }),
  };
  function renderControls() {
    controls.season.set(state.season);
    controls.room.set(state.roomStart);
    controls.cooling.set(state.cooling);
    controls.ac.set(state.acSet);
    controls.outfit.set(state.outfit);
    controls.bedding.set(state.bedding);
    controls.hands.set(state.handsOut);
    controls.shower.set(state.shower);
    controls.before.set(state.showerBefore);
    // 효과 없는 조절은 숨기지 않는다. 꺼 두고 값 자리에 이유를 적는다. 맞춰 둔 값은 버리지 않는다
    if (state.cooling === "ac") controls.ac.enable(); else controls.ac.disable(offReason.ac);
    if (state.shower !== "none") controls.before.enable(); else controls.before.disable(offReason.before);
  }

  /* ── 상태를 바꾸는 한 곳 ── */
  function commit(patch, options) {
    const o = options || {};
    const next = Object.assign({}, state, patch);
    if (WWS.sameState(state, next)) { renderControls(); return; }
    ghost.keep({ result, cooling: state.cooling, latency: latencyText(result), wake: wakeText(result) }, Boolean(o.continuous));
    Object.assign(state, next);
    result = simulate(state);
    render();
  }

  const statusEl = $("tp-status");
  const statusMain = statusEl.querySelector('[data-status="main"]');
  const statusHint = statusEl.querySelector('[data-status="hint"]');
  const chips = Array.from(root.querySelectorAll(".chip[data-preset]")).filter((chip) => chip.dataset.preset !== "reset");
  const tryButtons = Array.from(root.querySelectorAll("[data-try]"));
  const legendGhost = $("tp-legend-ghost");
  const valueEls = { latency: $("tp-read-latency").querySelector(".readout__value"), wake: $("tp-read-wake").querySelector(".readout__value") };

  // 하룻밤 전체의 결과: 재생 위치와 무관하다. 설정을 바꾸면 재생 없이 곧바로 바뀐다
  function renderNight() {
    const asleep = result.latency !== null && result.latency > 0;
    setOut("latency", asleep ? String(result.latency) : latencyText(result));
    setOut("latency-unit", asleep ? "분" : "");
    valueEls.latency.dataset.size = asleep ? "figure" : "words";
    const wakes = result.wakeHours.length;
    setOut("wake", wakes ? String(wakes) : "없음");
    setOut("wake-unit", wakes ? "번" : "");
    valueEls.wake.dataset.size = wakes ? "figure" : "word";
    setOut("latency-note", result.onsetHour === null ? "새벽 4시까지 문턱을 넘지 못합니다" : clockLabel(result.onsetHour) + "에 잠듭니다");
    setOut("wake-note", wakes ? result.wakeHours.map(clockLabel).join(" · ") + "에 깹니다" : result.onsetHour === null ? "잠들지 못한 밤" : "새벽 4시까지");

    const before = ghost.previous;
    WWS.showDelta(root.querySelectorAll('[data-delta="latency"]'), before ? {
      from: before.result.latency, to: result.latency, unit: "분", fromText: before.latency, toText: latencyText(result),
    } : null);
    WWS.showDelta(root.querySelectorAll('[data-delta="wake"]'), before ? {
      from: before.result.wakeHours.length, to: wakes, unit: "번", fromText: before.wake, toText: wakeText(result),
    } : null);
    legendGhost.hidden = !before;

    WWS.pressed(chips, (chip) => WWS.sameState(state, presets[chip.dataset.preset]));
    WWS.pressed(tryButtons, (button) => WWS.sameState(state, presets[button.dataset.try]));
  }
  let statusKey = "";
  function renderStatus(sample) {
    const status = statusFor(state, result, sample);
    const key = status.main + "|" + status.hint;
    if (key === statusKey) return;
    statusKey = key;
    statusMain.textContent = status.main;
    statusHint.textContent = status.hint;
    statusHint.hidden = !status.hint;
    WWS.flash(statusEl, "is-fresh");
  }

  /* ── 지금 이 순간: 재생 위치의 표본 하나로 장면 · 온도계 · 몫 막대 · 순간값을 그린다 ── */
  const pathEls = {};
  root.querySelectorAll("[data-path]").forEach((node) => { pathEls[node.dataset.path] = node; });
  const needEl = $("tp-paths-need");
  function renderMoment() {
    const hour = play.time;
    const sample = sampleAt(result, hour);
    const clock = clockLabel(sample.hour);
    setOut("clock", clock);
    setOut("thermo-room", sample.room.toFixed(1));
    setOut("thermo-core", sample.core.toFixed(2) + "°");
    setOut("core", coreText(sample));
    setOut("core-short", sample.core.toFixed(2));
    setOut("drop", dropText(sample));
    setOut("room", roomText(sample.room));
    setOut("distal", roomText(sample.distal));
    setOut("perfusion", Math.round(sample.perfusion * 100) + "%");
    setOut("dump", percentOfNeed(sample.dump) + "%");
    setOut("by-distal", percentOfNeed(sample.byDistal) + "%");
    setOut("by-trunk", percentOfNeed(sample.byTrunk) + "%");
    setOut("by-sweat", percentOfNeed(sample.bySweat) + "%");
    setOut("need-note", sample.inBed ? "" : "아직 깨어 있는 취침 전에는 그 눈금이 190%에 있습니다.");
    [["distal", sample.byDistal], ["trunk", sample.byTrunk], ["sweat", sample.bySweat]].forEach((entry) => {
      const width = clamp(entry[1] / needed / pathsMax, 0, 1) * 100;
      pathEls[entry[0]].style.setProperty("--w", width.toFixed(2) + "%");
      setData(pathEls[entry[0]], "empty", String(width < 0.15));
    });
    needEl.style.setProperty("--at", ((sample.load / needed / pathsMax) * 100).toFixed(2) + "%");
    renderStatus(sample);
    renderScene(sample, hour);
    moveNow(hour, sample);
  }

  /* ── 그래프: 가로축이 곧 시각 옮기기다 ── */
  const chartEl = $("tp-chart");
  let xScale = null;
  let coreScale = null;
  let nowLine = null;
  let nowDot = null;
  function moveNow(hour, sample) {
    if (!nowLine || !xScale) return;
    nowLine.move(xScale(hour));
    nowLine.label(clockLabel(sample.hour));
    nowDot.setAttribute("cy", coreScale(sample.core).toFixed(1));
  }
  function drawChart() {
    const narrow = chartEl.clientWidth < chartSize.narrowBelow;
    const fr = chart.frame(chartEl, { height: narrow ? chartSize.narrowHeight : WWS.pageFill(chartEl, chartSize.height, chartSize.fillMax), margin: { top: 30, right: narrow ? 10 : 18, bottom: 26, left: 40 } });
    const plot = fr.plot;
    const coreBottom = plot.bottom - chartSize.roomBand - chartSize.roomGap;
    const roomTop = plot.bottom - chartSize.roomBand;
    const x = chart.scale(night.start, night.end, plot.left, plot.right);
    const y = chart.scale(chartSize.coreMin, chartSize.coreMax, coreBottom, plot.top);
    const yRoom = chart.scale(chartSize.roomMin, chartSize.roomMax, plot.bottom, roomTop);
    xScale = x;
    coreScale = y;
    const samples = result.samples;
    const pathOf = (list, scale, pick, from, to) => chart.line(list.slice(from, to + 1).map((s) => [x(s.hour), scale(pick(s))]));
    const core = (s) => s.core;
    const room = (s) => s.room;
    const text = (attrs, words) => fr.add("text", attrs, words);

    // 취침 전 한 시간은 조금 어둡게 덮고, 취침 시각에 세로선을 세운다
    fr.add("rect", { class: "tp-c-prebed", x: plot.left, y: plot.top, width: x(night.bedtime) - plot.left, height: plot.bottom - plot.top });
    [36.5, 37].forEach((tick) => fr.add("line", { class: "c-grid", x1: plot.left, x2: plot.right, y1: y(tick), y2: y(tick) }));
    [36, 36.5, 37].forEach((tick) => text({ class: "c-num", x: plot.left - 8, y: y(tick) + 4, "text-anchor": "end" }, tick.toFixed(1)));
    text({ class: "c-quiet", x: plot.left - 8, y: y(37) - 12, "text-anchor": "end" }, "°C");
    fr.add("line", { class: "tp-c-bedline", x1: x(night.bedtime), x2: x(night.bedtime), y1: plot.top, y2: plot.bottom });
    text({ class: "c-quiet c-halo", x: x(night.bedtime) + 6, y: coreBottom - 7 }, "취침 23시");
    text({ class: "c-quiet c-halo", x: x(night.bedtime) - 6, y: coreBottom - 7, "text-anchor": "end" }, narrow ? "" : "취침 전");

    // 밤 전체의 낙폭(부 기준선)
    const goalY = y(startCore - nightGoal);
    fr.add("line", { class: "tp-c-goal", x1: plot.left, x2: plot.right, y1: goalY, y2: goalY });
    // 잠드는 문턱(주 기준선): 누운 뒤에만 뜻이 있다. 불쾌감만큼 내려간다
    const threshold = (s) => startCore - s.threshold;
    fr.add("path", { class: "tp-c-threshold", d: pathOf(samples, y, threshold, 60, 360) });
    const thresholdEnd = y(threshold(samples[360]));
    const goalLabelY = goalY - 6;
    // 문턱의 이름은 곡선이 없는 쪽에: 잠든 밤에는 곡선이 문턱 아래로 내려가 있고, 못 잔 밤에는 문턱 위에 떠 있다
    const thresholdLabelY = y(samples[360].core) > thresholdEnd ? thresholdEnd - 7 : thresholdEnd + 16;
    text({ class: "c-quiet c-halo", x: plot.left + 5, y: goalLabelY }, narrow ? "−1.0도" : "−1.0도 (밤 전체의 낙폭)");
    text({ class: "c-strong c-halo", x: plot.right - 2, y: thresholdLabelY, "text-anchor": "end" }, "잠드는 문턱");

    // 이상적인 조건(회색 점선) · 바꾸기 직전(가는 실선) · 지금의 밤
    fr.add("path", { class: "c-base", d: pathOf(idealResult.samples, y, core, 0, 360) });
    const idealEndY = y(idealResult.samples[360].core);
    text({ class: "c-quiet c-halo", x: plot.right - 2, y: Math.min(idealEndY + 16, coreBottom - 2), "text-anchor": "end" }, "이상적인 조건");
    const before = ghost.previous;
    if (before) fr.add("path", { class: "c-ghost", style: "--tone: var(--moon)", d: pathOf(before.result.samples, y, core, 0, 360) });
    const onsetAt = result.onsetHour === null ? null : indexAt(result.onsetHour);
    fr.add("path", { class: "tp-c-core tp-c-core--awake", d: pathOf(samples, y, core, 0, onsetAt === null ? 360 : onsetAt) });
    if (onsetAt !== null) fr.add("path", { class: "tp-c-core tp-c-core--asleep", d: pathOf(samples, y, core, onsetAt, 360) });

    // 씻은 시각: 22시 전이면 왼쪽 끝에 같은 이름표를 남긴다
    if (state.shower !== "none") {
      const washed = showerHour(state);
      const off = washed < night.start - 1e-9;
      const at = off ? plot.left : x(washed);
      const peak = y(sampleAt(result, Math.max(washed, night.start)).core);
      const late = !off && washed > night.bedtime - 0.34;
      fr.add("line", { class: "tp-c-shower", x1: at, x2: at, y1: Math.max(plot.top + 2, peak - 20), y2: peak - 5 });
      text({ class: "c-halo tp-c-showername", x: late ? at - 5 : at + 5, y: Math.max(plot.top + 11, peak - 12), "text-anchor": late ? "end" : "start" }, (off ? "‹ " : "") + showers[state.shower].label);
    }
    // 밤중에 깬 때
    result.wakeHours.forEach((woke) => {
      const s = sampleAt(result, woke);
      const cx = x(s.hour);
      const cy = y(s.core) - 3;      // 세모의 끝이 곡선에 닿는다: 옆을 지나는 직전 밤의 선이 아니라 이 밤의 표시임이 보인다
      fr.add("path", { class: "tp-c-wake", d: "M" + (cx - 5.5).toFixed(1) + " " + (cy - 8).toFixed(1) + "h11l-5.5 8z" });
      text({ class: "c-quiet c-halo", x: cx, y: cy - 12, "text-anchor": "middle" }, "깸");
    });
    // 잠든 순간
    if (onsetAt !== null) {
      const s = samples[onsetAt];
      const flip = x(s.hour) > plot.right - 86;
      fr.add("circle", { class: "c-dot", style: "--tone: var(--moon)", cx: x(s.hour), cy: y(s.core), r: 4.5 });
      text({ class: "c-strong c-halo", x: x(s.hour) + (flip ? -9 : 9), y: y(s.core) - 9, "text-anchor": flip ? "end" : "start" }, clockLabel(s.hour) + " 잠듦");
    }

    // 방 온도 띠: 같은 시간축의 작은 그림. 선풍기를 켜도 이 선은 움직이지 않는다
    fr.add("line", { class: "tp-c-divide", x1: plot.left, x2: plot.right, y1: roomTop - 6, y2: roomTop - 6 });
    text({ class: "c-quiet", x: plot.left + 4, y: roomTop - 12 }, "방 온도");
    const refY = yRoom(idealRoom);
    // 기준 점선은 양 끝 값의 자리만큼 안쪽에서 긋는다(값 글자 옆에 점선 토막이 남지 않게)
    fr.add("line", { class: "tp-c-roomref", x1: plot.left + roomValueInset, x2: plot.right - roomValueInset, y1: refY, y2: refY });
    text({ class: "c-quiet c-halo", x: plot.right - 2, y: roomTop - 12, "text-anchor": "end" }, "점선은 이상적인 침실 18.3도");
    if (before) fr.add("path", { class: "c-ghost", style: "--tone: var(--text-2)", d: pathOf(before.result.samples, yRoom, room, 0, 360) });
    fr.add("path", { class: "tp-c-room", d: pathOf(samples, yRoom, room, 0, 360) });
    // 양 끝의 값은 선 위에 얹는다(글자 둘레의 바탕색이 선을 끊는다). 선 위나 아래에 두면 기준 점선이나 시간축과 부딪친다
    const roomEnd = samples[360].room;
    text({ class: "c-num c-halo tp-c-roomvalue", x: plot.left + 2, y: yRoom(samples[0].room) + 4 }, samples[0].room.toFixed(1) + "°");
    text({ class: "c-num c-halo tp-c-roomvalue", x: plot.right, y: yRoom(roomEnd) + 4, "text-anchor": "end" }, roomEnd.toFixed(1) + "°");
    // 냉방만 바꿨는데 방 온도 선이 그대로일 때(선풍기): 그 사실을 적는다. 심부 곡선만 내려간 까닭이 방이 아님을 보인다
    if (before && before.cooling !== state.cooling) {
      const same = before.result.samples.every((s, at) => Math.abs(s.room - samples[at].room) < 0.05);
      const moved = before.result.latency !== result.latency || before.result.wakeHours.length !== result.wakeHours.length;
      if (same && moved) text({ class: "c-note__text c-halo", x: (plot.left + plot.right) / 2, y: yRoom(samples[180].room) - 8, "text-anchor": "middle" }, "방 온도는 바꾸기 전과 같습니다");
    }

    chart.axisX(fr, { scale: x, ticks: chart.hourTicks(night.start, night.end, narrow ? 2 : 1) });
    // 선 위의 시각 글자는 공용 '지금' 선이 달고 옮긴다(label). 여기서는 곡선 위의 현재값 점만 얹는다
    nowLine = chart.nowLine(fr, { grip: true, at: x(play.time), labelClass: "c-strong c-num" });
    nowDot = WWS.create("circle", { class: "tp-c-nowdot", cx: 0, cy: 0, r: 4 });
    nowLine.node.append(nowDot);
    moveNow(play.time, sampleAt(result, play.time));
  }
  function drawTable() {
    const rows = [];
    for (let at = 0; at <= 360; at += 60) {
      const s = result.samples[at];
      rows.push([WWS.formatHour(Math.round(s.hour)), coreText(s), dropText(s), roomText(s.room), roomText(s.distal), percentOfNeed(s.dump) + "%", coreText(idealResult.samples[at])]);
    }
    chart.table($("tp-table"), { caption: "한 시간마다의 값", columns: ["시각", "심부 온도", "22시 대비", "방 온도", "손발 피부", "열 방출", "이상적인 조건의 심부"], rows, across: true });
  }

  /* ── 재생 · 시각 옮기기 ── */
  let scrubber = null;
  const play = WWS.playback({
    from: night.start, to: night.end, duration: nightSeconds,
    onUpdate: (time) => { if (scrubber) scrubber.set(time); renderMoment(); },
  });
  const readAt = (hour) => { const s = sampleAt(result, hour); return clockLabel(s.hour) + ", 심부 온도 " + s.core.toFixed(2) + "도, " + (s.inBed ? (s.asleep ? "잠든 뒤" : "잠을 청하는 중") : "취침 전"); };
  scrubber = chart.hover(chartEl, {
    mode: "scrub", from: night.start, to: night.end, start: night.start, step: stepHours, bigStep: scrubBigStep,
    toValue: (px) => (xScale ? xScale.invert(px) : night.start),
    format: readAt,
    // 손으로 시각을 옮기면 재생은 멈춘다
    onChange: (hour) => { play.pause(); play.seek(hour); },
  });
  WWS.bindTransport($("tp-transport"), play, { format: clockLabel, step: stepHours, bigStep: scrubBigStep });
  WWS.bindTransport($("tp-transport-near"), play, { format: clockLabel, step: stepHours, bigStep: scrubBigStep });

  /* ── 지름길 · 해보기 ── */
  root.querySelectorAll(".chip[data-preset]").forEach((chip) => chip.addEventListener("click", () => {
    if (chip.dataset.preset !== "reset") { commit(presets[chip.dataset.preset]); return; }
    // 기본값으로: 모든 설정이 기본, 시각은 22시, 재생은 멈춘다. 직전 밤도 지운다(견줄 것이 없다)
    play.pause();
    ghost.clear();
    Object.assign(state, defaults);
    result = simulate(state);
    aimDuvet(true);
    play.seek(night.start);
    render();
  }));
  const stripCell = (name) => { const node = root.querySelector('.strip [data-out="' + name + '"]'); return node ? node.closest("div") : null; };
  const tryPoints = {
    base: () => [stripCell("latency"), $("tp-read-latency"), chartEl],
    tuck: () => [stripCell("latency"), $("tp-read-latency"), $("tp-paths")],
    summer: () => [stripCell("latency"), $("tp-read-latency"), stripCell("wake"), $("tp-read-wake")],
    fan: () => [stripCell("latency"), $("tp-read-latency"), chartEl],
    ac: () => [stripCell("wake"), $("tp-read-wake"), chartEl],
    bathEarly: () => [stripCell("latency"), $("tp-read-latency"), chartEl],
    bathLate: () => [stripCell("latency"), $("tp-read-latency"), chartEl],
    winter: () => [stripCell("latency"), $("tp-read-latency"), statusEl],
    winterTuck: () => [stripCell("latency"), $("tp-read-latency"), statusEl],
  };
  tryButtons.forEach((button) => WWS.bindTry(button, {
    apply: () => {
      const name = button.dataset.try;
      // 견주는 해보기는 견줄 밤부터 세운다: 선풍기 · 에어컨은 한여름 밤과, 취침 직전 목욕은 한 시간 전 목욕과, 손발 넣기는 한겨울 밤과
      if (tryAgainst[name] && !WWS.sameState(state, presets[name])) commit(presets[tryAgainst[name]]);
      commit(presets[name]);
      if (name === "base") {
        // 첫 해보기는 밤을 처음부터 흘려 보낸다. 움직임 줄이기에서는 잠든 시각의 그림을 세워 둔다
        play.pause();
        if (reduced()) play.seek(result.onsetHour === null ? tryShowHour : result.onsetHour);
        else { play.seek(night.start); play.play(); }
      } else if (!play.playing && play.time < night.bedtime) {
        play.seek(tryShowHour);
      }
    },
    points: tryPoints[button.dataset.try],
    focus: statusEl,
  }));

  function render() {
    renderControls();
    dressUp();
    aimDuvet(false);
    renderNight();
    drawChart();
    drawTable();
    renderMoment();
  }

  // 열화상 눈금: 몸의 색과 같은 정의(thermalStops + --tp-thermal-N)에서 만든다. 숫자는 제 온도의 자리에 놓는다
  (function buildScale() {
    const bar = $("tp-scale-bar");
    const low = thermalStops[0];
    const span = thermalStops[thermalStops.length - 1] - low;
    const at = (celsius) => (((celsius - low) / span) * 100).toFixed(2) + "%";
    bar.style.background = "linear-gradient(to right, " + thermalStops.map((stop, n) => "var(--tp-thermal-" + n + ") " + at(stop)).join(", ") + ")";
    thermalScaleTicks.forEach((tick) => {
      const label = document.createElement("span");
      label.textContent = tick + "°";
      label.style.setProperty("--at", at(tick));
      bar.append(label);
    });
  })();

  // 검증 스크립트와 화면 점검이 시각을 옮기고 지금 상태를 읽는 창구
  window.WWS_TEMPERATURE.screen = {
    seek: (hour) => { play.pause(); play.seek(hour); },
    time: () => play.time,
    playing: () => play.playing,
    state: () => Object.assign({}, state),
  };

  placeScene();
  if (narrowQuery.addEventListener) narrowQuery.addEventListener("change", placeScene);
  WWS.observeWidth(frameEl, placeScene);
  aimDuvet(true);
  render();
  WWS.observeWidth(chartEl, drawChart);
  WWS.onPageFill(chartEl, drawChart);
})();
