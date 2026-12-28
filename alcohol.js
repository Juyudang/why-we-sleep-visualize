// 05 밤술과 가짜 잠
// 세 막이 한 설정(마신 양 · 마신 시각)을 나눠 쓴다: 12초의 뇌파 → 하룻밤의 구조 → 기억 실험(이것만 출처 있는 데이터).
(function () {
  "use strict";

  const WWS = window.WWS;
  if (!WWS || !(WWS.version >= 4)) {
    console.error("공용 스크립트(shared.js)가 옛 버전입니다. 강제 새로고침(Cmd+Shift+R 또는 Ctrl+Shift+R)을 해 주세요.");
    return;
  }
  const { clamp } = WWS;

  // ══ 모델 상수 ═══════════════════════════════════════════════
  // 작성자가 체감에 맞춰 직접 재고 고른 값이다. 연구 수치가 아니다. 하나라도 바꾸면 밤 전체가 달라진다
  // (각성이 떨어지는 자리가 난수열의 소비 순서에 묶여 있다).

  // 23시에 눕고 8시간 뒤에 침대에서 나온다. preHours는 "언제 마셨는가"를 시간축에 찍기 위한 취침 전 구간이다.
  const night = {
    bedtimeClock: 23,
    inBedHours: 8,
    preHours: 3,
    cycleHours: 1.5,
    baseOnsetHours: 0.25,
  };

  // 30초 간격으로 밤을 훑는다. 알코올이 만드는 각성은 2분이 안 되는 것이 많아서
  // 1분 해상도로 보면 "짧아서 기억나지 않는 각성"이 통째로 사라진다.
  const step = 1 / 120;
  // 씨앗은 모든 설정에서 하나다. 설정마다 달라지면 잔을 한 칸 올렸는데 렘수면이 늘어나는 식으로 결과가 튀어,
  // 무엇 때문에 달라졌는지 읽을 수 없다.
  const nightSeed = 20260819;

  // Widmark 근사. 표준잔 1잔 = 순수 알코올 14g, 체중 70kg, 체수분 계수 0.68.
  // 한 잔이 올리는 최고 농도는 14 / (70000 × 0.68) ≒ 0.029%다.
  const drink = {
    risePerDrink: 0.029,
    absorbHours: 0.75,
    burnPerHour: 0.015,
  };

  // 세 가지 효과의 방향과 상대적 민감도만 연구에서 가져왔다. 절대값은 조정한 값이다.
  //   · 렘수면은 낮은 용량에서도 가장 먼저 밀린다 (Gardiner et al. 2025 메타분석)
  //   · 서파(N3)는 전반부에 늘어난다 (Ebrahim et al. 2013)
  //   · 잠들기까지가 줄어드는 것은 고용량에서만 확인된다 (같은 메타분석)
  const effects = {
    remBlockBac: 0.012,
    remBlockFull: 0.095,
    // 아무리 마셔도 렘수면이 0이 되지는 않는다. 눌리는 최대 비율에 뚜껑을 씌운다.
    remBlockMax: 0.8,
    remReboundShare: 0.55,

    swsGainBac: 0.03,
    swsGainFull: 0.07,
    swsGainMax: 0.3,

    solCutBac: 0.055,
    solCutFull: 0.085,
    solCutMax: 0.45,

    // 30초당 각성 확률. 술이 없어도 밤에 두어 번은 깬다.
    arousalBase: 0.003,
    arousalRebound: 0.013,
    // 각성을 부르는 것은 "얼마나 떨어졌는가"다. 상대비가 아니라 절대 낙폭으로 재야
    // 많이 마신 밤이 덜 깨는 것처럼 뒤집히지 않는다.
    arousalDrop: 0.05,

    // 이보다 짧은 각성은 아침에 기억나지 않는 것으로 본다(횟수도 그림도 이 한 기준을 쓴다).
    rememberMinutes: 2,
  };

  // 사이클 하나 안의 단계 배치. 사이클 번호가 커질수록 N3가 줄고 렘수면이 길어진다.
  const architecture = {
    n3First: 0.38,
    n3Drop: 0.1,
    remFirst: 0.06,
    remGrow: 0.075,
    remMax: 0.3,
    n2LeadShare: 0.45,
  };

  // 뇌파(모식 파형). 방추는 4.6초마다 0.8초 동안 얹힌다.
  const spindlePeriod = 4.6;
  const spindleWidth = 0.8;
  // 뇌파 장면의 진정 정도는 옛 범위(4잔)에서 가득 찬다. 그 위로는 파형이 더 달라지지 않는다.
  const sedationFullDrinks = 4;
  // 방추가 이만큼 약해지면 띠 대신 "있어야 할 자리"로 바꿔 그린다.
  const slotGoneAbove = 0.25;

  const defaults = { drinks: 3, ahead: 0.5 };

  // 책이 소개하는 실험(Smith & Smith 2003). 시뮬레이터와 무관한, 출처가 있는 값이다.
  // retained는 매튜 워커의 서술("50% 이상 망각", "40% 망각")을 작성자가 옮긴 값이고, drunkNight는 여섯 밤 가운데 술을 마신 밤이다.
  const memoryGroups = [
    { label: "대조군", detail: "6일 내내 푹 잠", retained: 100, note: "학습 직후보다 오히려 향상", drunkNight: 0 },
    { label: "학습 당일 밤 음주", detail: "배운 그날 밤에 한잔", retained: 48, note: "50% 이상 망각", drunkNight: 1 },
    { label: "학습 사흘째 밤 음주", detail: "이틀은 푹 자고 셋째 날 밤에 한잔", retained: 60, note: "40% 망각", drunkNight: 3 },
  ];

  // ══ 화면 상수 ═══════════════════════════════════════════════
  // 여기부터는 그리는 방법이다. 바꿔도 모델의 숫자는 달라지지 않는다.
  const eegView = {
    windowSeconds: 12,     // 한 화면에 담는 길이. 본문의 "같은 12초"다
    startSeconds: 12,      // 멈춘 채 여는 화면의 오른쪽 끝(초). 방추 셋과 K복합 둘이 다 보이는 자리
    sleepSpan: 1.35,       // 잠의 두 줄이 담는 값의 범위(±). 파형의 최댓값 1.32가 줄 밖으로 나가지 않는다
    wakeSpan: 0.3,         // 각성 줄의 범위(±). 세 줄의 세로 눈금은 같고 줄의 높이만 다르다
    sideMinWidth: 600,     // 그림이 이보다 넓으면 줄 이름을 왼쪽 여백에 둔다
    sideWidth: 196,        // 줄 이름 + 수치를 적는 왼쪽 여백
    sideWidthNarrow: 156,  // 수치를 그림 속에 적지 않는 폭(결과 줄이 맡는다)
    narrowSide: 68,        // 좁은 그림의 줄 이름 자리. 이름을 파형 위에 얹으면 봉우리와 겹쳐 읽히지 않는다
    narrowPad: 16,         // 좁은 화면에서 장면은 화면 끝까지 닿는다. 글자와 파형은 본문 여백만큼 들여 놓는다
    tightWidth: 340,       // 이보다 좁으면 줄 설명을 뺀다
    sampleStep: 0.5,       // 파형을 훑는 간격(px). 13Hz 방추가 각지지 않게 반 픽셀로
    ghostMs: 6000,         // 바꾸기 직전의 파형 · 곡선 · 값이 남아 있는 시간
  };
  const nightView = {
    bacMax: 0.14,          // 세로축 범위(%). 5잔의 최고 농도 0.134%가 들어간다. 설정을 바꿔도 눈금은 움직이지 않는다
    bacTicks: [0, 0.05, 0.1],
    compactWidth: 600,     // 장면이 이보다 좁으면 줄 이름을 띠 위에 얹는다
    sideWidth: 150,        // 넓은 장면의 왼쪽 여백(줄 이름 자리)
    playSeconds: 16,       // 재생: 하룻밤(8시간)이 흐르는 초. 연출 값이다(옛 화면은 약 3.3초였다)
    scrubStep: 5 / 60,     // 방향키 한 칸 = 5분
    hypRowHeight: 27,
    hypRowMax: 76,         // 쪽 넘김 화면에서 그래프가 한 쪽을 채울 때 줄 하나가 커질 수 있는 한도. 이보다 크면 단계 사이의 계단이 벽처럼 보인다
    nowGap: 64,            // '지금까지의 밤' 목록과 수면 단계 줄 이름 사이
    nowMinWidth: 230,      // 목록을 그림 곁에 둘 수 있는 가장 좁은 폭. 이보다 좁으면 재생 막대 밑으로 내린다
    nowMaxWidth: 280,
    keptMinWidth: 4,       // 기억에 남는 각성의 금 굵기(px). 짧은 각성(2px)과 굵기로도 갈린다
    wakeMinWidth: 2,
  };
  const range = { drinksMax: 5, drinksStep: 0.5, aheadMax: 3, aheadStep: 0.25 };

  // ══ 하룻밤 모델 ═════════════════════════════════════════════
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
      a += 0x6d2b79f5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // hour는 취침 시각 기준(음수면 눕기 전). 다 마신 시점부터 흡수가 시작된다고 본다.
  function bacAt(hour, settings) {
    const since = hour + settings.ahead;
    if (since <= 0 || settings.drinks <= 0) return 0;
    const peak = settings.drinks * drink.risePerDrink;
    const absorbed = peak * Math.min(1, since / drink.absorbHours);
    return Math.max(0, absorbed - drink.burnPerHour * since);
  }

  // 사이클 하나를 비율로 쪼갠다. 농도가 높을수록 렘수면 자리가 줄고 그 몫의 일부를 서파가 가져간다.
  function cycleShape(cycleIndex, bac) {
    const remBlock =
      clamp((bac - effects.remBlockBac) / (effects.remBlockFull - effects.remBlockBac), 0, 1) * effects.remBlockMax;
    const swsGain =
      clamp((bac - effects.swsGainBac) / (effects.swsGainFull - effects.swsGainBac), 0, 1) * effects.swsGainMax;

    const remBase = Math.min(architecture.remMax, architecture.remFirst + architecture.remGrow * cycleIndex);
    const n3Base = Math.max(0, architecture.n3First - architecture.n3Drop * cycleIndex);

    const rem = remBase * (1 - remBlock);
    const n3 = Math.min(0.62, n3Base * (1 + swsGain * 0.5) + (remBase - rem) * swsGain);
    const n2 = Math.max(0.1, 1 - rem - n3);
    return { rem, n3, n2 };
  }

  // 잠든 뒤 경과 시간(sleepElapsed)만으로 위치를 잡는다. 중간에 깨면 시계는 흐르지만
  // 사이클은 멈춰 있다고 본다. 그래서 각성이 잦으면 사이클 수 자체가 줄어든다.
  function stageFromShape(sleepElapsed, shape) {
    if (sleepElapsed < 0.1) return "n1";
    const p = (sleepElapsed % night.cycleHours) / night.cycleHours;
    const lead = shape.n2 * architecture.n2LeadShare;
    if (p < lead) return "n2";
    if (p < lead + shape.n3) return "n3";
    if (p < 1 - shape.rem) return "n2";
    return "rem";
  }

  function arousalChance(bac, peakBac) {
    if (peakBac < 0.005) return effects.arousalBase;
    const fallen = clamp((peakBac - bac) / effects.arousalDrop, 0, 1);
    const strength = clamp(peakBac / 0.05, 0, 2);
    return effects.arousalBase + effects.arousalRebound * fallen * fallen * strength;
  }

  function buildNight(settings) {
    const rng = mulberry32(nightSeed);

    // 각성 확률의 기준이 되는 그날 밤 최고 농도.
    let peakBac = 0;
    for (let h = 0; h <= night.inBedHours; h += step) peakBac = Math.max(peakBac, bacAt(h, settings));

    // 잠들기까지는 고용량에서만 눈에 띄게 줄어든다. 눕고 20분쯤의 농도로 판정한다.
    const solPeak = Math.max(bacAt(0.33, settings), bacAt(0.83, settings));
    const solCut =
      clamp((solPeak - effects.solCutBac) / (effects.solCutFull - effects.solCutBac), 0, 1) * effects.solCutMax;
    const onsetHours = night.baseOnsetHours * (1 - solCut);

    const samples = [];
    const arousals = [];
    let sleepElapsed = 0;
    let wakeLeft = 0;
    let remDebt = 0;
    let remPaid = 0;
    const totals = { rem: 0, n3: 0, n2: 0, n1: 0, wake: 0 };

    const totalSteps = Math.round(night.inBedHours / step);
    for (let i = 0; i < totalSteps; i += 1) {
      const hour = i * step;
      const bac = bacAt(hour, settings);
      let stage;

      if (hour < onsetHours) {
        stage = "wake";
      } else if (wakeLeft > 0) {
        stage = "wake";
        wakeLeft -= step;
      } else if (rng() < arousalChance(bac, peakBac)) {
        // 대부분은 2분이 안 된다. 가끔 몇 분씩 이어지는 것이 아침에 기억나는 각성이 된다.
        const minutes = rng() < 0.15 ? 2.5 + rng() * 4.5 : 0.5 + rng() * 1.2;
        arousals.push({ hour, minutes });
        wakeLeft = minutes / 60 - step;
        stage = "wake";
      } else {
        const cycleIndex = Math.floor(sleepElapsed / night.cycleHours);
        stage = stageFromShape(sleepElapsed, cycleShape(cycleIndex, bac));
        const sober = stageFromShape(sleepElapsed, cycleShape(cycleIndex, 0));

        if (sober === "rem" && stage !== "rem") {
          // 눌린 렘수면은 빚으로 쌓아둔다.
          remDebt += step;
        } else if (
          stage === "n2" &&
          bac < effects.remBlockBac &&
          remPaid < remDebt * effects.remReboundShare &&
          (sleepElapsed % night.cycleHours) / night.cycleHours > 0.55
        ) {
          // 농도가 빠진 뒤 사이클 뒷부분에서 일부만 되돌아온다(렘 반동).
          // 빚 전부가 아니라 일부만 갚기 때문에 총량은 끝내 회복되지 않는다.
          stage = "rem";
          remPaid += step;
        }
        sleepElapsed += step;
      }

      totals[stage] += step;
      samples.push({ hour, bac, stage });
    }

    const remembered = arousals.filter((a) => a.minutes >= effects.rememberMinutes);
    return {
      settings,
      samples,
      arousals,
      remembered,
      onsetHours,
      peakBac,
      totals,
      sleepHours: night.inBedHours - totals.wake,
      remDebt,
      remPaid,
    };
  }

  // 각성 하나가 차지한 칸: 시작 칸부터, 남은 길이(wakeLeft)가 0 아래로 내려갈 때까지. buildNight의 셈과 같은 순서로 센다.
  function arousalCells(arousal) {
    const start = Math.round(arousal.hour / step);
    let wakeLeft = arousal.minutes / 60 - step;
    let cells = 1;
    while (wakeLeft > 0) {
      wakeLeft -= step;
      cells += 1;
    }
    return { start, cells };
  }

  // 내가 기억하는 밤: 2분이 안 되는 각성을 지운 밤. 구간의 길이가 아니라 각성의 원래 길이로 가른다
  // (1.5~2분짜리는 4칸 = 정확히 2분을 차지해, 구간 길이로 가르면 횟수와 그림이 어긋난다).
  // 지운 자리는 깨기 직전의 단계로 메운다. 눕고 처음 깨어 있는 구간은 잠들기 전이므로 손대지 않는다.
  function rememberedNight(result) {
    const copy = result.samples.map((s) => ({ hour: s.hour, bac: s.bac, stage: s.stage }));
    result.arousals.forEach((arousal) => {
      if (arousal.minutes >= effects.rememberMinutes) return;
      const { start, cells } = arousalCells(arousal);
      const filler = start > 0 ? copy[start - 1].stage : "wake";
      for (let j = start; j < Math.min(copy.length, start + cells); j += 1) copy[j].stage = filler;
    });
    return copy;
  }

  // 같은 단계가 이어지는 칸을 한 구간으로 묶는다(그림과 표가 쓴다).
  function segmentsOf(samples) {
    const list = [];
    let from = 0;
    for (let i = 1; i <= samples.length; i += 1) {
      if (i === samples.length || samples[i].stage !== samples[from].stage) {
        list.push({ from: from * step, to: i * step, stage: samples[from].stage, cells: i - from });
        from = i;
      }
    }
    return list;
  }

  // ══ 뇌파 합성 ═══════════════════════════════════════════════
  // 실제 기록이 아니라 각 상태의 특징을 더해 만든 모식 파형이다.
  // 같은 시각에는 항상 같은 값이 나와야 파형이 "흐르는" 것처럼 보이므로 난수 대신 해시를 쓴다.
  function hash(n) {
    const v = Math.sin(n * 127.1) * 43758.5453;
    return v - Math.floor(v);
  }

  function noise(v) {
    const i = Math.floor(v);
    const f = v - i;
    const u = f * f * (3 - 2 * f);
    return (hash(i) * 2 - 1) * (1 - u) + (hash(i + 1) * 2 - 1) * u;
  }

  function spindleEnvelope(t) {
    const phase = ((t % spindlePeriod) + spindlePeriod) % spindlePeriod;
    if (phase > spindleWidth) return 0;
    return Math.sin((phase / spindleWidth) * Math.PI) ** 2;
  }

  function kComplex(t) {
    const period = 9.3;
    const phase = ((t % period) + period) % period;
    const d = phase - 1.6;
    if (Math.abs(d) > 0.5) return 0;
    return -0.5 * Math.exp(-(d * d) / 0.006) + 0.28 * Math.exp(-((d - 0.2) ** 2) / 0.012);
  }

  function wakeTrace(t) {
    return 0.15 * Math.sin(2 * Math.PI * 10 * t) * (0.55 + 0.45 * noise(t * 1.7)) + 0.09 * noise(t * 45);
  }

  // s는 진정 정도(0 = 자연스러운 잠, 1 = 가득). 느린 파도는 커지고, 방추와 K복합은 지워지고, 높은 쪽에서 5.5Hz 세타가 올라온다.
  function sleepTrace(t, s) {
    const delta = (0.6 + 0.3 * s) * Math.sin(2 * Math.PI * (0.85 * t + 0.12 * noise(t * 0.4) * (1 - 0.7 * s)));
    const spindle = spindleEnvelope(t) * 0.26 * (1 - s) * Math.sin(2 * Math.PI * 13 * t);
    const theta = 0.34 * (clamp((s - 0.55) / 0.45, 0, 1)) * Math.sin(2 * Math.PI * 5.5 * t);
    return delta + spindle + kComplex(t) * (1 - 0.85 * s) + theta + 0.045 * noise(t * 32) * (1 - 0.4 * s);
  }

  function sedationOf(drinks) {
    return clamp(drinks / sedationFullDrinks, 0, 1);
  }

  const eegVerdicts = [
    "자연스러운 잠. 느린 파도 위에 방추가 규칙적으로 얹혀 있습니다.",
    "느린 파도는 오히려 커졌는데 방추는 벌써 성글어졌습니다. 더 깊어 보이지만 하는 일은 줄었습니다.",
    "방추가 거의 사라졌습니다. 뇌파의 진폭만 보면 깊은 잠 같지만 기억을 옮기는 신호가 없습니다.",
    "잠의 파형이라기보다 마취의 가벼운 형태에 가깝습니다. 잠에는 없는 5.5Hz 세타가 올라와 있습니다.",
  ];

  // 뇌파 곁에 적는 세 수치와 판정 문장. 값은 파형을 만드는 계수를 그대로 읽은 것이다.
  function eegReadout(drinks) {
    const s = sedationOf(drinks);
    const stage = s === 0 ? 0 : s < 0.4 ? 1 : s < 0.7 ? 2 : 3;
    return {
      s,
      delta: Math.round((1 + 0.5 * s) * 100),
      spindle: Math.round((1 - s) * 100),
      theta: Math.round(clamp((s - 0.55) / 0.45, 0, 1) * 100),
      stage,
      verdict: eegVerdicts[stage],
      slotGone: s > slotGoneAbove,
    };
  }

  // ══ 말로 적기 ═══════════════════════════════════════════════
  // 전자시계 표기("00:30")는 공용 formatClock의 { pad: true }가 맡는다. 분으로 먼저 반올림하고 하루로 접는 셈이 같다
  // (30초 격자로 흐르는 밤이라 반올림 순서가 글자를 바꾼다. 눕기 전의 음수 시각도 그대로 접힌다).
  function clockLabel(hour) { return WWS.formatClock(night.bedtimeClock + hour, { pad: true }); }

  // 분을 먼저 반올림한다. 누적 합(1/120을 칸 수만큼 더한 값)을 그대로 넣어야 옛 화면과 같은 분이 나온다.
  function minutesOf(hours) {
    return Math.round(hours * 60);
  }

  function formatMinutes(hours) {
    return `${minutesOf(hours)}분`;
  }

  function formatHours(hours) {
    // 반올림이 60이 되면 시간으로 올린다("7시간 60분"을 막는다).
    const totalMinutes = Math.round(hours * 60);
    const whole = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (whole === 0 && minutes > 0) return `${minutes}분`;
    return minutes === 0 ? `${whole}시간` : `${whole}시간 ${minutes}분`;
  }

  function drinksLabel(drinks) {
    return drinks <= 0 ? "안 마심" : `${drinks}잔`;
  }

  function aheadLabel(ahead) {
    if (ahead <= 0) return "취침 직전";
    return `${formatHours(ahead)} 전`;
  }

  // "지금 단계"에 적는 말. 그래프의 줄 이름(REM)과 달리 문장 자리라 "렘수면"으로 적는다.
  const stageLabels = { wake: "각성", rem: "렘수면", n1: "N1", n2: "N2", n3: "N3 · 깊은 잠" };

  // 그 시각까지의 밤: 재생 막대가 가리키는 한 칸.
  function nowAt(result, hour) {
    const index = Math.min(result.samples.length - 1, Math.max(0, Math.round(hour / step)));
    const sample = result.samples[index];
    let remSoFar = 0;
    for (let i = 0; i <= index; i += 1) if (result.samples[i].stage === "rem") remSoFar += step;
    const woke = result.arousals.filter((a) => a.hour <= hour);
    const kept = woke.filter((a) => a.minutes >= effects.rememberMinutes);
    return {
      index,
      clock: clockLabel(hour),
      bac: sample.bac,
      bacText: `${sample.bac.toFixed(3)}%`,
      stage: sample.stage,
      stageText: stageLabels[sample.stage],
      remHours: remSoFar,
      remText: formatMinutes(remSoFar),
      woke: woke.length,
      remembered: kept.length,
    };
  }

  // 아침에 남는 것. 숫자는 옛 화면과 같은 값이고, 문장만 0이거나 기준과 같을 때 갈라 쓴다.
  function summarize(result, baseline) {
    const remRatio = baseline.totals.rem > 0 ? result.totals.rem / baseline.totals.rem : 1;
    const woke = result.arousals.length;
    const remembered = result.remembered.length;
    const late = result.arousals.filter((a) => a.hour > night.inBedHours / 2).length;
    const baseLate = baseline.arousals.filter((a) => a.hour > night.inBedHours / 2).length;
    const remMinutes = minutesOf(result.totals.rem);
    const baseRemMinutes = minutesOf(baseline.totals.rem);
    // 문장의 부족분은 화면에 적힌 두 숫자의 차다. 따로 반올림하면 "89분 → 88분"인데 "0분 짧다"가 된다.
    const deficit = Math.max(0, baseRemMinutes - remMinutes);
    const sober = result.settings.drinks <= 0;
    const faster = result.onsetHours < night.baseOnsetHours - 0.01;

    let verdict;
    if (sober) {
      // 술 없는 밤은 씨앗이 고정이라 기억에 남는 각성이 늘 0번이다. "그중 0번이"라고 적지 않는다.
      verdict = remembered === 0
        ? `술이 없는 밤입니다. ${woke}번 깼지만 아침에 기억나는 것은 없습니다.`
        : `술이 없는 밤입니다. ${woke}번 깼고 그중 ${remembered}번이 기억에 남습니다.`;
    } else {
      const head = remembered === 0
        ? `${woke}번 깼지만 아침에 기억나는 것은 없습니다.`
        : `${woke}번 깼는데 아침에 기억나는 것은 ${remembered}번뿐입니다.`;
      const tail = deficit === 0 ? "렘수면은 술 없는 밤과 같습니다." : `렘수면은 기준보다 ${deficit}분 짧습니다.`;
      verdict = `${head} ${tail}`;
    }

    let status;
    if (sober) {
      status = "지금은 술을 마시지 않은 밤입니다. 잔을 올려 비교해보세요.";
    } else if (late <= baseLate) {
      // 술 없는 밤도 03:00 이후에 두 번은 깬다. 그만큼이면 "몰려 있다"고 말하지 않는다.
      status = faster
        ? `더 빨리 곯아떨어지지만, 밤 후반의 각성은 술 없는 밤과 비슷합니다.`
        : "잠들기까지도, 밤 후반의 각성도 술 없는 밤과 비슷합니다.";
    } else {
      status = `${faster ? "더 빨리 곯아떨어지지만" : "잠들기까지는 비슷하지만"}, 밤 후반에 각성이 ${late}번 몰려 있습니다.`;
    }

    return {
      sober,
      faster,
      sol: formatMinutes(result.onsetHours),
      tst: formatHours(result.sleepHours),
      n3: formatMinutes(result.totals.n3),
      n3Minutes: minutesOf(result.totals.n3),
      rem: formatMinutes(result.totals.rem),
      remMinutes,
      baseRemMinutes,
      remRatio,
      pct: `${Math.round(remRatio * 100)}%`,
      bar: clamp(remRatio, 0, 1) * 100,
      deficit,
      woke,
      remembered,
      forgotten: woke - remembered,
      late,
      baseLate,
      verdict,
      status,
    };
  }

  // 검증 스크립트와 해보기가 같은 함수를 쓴다(화면을 거치지 않고도 같은 숫자를 낸다).
  window.WWS_ALCOHOL = {
    night, step, nightSeed, drink, effects, architecture, defaults, range, memoryGroups,
    spindlePeriod, spindleWidth, sedationFullDrinks, slotGoneAbove,
    mulberry32, bacAt, cycleShape, stageFromShape, arousalChance, buildNight,
    arousalCells, rememberedNight, segmentsOf,
    hash, noise, spindleEnvelope, kComplex, wakeTrace, sleepTrace, sedationOf, eegReadout,
    clockLabel, formatMinutes, formatHours, drinksLabel, aheadLabel, stageLabels, nowAt, summarize,
  };

  const root = document.getElementById("al-root");
  if (!root) return;

  // ══ 화면 ═══════════════════════════════════════════════════
  const { create, el, token } = WWS;
  const $ = (id) => document.getElementById(id);
  const outs = (name) => root.querySelectorAll('[data-out="' + name + '"]');
  const deltas = (name) => root.querySelectorAll('[data-delta="' + name + '"]');
  // 글자가 실제로 바뀐 자리만 돌려준다(바뀐 줄만 깜빡이려고).
  function setOut(name, text) {
    const changed = [];
    outs(name).forEach((node) => { if (node.textContent !== text) { node.textContent = text; changed.push(node); } });
    return changed;
  }
  function say(name, text) {
    const node = root.querySelector('[data-status="' + name + '"]');
    if (!node || node.textContent === text) return false;
    node.textContent = text;
    return true;
  }

  // ── 상태 ────────────────────────────────────────────────
  // 페이지 전체의 상태는 이 둘뿐이다. 세 막이 같은 값을 읽는다.
  const state = { drinks: defaults.drinks, ahead: defaults.ahead };
  // "술 없는 밤과 비교"를 다시 눌렀을 때 돌아갈 양.
  let comeBackDrinks = defaults.drinks;
  const baseline = buildNight({ drinks: 0, ahead: 0 });
  const baselineSegments = segmentsOf(baseline.samples);

  function compute(settings) {
    const result = buildNight({ drinks: settings.drinks, ahead: settings.ahead });
    return {
      settings: result.settings,
      result,
      summary: summarize(result, baseline),
      eeg: eegReadout(settings.drinks),
      segments: segmentsOf(result.samples),
      keptSegments: segmentsOf(rememberedNight(result)),
    };
  }
  let tonight = compute(state);

  const ghost = WWS.ghost(eegView.ghostMs, () => { render(); });

  // 상태를 바꾸는 길은 여기 하나다. 바꾸기 '전에' 지금 결과를 맡겨 두어야 직전 곡선과 변화폭을 그릴 수 있다.
  function commit(patch, options) {
    const next = Object.assign({}, state, patch);
    if (next.drinks === state.drinks && next.ahead === state.ahead) return;
    ghost.keep(tonight, options && options.continuous);
    // 끌어서 0잔에 닿았을 때 돌아갈 양은 끌기 시작한 때의 양이다(바로 앞 눈금의 0.5잔이 아니다).
    if (next.drinks === 0 && ghost.previous && ghost.previous.settings.drinks > 0) comeBackDrinks = ghost.previous.settings.drinks;
    Object.assign(state, next);
    tonight = compute(state);
    render();
  }

  // ── 조절 띠 ─────────────────────────────────────────────
  const drinksSlider = WWS.bindSlider($("al-drinks"), {
    format: drinksLabel,
    onInput: (value) => commit({ drinks: value }, { continuous: true }),
    onChange: () => ghost.settle(),
  });
  const aheadSlider = WWS.bindSlider($("al-ahead"), {
    format: aheadLabel,
    widest: aheadLabel(1.75),
    onInput: (value) => commit({ ahead: value }, { continuous: true }),
    onChange: () => ghost.settle(),
  });
  const soberButton = $("al-sober");
  soberButton.addEventListener("click", () => {
    commit({ drinks: state.drinks > 0 ? 0 : comeBackDrinks || defaults.drinks });
  });
  root.querySelectorAll("[data-reset]").forEach((button) => button.addEventListener("click", () => {
    comeBackDrinks = defaults.drinks;
    commit({ drinks: defaults.drinks, ahead: defaults.ahead });
  }));

  // ── 1막: 뇌파 ───────────────────────────────────────────
  const eegFigure = $("al-eeg");
  const eegCanvas = $("al-eeg-canvas");
  const eegRows = {
    wake: eegFigure.querySelector('[data-row="wake"]'),
    natural: eegFigure.querySelector('[data-row="natural"]'),
    alcohol: eegFigure.querySelector('[data-row="alcohol"]'),
  };
  const eegTags = { spindle: $("al-tag-spindle"), slot: $("al-tag-slot") };
  const eegScale = $("al-eeg-scale");
  const eegNums = $("al-eeg-nums");
  let eegBox = null;
  let eegLayout = null;
  // 파형의 '지금'(초). 멈추면 이 자리에 서 있고, 다시 흐르게 하면 여기서 이어진다.
  let eegTime = eegView.startSeconds;

  // 장면의 틀이 화면 왼쪽 끝에 닿아 있는가
  const touchesEdge = (node) => node.getBoundingClientRect().left < 1;

  function layoutEeg() {
    const { width, height } = eegBox;
    const side = width >= eegView.sideMinWidth;
    // 붙박인 좁은 장면은 화면 끝까지 닿는다(뼈대가 여백을 음수로 당긴다). 그때만 본문 여백만큼 들여 놓는다.
    const pad = side || !touchesEdge(eegCanvas) ? 0 : eegView.narrowPad;
    // 그림 속 수치는 결과 줄이 없는 넓은 화면에서만 적는다(CSS가 정한다). 적을 때는 왼쪽 칸이 그만큼 넓어야 한다.
    const numsShown = eegNums.offsetParent !== null;
    const sideWidth = side ? (numsShown ? eegView.sideWidth : eegView.sideWidthNarrow) : eegView.narrowSide;
    const padTop = side ? 6 : 8;
    const padBottom = 26;              // 시간 눈금("1초")과, 좁은 그림에서는 주석이 앉는 줄
    const gap = side ? 12 : 8;
    // 세 줄이 같은 세로 눈금을 쓴다: 값 1이 unit 픽셀이다
    const usable = height - padTop - padBottom - gap * 2;
    const unit = usable / (2 * eegView.wakeSpan + 4 * eegView.sleepSpan);
    const wakeH = 2 * eegView.wakeSpan * unit;
    const sleepH = 2 * eegView.sleepSpan * unit;
    const row = (top, h) => ({ top, height: h, mid: top + h / 2, bottom: top + h });
    const wake = row(padTop, wakeH);
    const natural = row(wake.bottom + gap, sleepH);
    const alcohol = row(natural.bottom + gap, sleepH);
    const left = pad + sideWidth;
    const right = width - (side ? 6 : pad);
    const tight = width < eegView.tightWidth;
    eegLayout = { side, tight, unit, left, right, traceWidth: right - left, rows: { wake, natural, alcohol } };

    eegFigure.dataset.layout = side ? "side" : "narrow";
    eegFigure.dataset.tight = String(tight);
    Object.keys(eegRows).forEach((key) => {
      const node = eegRows[key];
      const r = eegLayout.rows[key];
      node.style.setProperty("--left", pad + "px");
      node.style.setProperty("--top", r.top + "px");
      node.style.setProperty("--h", r.height + "px");
      node.style.setProperty("--w", sideWidth + "px");
    });
    // 주석은 붙박아 둔다. 방추의 자리는 파형과 함께 흘러가므로 따라다니게 두면 글자가 계속 움직인다.
    // 넓은 그림: 멈춘 첫 장면에서 맨 앞 방추 자리의 바로 오른쪽(이름표가 제 띠 곁에 붙어 읽힌다).
    // 좁은 그림: 맨 아랫줄(CSS가 자리를 잡는다. 줄 안에는 얹을 빈자리가 없다)
    const perSecond = eegLayout.traceWidth / eegView.windowSeconds;
    const tagX = left + spindleWidth * perSecond + 10;
    eegTags.spindle.style.setProperty("--x", tagX + "px");
    eegTags.spindle.style.setProperty("--y", natural.top + 2 + "px");
    eegTags.slot.style.setProperty("--x", tagX + "px");
    eegTags.slot.style.setProperty("--y", alcohol.top + 2 + "px");
    eegScale.style.setProperty("--x", right - perSecond - 6 + "px");
    eegScale.style.setProperty("--y", alcohol.bottom + 7 + "px");
  }

  function paintEeg() {
    if (!eegBox || !eegLayout) return;
    const { ctx, width, height } = eegBox;
    const L = eegLayout;
    const s = tonight.eeg.s;
    const t0 = eegTime - eegView.windowSeconds;
    const perSecond = L.traceWidth / eegView.windowSeconds;
    const tones = { wake: token("--d-wake"), natural: token("--d-pressure"), alcohol: token("--d-alcohol") };
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const trace = (row, fn, color, lineWidth, alpha) => {
      ctx.beginPath();
      for (let px = 0; px <= L.traceWidth; px += eegView.sampleStep) {
        const y = row.mid - fn(t0 + px / perSecond) * L.unit;
        if (px === 0) ctx.moveTo(L.left, y); else ctx.lineTo(L.left + px, y);
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    // 방추가 얹히는 자리(4.6초마다 0.8초). 자연스러운 잠에는 띠로, 방추가 지워진 줄에는 빈 점선 틀로 남긴다.
    const slots = (row, color, strength, gone) => {
      const top = row.top + 3;
      const bottom = row.bottom - 3;
      ctx.save();
      ctx.beginPath();
      ctx.rect(L.left, row.top, L.traceWidth, row.height);
      ctx.clip();
      for (let k = Math.floor(t0 / spindlePeriod); k * spindlePeriod < eegTime; k += 1) {
        const x0 = L.left + (k * spindlePeriod - t0) * perSecond;
        const w = spindleWidth * perSecond;
        if (x0 + w < L.left) continue;
        if (gone) {
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1;
          ctx.strokeStyle = token("--text-2");
          ctx.globalAlpha = 0.85;
          ctx.strokeRect(Math.round(x0) + 0.5, top + 0.5, Math.round(w), bottom - top - 1);
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.13 * strength;
          ctx.fillRect(x0, top, w, bottom - top);
          ctx.globalAlpha = strength;
          ctx.fillRect(x0, top, w, 2);
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    };

    // 가운데 선(값 0). 세 줄의 눈금이 같다는 것은 이 선과 줄 높이의 비로 읽힌다.
    ctx.strokeStyle = token("--line-1");
    ctx.lineWidth = 1;
    Object.keys(L.rows).forEach((key) => {
      const y = Math.round(L.rows[key].mid) + 0.5;
      ctx.beginPath();
      ctx.moveTo(L.left, y);
      ctx.lineTo(L.right, y);
      ctx.stroke();
    });

    slots(L.rows.natural, tones.natural, 1, false);
    slots(L.rows.alcohol, tones.alcohol, 1 - s, tonight.eeg.slotGone);

    trace(L.rows.wake, wakeTrace, tones.wake, 1.25, 1);
    trace(L.rows.natural, (t) => sleepTrace(t, 0), tones.natural, 1.5, 1);
    // 바꾸기 직전의 파형: 같은 색의 가늘고 옅은 선. 느린 파도가 얼마나 커졌는지가 겹쳐 보인다.
    const before = ghost.previous;
    if (before && before.eeg.s !== s) trace(L.rows.alcohol, (t) => sleepTrace(t, before.eeg.s), tones.alcohol, 1, 0.45);
    trace(L.rows.alcohol, (t) => sleepTrace(t, s), tones.alcohol, 1.5, 1);

    // 시간 눈금: 1초의 길이. 아주 좁은 그림에서는 아랫줄을 주석에 내준다.
    if (L.tight) return;
    const scaleY = Math.round(L.rows.alcohol.bottom + 9) + 0.5;
    ctx.strokeStyle = token("--text-3");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(L.right - perSecond + 0.5, scaleY - 3);
    ctx.lineTo(L.right - perSecond + 0.5, scaleY);
    ctx.lineTo(L.right - 0.5, scaleY);
    ctx.lineTo(L.right - 0.5, scaleY - 3);
    ctx.stroke();
  }

  eegBox = WWS.canvas(eegCanvas, { onResize: (fitted) => { eegBox = fitted; layoutEeg(); paintEeg(); } });

  // 흐르기: 장식이 아니라 "기록 중인 파형"이라는 표시다. 그래도 움직임 줄이기에서는 멈춘 채 연다.
  const flow = WWS.loop((dt) => { eegTime += dt; paintEeg(); });
  let eegInView = true;
  const flowSwitch = WWS.bindSwitch($("al-flow"), { words: ["멈춤", "흐름"], onChange: syncFlow });
  function syncFlow() {
    if (flowSwitch.value && eegInView) flow.start(); else flow.stop();
  }
  if (WWS.prefersReducedMotion()) flowSwitch.set(false);
  if ("IntersectionObserver" in window) {
    // 화면 밖에서는 그리지 않는다(2막을 보는 동안 뇌파를 프레임마다 그릴 까닭이 없다).
    new IntersectionObserver((entries) => { eegInView = entries[0].isIntersecting; syncFlow(); }).observe(eegCanvas);
  }

  // ── 2막: 하룻밤 ─────────────────────────────────────────
  const nightFrame = $("al-night-frame");
  const hypPlot = $("al-hyp");
  let nightParts = null;   // 장면에서 '지금'을 따라 움직이는 것들
  let hypParts = null;

  const play = WWS.playback({ from: 0, to: night.inBedHours, duration: nightView.playSeconds });
  // 처음에는 아침에 서 있다. 밤 전체가 보이고, 재생을 누르면 처음부터 다시 흐른다.
  play.seek(night.inBedHours);

  const hourLabel = (hour) => WWS.formatHour(night.bedtimeClock + hour);
  function hourTicks(from, labelEvery) {
    const ticks = [];
    for (let hour = from; hour <= night.inBedHours; hour += 1) {
      // 23시(눕는다) · 3시(밤 후반의 시작) · 7시(일어난다)가 이름을 받도록 홀수 시에 붙인다
      const named = labelEvery === 1 || (hour + 1) % labelEvery === 0;
      ticks.push({ value: hour, label: named ? hourLabel(hour) : "" });
    }
    return ticks;
  }

  function nightLayout() {
    const width = nightFrame.clientWidth;
    const height = nightFrame.clientHeight;
    const compact = width < nightView.compactWidth;
    // 붙박인 좁은 장면은 화면 끝까지 닿는다. 그때는 본문 여백만큼 들여 놓는다. 왼쪽 40 = 세로축 글자("0.10") 자리
    const pad = touchesEdge(nightFrame) ? eegView.narrowPad : 0;
    const margin = compact
      ? { top: 18, right: pad + 2, bottom: 22, left: pad + 40 }
      : { top: 24, right: 18, bottom: 26, left: nightView.sideWidth };
    return { width, height, compact, margin };
  }

  // 잠의 띠 한 줄. 잠은 조용한 면이고 각성이 그 면을 끊는다. 기억에 남는 각성(2분 이상)은 굵고 길고 머리에 점이 있다.
  function ribbon(layer, x, top, height, segments, arousals, compact) {
    segments.forEach((segment) => {
      if (segment.stage === "wake") return;
      const last = layer.lastChild;
      // 이어지는 잠 구간(N2 → N3 → REM)은 한 면으로 잇는다
      if (last && last.dataset.to === String(segment.from)) {
        last.setAttribute("width", (x(segment.to) - Number(last.getAttribute("x"))).toFixed(1));
        last.dataset.to = String(segment.to);
        return;
      }
      const rect = create("rect", { class: "al-n-sleep", x: x(segment.from).toFixed(1), y: top, width: (x(segment.to) - x(segment.from)).toFixed(1), height });
      rect.dataset.to = String(segment.to);
      layer.append(rect);
    });
    // 좁은 장면은 두 띠 사이가 좁다. 금을 위로만 길게 뽑아 아래 띠의 금과 닿지 않게 한다.
    const up = compact ? 2 : 3;
    const upKept = compact ? 4 : 7;
    const down = compact ? 1 : 3;
    const downKept = compact ? 2 : 7;
    arousals.forEach((arousal) => {
      const kept = arousal.minutes >= effects.rememberMinutes;
      const cells = arousalCells(arousal).cells;
      const from = x(arousal.hour);
      const width = Math.max(kept ? nightView.keptMinWidth : nightView.wakeMinWidth, x(arousal.hour + cells * step) - from);
      const above = kept ? upKept : up;
      const below = kept ? downKept : down;
      layer.append(create("rect", { class: kept ? "al-n-kept" : "al-n-wake", x: from.toFixed(1), y: top - above, width: width.toFixed(1), height: height + above + below }));
      if (kept) layer.append(create("circle", { class: "al-n-kept", cx: (from + width / 2).toFixed(1), cy: top - above - 4, r: compact ? 2.5 : 3 }));
    });
  }

  function drawNight() {
    const layout = nightLayout();
    if (!layout.width || !layout.height) return;
    const { compact } = layout;
    const { result, summary } = tonight;
    const fr = WWS.chart.frame(nightFrame, { height: layout.height, margin: layout.margin });
    const { plot } = fr;
    const x = WWS.chart.scale(-night.preHours, night.inBedHours, plot.left, plot.right);

    const ribbonH = compact ? 12 : 24;
    const keptTop = plot.bottom - (compact ? 8 : 14) - ribbonH;
    const realTop = keptTop - (compact ? 14 : 26) - ribbonH;
    // 곡선의 바닥과 첫 띠 사이: "다 마신 때"의 이름과 주석 한 줄이 앉는 자리
    const bacBottom = realTop - (compact ? 26 : 40);
    const bacTop = plot.top;
    const y = WWS.chart.scale(0, nightView.bacMax, bacBottom, bacTop);

    // 눕기 전: 술을 마신 시각을 찍으려고 붙인 구간이다. 한 단 어둡게 깔아 밤과 가른다.
    fr.add("rect", { class: "al-n-pre", x: plot.left, y: bacTop, width: x(0) - plot.left, height: plot.bottom - bacTop });

    WWS.chart.axisY(fr, { scale: y, ticks: nightView.bacTicks, format: (value) => (value === 0 ? "0" : value.toFixed(2)) });
    WWS.chart.axisX(fr, { scale: x, ticks: hourTicks(-night.preHours, compact ? 2 : 1) });

    // 혈중알코올. 바꾸기 직전의 곡선은 같은 색의 가늘고 옅은 선으로 잠깐 남는다.
    const bacStep = 1 / 30;
    const curve = (settings) => (hour) => bacAt(hour, settings);
    const before = ghost.previous;
    const changed = before && (before.settings.drinks !== state.drinks || before.settings.ahead !== state.ahead);
    const series = fr.layer("al-n-bac");
    series.setAttribute("style", "--tone: var(--d-alcohol)");
    if (changed && before.settings.drinks > 0) {
      series.append(create("path", { class: "c-ghost", d: WWS.chart.linePath(curve(before.settings), -before.settings.ahead, night.inBedHours, bacStep, x, y) }));
    }
    if (state.drinks > 0) {
      series.append(
        create("path", { class: "c-area", d: WWS.chart.areaPath(curve(state), -state.ahead, night.inBedHours, bacStep, x, y, 0) }),
        create("path", { class: "c-line", d: WWS.chart.linePath(curve(state), -state.ahead, night.inBedHours, bacStep, x, y) })
      );
    }
    $("al-night-legend-ghost").hidden = !(changed && before.settings.drinks > 0);

    // 두 줄의 밤
    const real = fr.layer("al-n-real");
    ribbon(real, x, realTop, ribbonH, tonight.segments, result.arousals, compact);
    const kept = fr.layer("al-n-keptnight");
    ribbon(kept, x, keptTop, ribbonH, tonight.keptSegments, result.remembered, compact);
    // 잠들기 전(누웠지만 아직 깨어 있는 동안)은 각성이 아니다. 빈 점선 틀로만 둔다.
    [realTop, keptTop].forEach((top) => {
      fr.add("rect", { class: "al-n-onset", x: x(0) + 0.5, y: top + 0.5, width: Math.max(1, x(result.onsetHours) - x(0) - 1), height: ribbonH - 1 });
    });

    const keptWord = summary.remembered > 0 ? summary.remembered + "번만 기억" : "깬 기억 없음";
    if (compact) {
      // 좁은 장면: 이름은 눕기 전 구간에 띠와 같은 높이로 적는다. 횟수는 바로 밑의 결과 줄이 말한다.
      fr.add("text", { x: x(0) - 6, y: realTop + ribbonH / 2 + 4, "text-anchor": "end" }, "실제 밤");
      fr.add("text", { x: x(0) - 6, y: keptTop + ribbonH / 2 + 4, "text-anchor": "end" }, "기억하는 밤");
    } else {
      const name = (top, title, count) => {
        fr.add("text", { class: "c-strong", x: 0, y: top + ribbonH / 2 - 3 }, title);
        fr.add("text", { class: "al-n-count", x: 0, y: top + ribbonH / 2 + 14 }, count);
      };
      name(realTop, "실제 밤", summary.woke + "번 깸");
      name(keptTop, "내가 기억하는 밤", keptWord);
      const title = fr.add("text", { x: 0, y: bacTop + 4 });
      title.append(create("tspan", { class: "c-strong" }, "혈중알코올"), create("tspan", { class: "c-quiet", dx: 5 }, "%"));
      fr.add("text", { class: "c-quiet", x: (plot.left + x(0)) / 2, y: keptTop + ribbonH / 2 + 4, "text-anchor": "middle" }, "눕기 전");
    }

    // 눕는 시각. 점선은 "기준이 되는 자리"다.
    fr.add("line", { class: "al-n-bed", x1: x(0), x2: x(0), y1: bacTop - 4, y2: plot.bottom });
    fr.add("text", { class: "c-quiet", x: x(0), y: bacTop - 9, "text-anchor": "middle" }, "눕는다");

    // 다 마신 때. 이름은 눕기 전 구간 안, 바닥선 아래에 둔다(곡선이 오르는 쪽과 겹치지 않는다).
    if (state.drinks > 0) {
      const at = x(-state.ahead);
      fr.add("circle", { class: "al-n-drink", cx: at, cy: y(0), r: 4 });
      const word = compact ? drinksLabel(state.drinks) : clockLabel(-state.ahead) + "에 " + drinksLabel(state.drinks) + "을 다 마심";
      const roughWidth = Array.from(word).reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 12 : 7), 0);
      const start = WWS.clamp(at - roughWidth / 2, plot.left + 2, Math.max(plot.left + 2, x(0) - 6 - roughWidth));
      fr.add("text", { class: "c-halo", x: start, y: y(0) + (compact ? 15 : 17) }, word);
    } else {
      fr.add("text", { class: "c-quiet c-halo", x: x(night.inBedHours / 2), y: y(nightView.bacMax / 2), "text-anchor": "middle" }, "술을 마시지 않은 밤");
    }

    // 그림 속 주석 하나: 왜 후반인가. 술 없는 밤보다 많이 깰 때만 단다.
    // 가리키는 곳은 03시 이후의 짧은 각성 가운데 한가운데 것(기억에 남는 각성은 머리에 점이 있어 지시선의 점과 겹친다).
    const lateShort = result.arousals.filter((a) => a.hour > night.inBedHours / 2 && a.minutes < effects.rememberMinutes);
    if (!compact && summary.late > summary.baseLate && lateShort.length) {
      const at = x(lateShort[Math.floor(lateShort.length / 2)].hour) + 1;
      const textX = WWS.clamp(at, x(night.inBedHours / 2) + 112, plot.right - 112);
      WWS.chart.note(fr, { x: at, y: realTop - 9, dx: textX - at, dy: -17, lines: ["농도가 떨어지는 새벽에 각성이 몰린다"], anchor: "middle" });
    }

    // '지금' 뒤쪽은 가린다. 아침에 서 있으면 가릴 것이 없다.
    const veil = fr.add("rect", { class: "al-veil", y: bacTop - 2, height: plot.bottom - bacTop + 1 });
    const now = WWS.chart.nowLine(fr, {});
    nightParts = { x, plot, veil, now };

    nightFrame.setAttribute("aria-label", nightAlt());
    moveNow();
  }

  function nightAlt() {
    const { summary } = tonight;
    const drinkWord = state.drinks > 0 ? aheadLabel(state.ahead) + "에 " + drinksLabel(state.drinks) + "을 마신 밤." : "술을 마시지 않은 밤.";
    return drinkWord + " 실제로는 " + summary.woke + "번 깼고, 그 가운데 2분 이상이라 기억에 남는 것은 " + summary.remembered + "번입니다. 03시 이후에 " + summary.late + "번 깼습니다.";
  }

  const hypRows = [
    { key: "wake", label: "각성", tone: "var(--stage-wake)", bar: true },
    { key: "rem", label: "REM", tone: "var(--stage-rem)", bar: true },
    { key: "n1", label: "N1" },
    { key: "n2", label: "N2" },
    { key: "n3", label: "N3", tone: "var(--stage-deep)", bar: true },
  ];

  // 쪽 넘김이 켜진 넓은 화면에서는 그래프 칸이 한 쪽을 다 쓴다(styles.css의 "05 쪽 넘김"이 칸에 최소 높이를 준다).
  // 그때는 남는 높이를 다섯 줄이 나눠 가져 그림이 쪽을 채운다. 최소 높이가 없으면(그 밖의 모든 화면) 본래 줄 높이다.
  // 칸의 '지금 높이'가 아니라 CSS의 최소 높이로 셈하는 까닭: 지금 높이는 이 그림의 높이를 따라가므로, 그것으로 셈하면
  // 한 번 커진 그림이 창을 줄여도 줄어들지 않는다.
  function hypRowHeight(top) {
    const cell = hypPlot.closest(".stage__chart");
    const figure = hypPlot.closest("figure");
    const style = cell ? window.getComputedStyle(cell) : null;
    const pageHeight = style ? parseFloat(style.minHeight) : NaN;
    if (!figure || !(pageHeight > 0)) return nightView.hypRowHeight;
    const others = figure.offsetHeight - hypPlot.offsetHeight;   // 그림 말고 칸에 든 것(캡션 · 재생 막대 · 설명 · 범례)
    const room = pageHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - others;
    return clamp(Math.floor((room - top - 30) / hypRows.length), nightView.hypRowHeight, nightView.hypRowMax);
  }

  function drawHyp() {
    const scene = nightLayout();
    const plotBox = hypPlot.getBoundingClientRect();
    const frameBox = nightFrame.getBoundingClientRect();
    if (!plotBox.width) return;
    // 장면이 그래프와 같은 폭을 쓰면(넓은 화면 · 좁은 화면) 두 그림의 시간축을 한 줄로 맞춘다.
    // 좁은 화면에서는 장면이 위에 붙어 있어, 혈중알코올 곡선 바로 밑으로 수면 단계가 지나간다.
    const aligned = scene.width > 0 && Math.abs(frameBox.width - plotBox.width) < plotBox.width * 0.2;
    const wide = plotBox.width >= nightView.compactWidth;
    // 주석("렘수면이 있었을 자리")이 앉을 줄을 그림 위에 한 줄 비운다. 줄 안에 얹으면 각성 줄의 선과 겹친다.
    const top = wide ? 30 : 16;
    const rowHeight = hypRowHeight(top);
    const sceneLeft = scene.margin.left + (frameBox.left - plotBox.left);
    const sceneRight = scene.margin.right + (plotBox.right - frameBox.right);
    // 장면에서 '눕는다'(23시)가 놓인 가로 자리
    const bedX = sceneLeft + (scene.width - scene.margin.left - scene.margin.right) * (night.preHours / (night.preHours + night.inBedHours));
    // 넓은 화면: 눕기 전 구간은 이 그림에서 할 말이 없다. 축을 23시부터 긋고(장면의 23시와 같은 자리),
    // 비는 왼쪽에 '지금까지의 밤'을 적는다. 그림 바로 곁에서 읽힌다.
    const besideRoom = aligned ? bedX - nightView.nowGap : 0;
    const beside = besideRoom >= nightView.nowMinWidth;
    const from = aligned && !beside ? -night.preHours : 0;
    const margin = { top, bottom: 30, left: beside ? bedX : aligned ? sceneLeft : 50, right: aligned ? sceneRight : 12 };
    const fr = WWS.chart.frame(hypPlot, { height: top + rowHeight * hypRows.length + 30, margin });
    const { plot } = fr;
    const x = WWS.chart.scale(from, night.inBedHours, plot.left, plot.right);

    nowList.dataset.place = beside ? "beside" : "below";
    nowList.style.setProperty("--now-top", hypPlot.offsetTop + top - 8 + "px");
    nowList.style.setProperty("--now-w", Math.min(nightView.nowMaxWidth, besideRoom) + "px");
    // 좁은 화면: 장면이 위에 붙어 있다. 눕기 전을 장면과 같이 한 단 어둡게 깔아 두 그림이 한 장으로 읽히게 한다.
    if (aligned && !beside) fr.add("rect", { class: "al-n-pre", x: plot.left, y: plot.top, width: x(0) - plot.left, height: plot.height });
    WWS.chart.axisX(fr, { scale: x, ticks: hourTicks(from, wide ? 1 : 2) });

    // 바꾸기 직전의 밤(가늘고 옅은 계단선)은 설정이 실제로 달라졌을 때만 긋는다.
    const before = ghost.previous;
    const changed = before && (before.settings.drinks !== state.drinks || before.settings.ahead !== state.ahead);
    $("al-hyp-legend-ghost").hidden = !changed;

    // 술 없는 밤의 렘수면이 있던 자리(slots)는 1막의 "방추가 있어야 할 자리"와 같은 문법이다(빈 점선 틀).
    // 빈 틀과 직전 선은 공용 수면 단계 그림이 오늘 밤과 같은 줄 좌표로 함께 그린다.
    const hyp = WWS.chart.hypnogram(fr, {
      segments: tonight.segments, rows: hypRows, x, top, rowHeight, labelX: aligned ? x(0) - 10 : plot.left - 8,
      slots: baselineSegments.filter((segment) => segment.stage === "rem"), slotClass: "al-rem-slot",
      ghost: changed ? before.segments : null, ghostClass: "al-hyp-ghost",
    });

    // 주석: 눌린 렘수면. 술 없는 밤의 렘 구간 가운데 오늘 밤 렘이 거의 겹치지 않는 첫 자리를 가리킨다.
    if (wide) {
      const remNow = tonight.segments.filter((segment) => segment.stage === "rem");
      const lost = baselineSegments.find((slot) => {
        if (slot.stage !== "rem") return false;
        const overlap = remNow.reduce((sum, segment) => sum + Math.max(0, Math.min(segment.to, slot.to) - Math.max(segment.from, slot.from)), 0);
        return overlap < (slot.to - slot.from) * 0.3;
      });
      if (lost) {
        const at = x((lost.from + lost.to) / 2);
        const remY = hyp.rowY("rem") - 4;
        WWS.chart.note(fr, { x: at, y: remY, dx: 18, dy: top - 12 - remY, lines: ["렘수면이 있었을 자리"] });
      }
    }

    const veil = fr.add("rect", { class: "al-veil", y: plot.top - 2, height: plot.height + 2 });
    const now = WWS.chart.nowLine(fr, { grip: true });
    hypParts = { x, plot, veil, now };
    moveNow();
  }

  // '지금'을 옮긴다. 프레임마다 그림을 새로 그리지 않고 세로선과 가림막만 민다.
  const nowList = $("al-now");
  const nowOut = {};
  root.querySelectorAll("[data-now]").forEach((node) => { nowOut[node.dataset.now] = node; });
  function nowText(hour) {
    const at = nowAt(tonight.result, hour);
    return { at, sentence: at.clock + ", 혈중알코올 " + at.bacText + ", " + at.stageText + ". 여기까지 렘수면 " + at.remText + ", 깬 횟수 " + at.woke + "회, 그중 기억에 남는 것 " + at.remembered + "회." };
  }
  function moveNow() {
    const hour = play.time;
    const atEnd = hour >= night.inBedHours;
    [nightParts, hypParts].forEach((parts) => {
      if (!parts) return;
      const px = WWS.clamp(parts.x(hour), parts.plot.left, parts.plot.right);
      parts.now.move(px);
      parts.veil.setAttribute("x", px.toFixed(1));
      parts.veil.setAttribute("width", Math.max(0, parts.plot.right - px + 2).toFixed(1));
    });
    // 장면의 세로선은 아침에 서 있을 때 그림의 오른쪽 테두리처럼 보인다. 그때는 감춘다(그래프의 것은 손잡이라 남긴다).
    if (nightParts) nightParts.now.node.style.display = atEnd ? "none" : "";
    const { at } = nowText(hour);
    nowOut.clock.textContent = at.clock;
    nowOut.bac.textContent = at.bacText;
    nowOut.stage.textContent = at.stageText;
    nowOut.rem.textContent = at.remText;
    nowOut.woke.textContent = at.woke + "회";
    nowOut.remembered.textContent = at.remembered + "회";
  }

  WWS.bindTransport($("al-transport"), play, { format: clockLabel, step: nightView.scrubStep, bigStep: 1 });
  let hypX = null;
  const scrub = WWS.chart.hover(hypPlot, {
    mode: "scrub",
    from: 0,
    to: night.inBedHours,
    start: night.inBedHours,
    step: nightView.scrubStep,
    bigStep: 1,
    toValue: (px) => (hypParts ? hypParts.x.invert(px) : night.inBedHours),
    format: (hour) => nowText(hour).sentence,
    // 손으로 시각을 옮기면 재생은 멈춘다.
    onChange: (hour) => { play.pause(); play.seek(hour); },
  });
  play.on(() => { scrub.set(play.time); moveNow(); });

  function drawTable() {
    const rows = [];
    for (let hour = 0; hour <= night.inBedHours; hour += 1) {
      const at = nowAt(tonight.result, hour);
      rows.push([at.clock, at.bacText, at.stageText, at.remText, at.woke + "회", at.remembered + "회"]);
    }
    WWS.chart.table($("al-table"), {
      caption: (state.drinks > 0 ? aheadLabel(state.ahead) + "에 " + drinksLabel(state.drinks) + "을 마신 밤" : "술을 마시지 않은 밤") + " (매 정시)",
      columns: ["시각", "혈중알코올", { name: "그때의 단계", text: true }, "여기까지 렘수면", "여기까지 깬 횟수", "그중 기억에 남는 것"],
      rows,
      across: true,
    });
  }

  // 장면의 크기는 폭과 화면 높이를 함께 따른다. 둘 중 어느 것이 바뀌어도 두 그림을 함께 다시 그린다(시간축을 맞춰 두었으므로).
  let redrawQueued = 0;
  const redrawNight = () => {
    if (redrawQueued) return;
    redrawQueued = window.requestAnimationFrame(() => { redrawQueued = 0; drawNight(); drawHyp(); });
  };
  // 표를 펼치거나 닫으면 그래프 칸에 남는 높이가 달라진다(hypRowHeight). 그림의 폭은 그대로라 아래 감시에는 걸리지 않는다.
  // 누르는 순간(click)에도 예약해 두는 까닭: toggle은 표가 이미 한 번 그려진 뒤에 온다. 그 한 장면 동안 그래프 칸이
  // 한 쪽보다 길어져, 쪽 넘김(스크롤 스냅)이 화면을 칸의 끝으로 밀어 버린다. click에서 예약하면 표와 그림이 같은 장면에 바뀐다.
  const hypFold = hypPlot.closest("figure").querySelector("details");
  if (hypFold) {
    hypFold.addEventListener("toggle", redrawNight);
    hypFold.querySelector("summary").addEventListener("click", redrawNight);
  }
  if ("ResizeObserver" in window) {
    const watcher = new ResizeObserver(redrawNight);
    watcher.observe(nightFrame);
    watcher.observe(hypPlot);
  } else {
    window.addEventListener("resize", redrawNight);
  }

  // ── 3막: 기억 실험 ──────────────────────────────────────
  // 조절을 따르지 않는 그림이라 한 번만 그린다.
  $("al-memory-rows").replaceChildren(...memoryGroups.map((group) => {
    const nights = [];
    for (let n = 1; n <= 6; n += 1) nights.push(el("span", { class: "al-memory__night" + (n === group.drunkNight ? " is-drunk" : "") }));
    const when = group.drunkNight ? "여섯 밤 가운데 " + group.drunkNight + "번째 밤에 술을 마심" : "여섯 밤 모두 술 없이 잠";
    return el("li", { class: "al-memory__row" }, [
      el("div", { class: "al-memory__group" }, [el("b", { text: group.label }), el("span", { text: group.detail })]),
      el("div", { class: "al-memory__days", role: "img", "aria-label": when }, nights),
      el("div", { class: "al-memory__result" }, [
        el("span", { class: "al-memory__track", "aria-hidden": "true" }, [
          el("span", { class: "al-memory__fill", style: "--v: " + group.retained + "%; --tone: " + (group.drunkNight ? "var(--d-alcohol)" : "var(--d-pressure)") }),
        ]),
        el("span", { class: "al-memory__value num", text: group.retained + "%" }),
        el("q", { class: "al-memory__note", text: group.note }),
      ]),
    ]);
  }));

  // ── 해보기 ──────────────────────────────────────────────
  // 단추마다 상태 '전체'를 정한다(두 조절 + 밤의 시각). 설명 문장이 말한 것이 누른 뒤의 화면에 보여야 한다.
  const tries = {
    sedation: {
      state: { drinks: 4, ahead: 0.5 },
      points: () => [eegTags.slot, $("al-eeg-nums"), ...outs("spindle"), $("al-eeg-status")],
    },
    fragment: {
      state: { drinks: 5, ahead: 0.5 },
      points: () => [...outs("woke"), ...outs("remembered"), $("al-night-status")],
    },
    rem: {
      state: { drinks: 2, ahead: 0.5 },
      points: () => [$("al-rem"), ...Array.from(outs("rem")).filter((node) => node.closest(".strip"))],
    },
  };
  const tryButtons = root.querySelectorAll("[data-try]");
  tryButtons.forEach((button) => {
    const entry = tries[button.dataset.try];
    WWS.bindTry(button, {
      apply() {
        play.pause();
        play.seek(night.inBedHours);
        commit(entry.state);
      },
      points: entry.points,
    });
  });

  // ── 다시 그리기 ─────────────────────────────────────────
  const remFill = $("al-rem-fill");
  const remPrev = $("al-rem-prev");
  function render() {
    const { summary, eeg } = tonight;
    const before = ghost.previous;

    // 조절 띠. 0잔이면 마신 시각은 뜻이 없다. 자리는 그대로 두고 값 자리에 까닭을 적는다(값은 기억해 둔다).
    drinksSlider.set(state.drinks);
    aheadSlider.set(state.ahead);
    if (state.drinks > 0) aheadSlider.enable(); else aheadSlider.disable("마신 술 없음");
    WWS.pressed([soberButton], () => state.drinks === 0);
    WWS.pressed(tryButtons, (button) => WWS.sameState(state, tries[button.dataset.try].state));

    // 1막
    ["delta", "spindle", "theta"].forEach((name) => {
      setOut(name, eeg[name] + "%").forEach((node) => { if (before && node.closest(".al-eeg__nums")) WWS.flash(node.parentElement, "is-changed"); });
      WWS.showDelta(deltas(name), before ? { from: before.eeg[name], to: eeg[name], unit: "%p", fromText: before.eeg[name] + "%", toText: eeg[name] + "%" } : null);
    });
    $("al-eeg-desc").textContent = state.drinks > 0 ? "느린 파도만 남는다" : "";
    eegTags.slot.dataset.shown = String(eeg.slotGone);
    if (say("eeg-main", eeg.verdict)) WWS.flash($("al-eeg-status"), "is-fresh");
    eegCanvas.setAttribute("aria-label",
      "뇌파 세 줄. 각성은 빠르고 작은 파형, 자연스러운 잠은 느린 파도 위에 수면방추가 얹힌 파형입니다. 알코올 진정(" + drinksLabel(state.drinks) +
      ")은 느린 파도 " + eeg.delta + "%, 수면방추 " + eeg.spindle + "%, 5.5Hz 세타 " + eeg.theta + "%입니다." + (eeg.slotGone ? " 방추가 있어야 할 자리가 비어 있습니다." : ""));
    paintEeg();

    // 2막
    setOut("woke", String(summary.woke));
    setOut("remembered", String(summary.remembered));
    setOut("rem", summary.rem);
    setOut("rem-pct", summary.pct);
    setOut("sol", summary.sol);
    setOut("tst", summary.tst);
    setOut("n3", summary.n3);
    remFill.style.setProperty("--v", summary.bar + "%");
    if (before && before.summary.bar !== summary.bar) { remPrev.style.setProperty("--prev", before.summary.bar + "%"); remPrev.classList.add("is-shown"); }
    else remPrev.classList.remove("is-shown");
    const count = (name) => WWS.showDelta(deltas(name), before ? { from: before.summary[name], to: summary[name], unit: "번", fromText: before.summary[name] + "번", toText: summary[name] + "번" } : null);
    count("woke");
    count("remembered");
    WWS.showDelta(deltas("rem"), before ? { from: before.summary.remMinutes, to: summary.remMinutes, unit: "분", fromText: before.summary.rem, toText: summary.rem } : null);
    const fresh = say("night-main", summary.verdict);
    if (say("night-hint", summary.status) || fresh) WWS.flash($("al-night-status"), "is-fresh");

    drawNight();
    drawHyp();
    drawTable();
  }

  // 검증 스크립트가 화면의 속사정을 읽는 창(화면을 바꾸지는 못한다).
  window.WWS_ALCOHOL.peek = () => ({ drinks: state.drinks, ahead: state.ahead, playTime: play.time, playing: play.playing, eegTime, flowing: flow.running });

  render();
  syncFlow();
})();
