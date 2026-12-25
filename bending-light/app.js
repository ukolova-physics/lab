// Демонстрация «Преломление света»: лазер, две среды, отражение и преломление на границе
(function () {
  "use strict";

  const C_KMS = 299792.458; // скорость света в вакууме, км/с
  const MAX_ANGLE = 89; // предельный угол падения, °
  const MIN_I = 1e-4; // более слабые лучи не рисуем
  const FRONT_SPEED = 480; // скорость фронта при включении лазера, px/с в вакууме
  const WAVE_SPEED = 70; // скорость волновых фронтов в режиме «Волны», px/с в вакууме
  const LAMBDA_D = 589.3; // нм, жёлтая линия натрия: для неё задаётся n на ползунке
  const DISPERSION_BOOST = 10; // во сколько раз усиливается дисперсия по переключателю
  const WHITE_NM = Array.from({ length: 31 }, (_, i) => 400 + i * 10); // спектр белого света
  const FAN_GAIN = 5; // «пересвет» лучей веера, чтобы разошедшиеся цвета были видны

  // n — показатель преломления для 589 нм; B — коэффициент формулы Коши (мкм²) по табличным n
  const PRESETS = [
    { name: "Воздух", n: 1.0, B: 0 },
    { name: "Вода", n: 1.33, B: 0.003 },
    { name: "Стекло", n: 1.5, B: 0.0042 },
    { name: "Алмаз", n: 2.42, B: 0.0133 },
  ];

  const DEFAULTS = {
    laserOn: true,
    angle: 45, // угол падения, °
    sideX: -1, // лазер слева (−1) или справа (+1) от нормали
    sideY: -1, // лазер в верхней (−1) или нижней (+1) среде
    wavelength: 650, // нм
    whiteLight: false,
    boost: false, // дисперсия усилена в DISPERSION_BOOST раз
    nTop: 1.0,
    nBottom: 1.33,
    mode: "ray",
    probe: null, // положение датчика скорости в долях ширины и высоты сцены
  };

  const state = { ...DEFAULTS };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Физика ---------- */

  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // Закон Снеллиуса n₁·sin θ₁ = n₂·sin θ₂; null — полное внутреннее отражение
  function snell(n1, n2, theta1) {
    const s = (n1 / n2) * Math.sin(theta1);
    return s > 1 ? null : Math.asin(s);
  }

  // Формулы Френеля для неполяризованного света: доли отражённой и прошедшей энергии
  function fresnel(n1, n2, theta1) {
    const theta2 = snell(n1, n2, theta1);
    if (theta2 === null) return { R: 1, T: 0 };
    const ci = Math.cos(theta1);
    const ct = Math.cos(theta2);
    const rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct);
    const rp = (n1 * ct - n2 * ci) / (n1 * ct + n2 * ci);
    const R = (rs * rs + rp * rp) / 2;
    return { R, T: 1 - R };
  }

  // Примерный цвет видимого света по длине волны (по алгоритму Дэна Брутона)
  function wavelengthToRGB(nm) {
    let r = 0;
    let g = 0;
    let b = 0;
    if (nm < 440) {
      r = (440 - nm) / 60;
      b = 1;
    } else if (nm < 490) {
      g = (nm - 440) / 50;
      b = 1;
    } else if (nm < 510) {
      g = 1;
      b = (510 - nm) / 20;
    } else if (nm < 580) {
      r = (nm - 510) / 70;
      g = 1;
    } else if (nm < 645) {
      r = 1;
      g = (645 - nm) / 65;
    } else {
      r = 1;
    }
    // к краям спектра глаз видит хуже; на тёмном фоне не опускаемся ниже половины яркости
    const f = nm < 420 ? 0.5 + (0.5 * (nm - 380)) / 40 : 1;
    const c = (v) => Math.round(255 * Math.pow(v * f, 0.8));
    return [c(r), c(g), c(b)];
  }

  const findPreset = (n) => PRESETS.find((p) => Math.abs(p.n - n) < 0.005);

  // Дисперсия по формуле Коши n(λ) = A + B/λ²; ползунок задаёт n для 589 нм.
  // У своей среды B пропорционален n − 1: так получается близко к воде, стеклу и алмазу.
  function refractiveIndex(nD, nm) {
    const preset = findPreset(nD);
    const B = preset ? preset.B : 0.0082 * (nD - 1);
    const boost = state.boost ? DISPERSION_BOOST : 1;
    const invSq = (x) => 1e6 / (x * x); // 1/λ², мкм⁻²
    return Math.max(1, nD + boost * B * (invSq(nm) - invSq(LAMBDA_D)));
  }

  // Цвета лучей белого света: в сумме дают ровно белый (255, 255, 255)
  const WHITE_PALETTE = (() => {
    const colors = WHITE_NM.map(wavelengthToRGB);
    const sums = [0, 1, 2].map((ch) => colors.reduce((s, c) => s + c[ch], 0));
    return colors.map((c) => c.map((v, ch) => (v * 255) / sums[ch]));
  })();

  const laserRGB = () => (state.whiteLight ? [255, 255, 255] : wavelengthToRGB(state.wavelength));

  /* ---------- Геометрия ---------- */

  // Расстояние от точки o вдоль единичного направления d до края сцены
  function rayToEdge(o, d, w, h) {
    const tx = d.x > 1e-9 ? (w - o.x) / d.x : d.x < -1e-9 ? -o.x / d.x : Infinity;
    const ty = d.y > 1e-9 ? (h - o.y) / d.y : d.y < -1e-9 ? -o.y / d.y : Infinity;
    return Math.max(0, Math.min(tx, ty));
  }

  function distToSegment(p, a, b) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    const t = len2 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / len2, 0, 1) : 0;
    return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
  }

  const pointAt = (seg, s) => ({ x: seg.a.x + seg.dir.x * s, y: seg.a.y + seg.dir.y * s });

  /* ---------- Форматирование ---------- */

  const fmt = (x, digits) => x.toFixed(digits).replace(".", ",");
  const fmtDeg = (rad) => fmt(toDeg(rad), 1) + "°";
  const fmtPct = (x) => fmt(x * 100, 1) + " %";
  const fmtKms = (n) => Math.round(C_KMS / n).toLocaleString("ru-RU") + " км/с";
  const rgba = (rgb, a) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp(a, 0, 1).toFixed(3)})`;

  function mediumTint(n) {
    const t = clamp((n - 1) / 1.5, 0, 1);
    return `rgba(92, 98, 214, ${(0.62 * Math.pow(t, 0.85)).toFixed(3)})`;
  }

  function mediumName(n) {
    const preset = findPreset(n);
    return preset ? preset.name : "Своя среда";
  }

  /* ---------- Сцена ---------- */

  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const canvas = $("scene");
  const ctx = canvas.getContext("2d");
  const stageInfo = stage.querySelector(".stage__info");

  let W = 0;
  let H = 0;
  let dpr = 1;
  let O = { x: 0, y: 0 }; // точка падения
  let R = 0; // расстояние от лазера до точки падения
  let ui = 1; // масштаб приборов на сцене
  let pui = 1; // масштаб измерителя скорости: на телефоне не мельче 0,9, иначе цифры не прочитать

  let dirty = true;
  let wasGrowing = false;
  let onTime = performance.now();
  let waveTime = 0;
  let lastFrame = performance.now();

  function layout() {
    const rect = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = rect.width;
    H = rect.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    O = { x: W / 2, y: H / 2 };
    ui = clamp(Math.min(W, H) / 640, 0.6, 1.15);
    pui = Math.max(ui, 0.9);
    // лазер целиком помещается на сцене при любом угле
    R = Math.max(70, Math.min(W, H) / 2 - 132 * ui - 10);
    dirty = true;
  }

  // Единичный вектор от точки падения к лазеру
  function laserDir() {
    const a = toRad(state.angle);
    return { x: state.sideX * Math.sin(a), y: state.sideY * Math.cos(a) };
  }

  // Ход лучей для одной длины волны
  function computeOptics(nm = state.wavelength) {
    const v = laserDir();
    const L = { x: O.x + v.x * R, y: O.y + v.y * R };
    const inTop = state.sideY < 0;
    const n1 = refractiveIndex(inTop ? state.nTop : state.nBottom, nm);
    const n2 = refractiveIndex(inTop ? state.nBottom : state.nTop, nm);
    const theta1 = toRad(state.angle);
    const theta2 = snell(n1, n2, theta1);
    const { R: Rf, T: Tf } = fresnel(n1, n2, theta1);

    const d = { x: -v.x, y: -v.y }; // направление падающего луча
    const refl = { x: d.x, y: -d.y };
    const refr = theta2 === null ? null : { x: Math.sign(d.x) * Math.sin(theta2), y: Math.sign(d.y) * Math.cos(theta2) };

    const m1 = inTop ? "top" : "bottom";
    const m2 = inTop ? "bottom" : "top";
    // phase0 — оптический путь (n·s) от лазера до начала отрезка
    const segs = [
      { kind: "incident", a: L, dir: d, len: R, n: n1, I: 1, phase0: 0, medium: m1 },
      { kind: "reflected", a: O, dir: refl, len: rayToEdge(O, refl, W, H), n: n1, I: Rf, phase0: n1 * R, medium: m1 },
    ];
    if (refr) {
      segs.push({ kind: "refracted", a: O, dir: refr, len: rayToEdge(O, refr, W, H), n: n2, I: Tf, phase0: n1 * R, medium: m2 });
    }

    return { nm, v, L, d, refl, refr, n1, n2, theta1, theta2, Rf, Tf, segs };
  }

  // Лазер даёт одну длину волны; белый свет — набор длин волн по всему спектру.
  // main — луч, по которому рисуются лазер и углы α, β (для белого света — 589 нм).
  function computeScene() {
    if (!state.whiteLight) {
      const main = computeOptics(state.wavelength);
      return { white: false, main, rays: [main] };
    }
    return { white: true, main: computeOptics(LAMBDA_D), rays: WHITE_NM.map((nm) => computeOptics(nm)) };
  }

  // Отрезки для рисования и измерений. У белого света падающий и отражённый лучи общие
  // (отражённый окрашен смесью цветов, в которой каждая длина волны взята с её долей R),
  // а преломлённый раскладывается в веер.
  function beamSegments(scene) {
    if (!scene.white) {
      const rgb = wavelengthToRGB(scene.main.nm);
      return scene.main.segs.map((seg) => ({ seg, rgb, fan: false }));
    }
    const [incident, reflected] = scene.main.segs;
    const mix = [0, 0, 0];
    let sumR = 0;
    scene.rays.forEach((o, i) => {
      sumR += o.Rf;
      WHITE_PALETTE[i].forEach((v, ch) => (mix[ch] += v * o.Rf));
    });
    const peak = Math.max(...mix) || 1;
    const beams = [
      { seg: incident, rgb: [255, 255, 255], fan: false },
      { seg: { ...reflected, I: sumR / scene.rays.length }, rgb: mix.map((v) => Math.round((v / peak) * 255)), fan: false },
    ];
    scene.rays.forEach((o, i) => {
      if (o.segs[2]) beams.push({ seg: o.segs[2], rgb: WHITE_PALETTE[i].map((v) => Math.min(255, Math.round(v * FAN_GAIN))), fan: true });
    });
    return beams;
  }

  // Оптический путь, который успел пройти свет после включения лазера
  function frontPath(now) {
    if (!state.laserOn) return -1;
    if (reduceMotion) return Infinity;
    return ((now - onTime) / 1000) * FRONT_SPEED * ui;
  }

  const visibleLen = (seg, front) => clamp((front - seg.phase0) / seg.n, 0, seg.len);
  const beamAlpha = (I) => Math.max(0.12, Math.sqrt(I));

  /* ---------- Рисование ---------- */

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function strokeLine(a, b) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  function clipMedium(medium) {
    ctx.beginPath();
    if (medium === "top") ctx.rect(0, 0, W, O.y);
    else ctx.rect(0, O.y, W, H - O.y);
    ctx.clip();
  }

  function drawMedia() {
    ctx.fillStyle = mediumTint(state.nTop);
    ctx.fillRect(0, 0, W, O.y);
    ctx.fillStyle = mediumTint(state.nBottom);
    ctx.fillRect(0, O.y, W, H - O.y);

    // миллиметровка, привязанная к точке падения
    const g = 40 * ui;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = O.x % g; x < W; x += g) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, H);
    }
    for (let y = O.y % g; y < H; y += g) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(W, Math.round(y) + 0.5);
    }
    ctx.stroke();

    // граница сред
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.lineWidth = 1.5;
    strokeLine({ x: 0, y: O.y }, { x: W, y: O.y });

    const fs = Math.max(11, 13 * ui);
    const label = (n, y) => {
      ctx.font = `700 ${fs}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      const name = mediumName(n);
      ctx.fillText(name, 16, y);
      const w = ctx.measureText(name + "  ").width;
      ctx.font = `600 ${fs}px "JetBrains Mono", monospace`;
      ctx.fillStyle = "rgba(185, 185, 200, 0.85)";
      ctx.fillText(`n = ${fmt(n, 2)}`, 16 + w, y);
    };
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    label(state.nTop, 16 + fs);
    label(state.nBottom, H - 16);
  }

  function drawNormal() {
    const len = Math.min(O.y - 8, H - O.y - 8, R + 40 * ui);
    ctx.save();
    ctx.setLineDash([7 * ui, 6 * ui]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
    ctx.lineWidth = 1.5;
    strokeLine({ x: O.x, y: O.y - len }, { x: O.x, y: O.y + len });
    ctx.restore();
  }

  // fan — луч веера белого света: тусклый сам по себе, ярким становится в сумме с соседями
  function drawRay(seg, s0, s1, rgb, alpha, fan) {
    const a = pointAt(seg, s0);
    const b = pointAt(seg, s1);
    ctx.lineCap = "butt";
    ctx.strokeStyle = rgba(rgb, alpha * (fan ? 0.06 : 0.22));
    ctx.lineWidth = 12 * ui;
    strokeLine(a, b);
    ctx.strokeStyle = rgba(rgb, alpha);
    ctx.lineWidth = 3.2 * ui;
    strokeLine(a, b);
    if (fan) return;
    // светлая сердцевина луча
    const core = rgb.map((c) => Math.round(c + (255 - c) * 0.55));
    ctx.strokeStyle = rgba(core, alpha * 0.7);
    ctx.lineWidth = 1.1 * ui;
    strokeLine(a, b);
  }

  // Полоса с бегущими волновыми фронтами: шаг λ/n, скорость c/n, фаза непрерывна на границе
  function drawWave(seg, s0, s1, rgb, alpha) {
    const total = s1 - s0;
    if (total <= 0) return;
    const a = pointAt(seg, s0);
    const b = pointAt(seg, s1);
    const lambda = (state.wavelength / 650) * 38 * ui;
    const stops = Math.min(2400, Math.ceil(total / (lambda / seg.n / 8)));
    const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    for (let i = 0; i <= stops; i++) {
      const s = s0 + (total * i) / stops;
      const phase = (2 * Math.PI * (seg.phase0 + seg.n * s - WAVE_SPEED * ui * waveTime)) / lambda;
      const crest = Math.pow(0.5 + 0.5 * Math.cos(phase), 2);
      grad.addColorStop(i / stops, rgba(rgb, alpha * (0.1 + 0.9 * crest)));
    }
    ctx.lineCap = "butt";
    ctx.strokeStyle = rgba(rgb, alpha * 0.08);
    ctx.lineWidth = 34 * ui;
    strokeLine(a, b);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 20 * ui;
    strokeLine(a, b);
  }

  function drawBeams(scene, beams, front) {
    const wave = state.mode === "wave" && !scene.white;
    const ext = 10 * ui; // запас у границы, лишнее срезает клип среды
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const { seg, rgb, fan } of beams) {
      if (seg.I < MIN_I) continue;
      const vis = visibleLen(seg, front);
      if (vis <= 0) continue;
      const full = vis >= seg.len - 0.01;
      const alpha = fan ? Math.sqrt(seg.I) : beamAlpha(seg.I);
      const s0 = seg.kind === "incident" ? 0 : -ext;
      const s1 = seg.kind === "incident" && full ? seg.len + ext : vis;

      ctx.save();
      clipMedium(seg.medium);
      if (wave) drawWave(seg, s0, s1, rgb, alpha);
      else drawRay(seg, s0, s1, rgb, alpha, fan);

      if (!full && !fan) {
        // светящийся фронт, пока луч распространяется
        const tip = pointAt(seg, vis);
        const r = 16 * ui;
        const glow = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, r);
        glow.addColorStop(0, `rgba(255, 255, 255, ${(0.9 * alpha).toFixed(3)})`);
        glow.addColorStop(0.35, rgba(rgb, 0.6 * alpha));
        glow.addColorStop(1, rgba(rgb, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(tip.x - r, tip.y - r, r * 2, r * 2);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // Подпись угла: греческая буква курсивом с засечками (как в формулах) и значение моноширинным
  function angleLabelParts(symbol, value) {
    const fs = Math.max(11, 13 * ui);
    const sym = { text: symbol, font: `italic 700 ${(fs * 1.3).toFixed(1)}px "Times New Roman", Times, Georgia, serif` };
    const val = { text: ` = ${value}`, font: `600 ${fs}px "JetBrains Mono", monospace` };
    ctx.font = sym.font;
    sym.w = ctx.measureText(sym.text).width;
    ctx.font = val.font;
    val.w = ctx.measureText(val.text).width;
    return { fs, sym, val, w: sym.w + val.w + 14 * ui };
  }

  function angleLabel(x, y, label) {
    const { fs, sym, val, w } = label;
    const h = fs + 11 * ui;
    roundRect(x - w / 2, y - h / 2, w, h, 7 * ui);
    ctx.fillStyle = "rgba(10, 10, 16, 0.82)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#fff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const left = x - w / 2 + 7 * ui;
    ctx.font = sym.font;
    ctx.fillText(sym.text, left, y);
    ctx.font = val.font;
    ctx.fillText(val.text, left + sym.w, y + 0.5);
  }

  // Дуга между нормалью и лучом с подписью угла; side — по какую сторону от нормали подпись
  function angleArc(from, to, r, symbol, value, side) {
    let diff = to - from;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 1.4 * ui;
    ctx.beginPath();
    ctx.arc(O.x, O.y, r, from, from + diff, diff < 0);
    ctx.stroke();

    // подпись по биссектрисе дуги, но не ближе к нормали, чем половина её ширины
    const mid = from + diff / 2;
    const rl = r + 30 * ui;
    let x = O.x + Math.cos(mid) * rl;
    const y = O.y + Math.sin(mid) * rl;
    const label = angleLabelParts(symbol, value);
    const minDx = label.w / 2 + 8 * ui;
    if (Math.abs(x - O.x) < minDx) x = O.x + side * minDx;
    angleLabel(x, y, label);
  }

  // α — угол падения, β — угол отражения, γ — угол преломления
  function drawAngles(scene, front) {
    const opt = scene.main;
    const r = 62 * ui;
    const normalIn = state.sideY * (Math.PI / 2); // нормаль в сторону лазера
    const normalOut = -normalIn;
    const side = state.sideX || -1;

    angleArc(normalIn, Math.atan2(opt.v.y, opt.v.x), r, "α", fmtDeg(opt.theta1), side);

    const reflected = opt.segs[1];
    if (reflected.I >= MIN_I && visibleLen(reflected, front) > 0) {
      angleArc(normalIn, Math.atan2(opt.refl.y, opt.refl.x), r, "β", fmtDeg(opt.theta1), -side);
    }

    // у белого света γ свой для каждой длины волны — показываем диапазон от красного до фиолетового
    const gammas = scene.rays
      .filter((o) => o.segs[2] && o.segs[2].I >= MIN_I && visibleLen(o.segs[2], front) > 0)
      .map((o) => o.theta2);
    if (!gammas.length) return;
    const lo = Math.min(...gammas);
    const hi = Math.max(...gammas);
    const mid = (lo + hi) / 2;
    const dir = Math.atan2(Math.sign(opt.d.y) * Math.cos(mid), Math.sign(opt.d.x) * Math.sin(mid));
    const value = toDeg(hi - lo) < 0.05 ? fmtDeg(mid) : `${fmt(toDeg(lo), 1)}–${fmtDeg(hi)}`;
    angleArc(normalOut, dir, r * 0.9, "γ", value, -side);
  }

  // Поворот лазера: луч выходит из точки (0, 0) локальных координат в сторону +x
  function laserFrame(opt) {
    const ang = Math.atan2(opt.d.y, opt.d.x);
    return { ang, flip: Math.cos(ang) < 0 ? -1 : 1 };
  }

  function drawLaser(opt) {
    const { ang, flip } = laserFrame(opt);
    ctx.save();
    ctx.translate(opt.L.x, opt.L.y);
    ctx.rotate(ang);
    ctx.scale(ui, ui * flip); // блик корпуса всегда сверху

    // задняя крышка
    roundRect(-128, -17, 12, 34, 3);
    ctx.fillStyle = "#22242b";
    ctx.fill();

    // корпус
    const metal = ctx.createLinearGradient(0, -22, 0, 22);
    metal.addColorStop(0, "#2a2d36");
    metal.addColorStop(0.28, "#b3b9c6");
    metal.addColorStop(0.5, "#727885");
    metal.addColorStop(1, "#1b1d24");
    roundRect(-120, -22, 100, 44, 9);
    ctx.fillStyle = metal;
    ctx.fill();
    ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#57b86e";
    ctx.fillRect(-36, -22, 5, 44);
    ctx.fillStyle = "#d14b8f";
    ctx.fillRect(-111, -22, 3, 44);

    // насадка
    const nozzle = ctx.createLinearGradient(0, -13, 0, 13);
    nozzle.addColorStop(0, "#1c1e24");
    nozzle.addColorStop(0.35, "#7d8390");
    nozzle.addColorStop(1, "#15171c");
    roundRect(-22, -13, 22, 26, 4);
    ctx.fillStyle = nozzle;
    ctx.fill();
    ctx.stroke();

    // выходное окно
    const rgb = laserRGB();
    if (state.laserOn) {
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
      glow.addColorStop(0, rgba(rgb, 0.8));
      glow.addColorStop(1, rgba(rgb, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(-16, -16, 32, 32);
    }
    ctx.fillStyle = state.laserOn ? rgba(rgb, 1) : "#0c0c10";
    ctx.fillRect(-3, -5, 3, 10);

    // кнопка питания
    ctx.beginPath();
    ctx.arc(-74, 0, 16, 0, Math.PI * 2);
    ctx.fillStyle = "#15161b";
    ctx.fill();
    if (state.laserOn) {
      const halo = ctx.createRadialGradient(-74, 0, 8, -74, 0, 26);
      halo.addColorStop(0, "rgba(255, 60, 60, 0.45)");
      halo.addColorStop(1, "rgba(255, 60, 60, 0)");
      ctx.fillStyle = halo;
      ctx.fillRect(-100, -26, 52, 52);
    }
    const btn = ctx.createRadialGradient(-77, -4, 1, -74, 0, 12);
    if (state.laserOn) {
      btn.addColorStop(0, "#ffb8b8");
      btn.addColorStop(0.45, "#ff2d2d");
      btn.addColorStop(1, "#9b0000");
    } else {
      btn.addColorStop(0, "#9c5252");
      btn.addColorStop(0.5, "#5a1616");
      btn.addColorStop(1, "#2b0909");
    }
    ctx.beginPath();
    ctx.arc(-74, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = btn;
    ctx.fill();

    ctx.restore();
  }

  // Что под курсором на лазере: "button", "body" или null
  function hitLaser(p, opt) {
    const { ang } = laserFrame(opt);
    const dx = p.x - opt.L.x;
    const dy = p.y - opt.L.y;
    const lx = (dx * Math.cos(ang) + dy * Math.sin(ang)) / ui;
    const ly = (-dx * Math.sin(ang) + dy * Math.cos(ang)) / ui;
    if (Math.hypot(lx + 74, ly) <= 17) return "button";
    if (lx >= -130 && lx <= 4 && Math.abs(ly) <= 25) return "body";
    return null;
  }

  /* ---------- Измеритель скорости ---------- */

  const PROBE = { bx: 16, by: 8, bw: 168, bh: 72 }; // отступ и размер корпуса от датчика, в единицах pui
  let probeSide = { x: 1, y: 1 }; // в какой четверти от датчика стоит корпус

  function clampProbe(S) {
    const m = 14 * ui;
    return { x: clamp(S.x, m, W - m), y: clamp(S.y, m, H - m) };
  }

  const QUADS = [{ x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 }];

  // Прямоугольник корпуса в локальных координатах датчика (единицы pui)
  function probeBodyRect(q = probeSide) {
    const { bx, by, bw, bh } = PROBE;
    return { x: q.x > 0 ? bx : -(bx + bw), y: q.y > 0 ? by : -(by + bh), w: bw, h: bh };
  }

  function overlapArea(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }

  const circleHitsRect = (c, r) =>
    Math.hypot(c.x - clamp(c.x, r.x, r.x + r.w), c.y - clamp(c.y, r.y, r.y + r.h)) < c.r;

  // Что корпус не должен закрывать: лазер (цепочка кругов вдоль корпуса) и плашку с подписями углов
  function probeObstacles(opt) {
    const { ang } = laserFrame(opt);
    const circles = [];
    for (let lx = -125; lx <= 0; lx += 25) {
      circles.push({ x: opt.L.x + Math.cos(ang) * lx * ui, y: opt.L.y + Math.sin(ang) * lx * ui, r: 26 * ui });
    }
    const s = stage.getBoundingClientRect();
    const i = stageInfo.getBoundingClientRect();
    return { circles, rects: [{ x: i.left - s.left, y: i.top - s.top, w: i.width, h: i.height }] };
  }

  // Штраф за четверть q: корпус не влез на сцену, закрыл стрелку, лазер или плашку, лёг на луч позади датчика
  function bodyPenalty(S, q, dir, obstacles) {
    const b = probeBodyRect(q);
    const r = { x: S.x + b.x * pui, y: S.y + b.y * pui, w: b.w * pui, h: b.h * pui };
    const inQuad = (vx, vy) => Math.sign(vx) === q.x && Math.sign(vy) === q.y;
    let penalty = 0;
    if (r.x < 4 || r.y < 4 || r.x + r.w > W - 4 || r.y + r.h > H - 4) penalty += 1e6;
    if (dir && inQuad(dir.x, dir.y)) penalty += 1e5;
    for (const o of obstacles.rects) {
      const a = overlapArea(r, o);
      if (a > 0) penalty += 1e4 + a;
    }
    if (obstacles.circles.some((c) => circleHitsRect(c, r))) penalty += 1e4;
    if (dir && inQuad(-dir.x, -dir.y)) penalty += 1e3;
    return penalty;
  }

  // Лучшая четверть для корпуса; текущая чуть в приоритете, чтобы корпус не прыгал без причины
  function bestProbeSide(S, dir, obstacles) {
    let side = probeSide;
    let penalty = bodyPenalty(S, probeSide, dir, obstacles) - 1;
    for (const q of QUADS) {
      const p = bodyPenalty(S, q, dir, obstacles);
      if (p < penalty) {
        penalty = p;
        side = q;
      }
    }
    return { side, penalty };
  }

  function placeProbeBody(S, reading, opt) {
    probeSide = bestProbeSide(S, reading && reading.dir, probeObstacles(opt)).side;
  }

  // Пока прибор не двигали — на отражённом луче при исходном положении лазера, как на эталонном рисунке.
  // На тесной сцене (телефон) — дальше от точки падения, где корпусу хватает места.
  function defaultProbePos() {
    const a = toRad(DEFAULTS.angle);
    const dir = { x: -DEFAULTS.sideX * Math.sin(a), y: DEFAULTS.sideY * Math.cos(a) };
    const laser = { L: { x: O.x - dir.x * R, y: O.y + dir.y * R }, d: { x: dir.x, y: -dir.y } };
    const obstacles = probeObstacles(laser);
    let first = null;
    for (const k of [0.9, 1.2, 1.5, 1.8]) {
      const S = clampProbe({ x: O.x + dir.x * R * k, y: O.y + dir.y * R * k });
      first = first || S;
      if (bestProbeSide(S, dir, obstacles).penalty < 1e3) return S;
    }
    return first;
  }

  function probePos() {
    if (!state.probe) return defaultProbePos();
    return clampProbe({ x: state.probe.fx * W, y: state.probe.fy * H });
  }

  function probeReading(beams, front, S) {
    if (!state.laserOn) return null;
    const medium = S.y < O.y ? "top" : "bottom";
    const tol = (state.mode === "wave" ? 14 : 10) * ui;
    let best = null;
    let bestDist = tol;
    for (const { seg } of beams) {
      if (seg.medium !== medium || seg.I < MIN_I) continue;
      const vis = visibleLen(seg, front);
      if (vis <= 0) continue;
      const dist = distToSegment(S, seg.a, pointAt(seg, vis));
      if (dist < bestDist) {
        bestDist = dist;
        best = seg;
      }
    }
    return best && { v: 1 / best.n, n: best.n, dir: best.dir };
  }

  function hitProbe(p) {
    const S = probePos();
    const lx = (p.x - S.x) / pui;
    const ly = (p.y - S.y) / pui;
    if (Math.hypot(lx, ly) <= 15) return true;
    const b = probeBodyRect();
    return lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h;
  }

  function drawProbe(S, reading) {
    const { x: bx, y: by, w: bw, h: bh } = probeBodyRect();
    const sx = probeSide.x;
    const sy = probeSide.y;
    ctx.save();
    ctx.translate(S.x, S.y);
    ctx.scale(pui, pui);

    // вектор скорости: длина пропорциональна v
    if (reading) {
      const len = 96 * reading.v;
      const head = 16;
      const d = reading.dir;
      const nx = -d.y;
      const ny = d.x;
      const tip = { x: d.x * len, y: d.y * len };
      const base = { x: d.x * (len - head), y: d.y * (len - head) };
      ctx.strokeStyle = "rgba(87, 184, 110, 0.95)";
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      strokeLine({ x: 0, y: 0 }, base);
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(base.x + nx * 10, base.y + ny * 10);
      ctx.lineTo(base.x - nx * 10, base.y - ny * 10);
      ctx.closePath();
      ctx.fillStyle = "rgba(87, 184, 110, 0.95)";
      ctx.fill();
    }

    // датчик
    ctx.lineCap = "butt";
    ctx.strokeStyle = "rgba(87, 184, 110, 0.8)";
    ctx.lineWidth = 1.5;
    // перемычка к ближнему к датчику углу корпуса
    strokeLine({ x: 6 * sx, y: 5 * sy }, { x: sx * (PROBE.bx + 6), y: sy * (PROBE.by + 6) });
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(87, 184, 110, 0.18)";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#57b86e";
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.lineTo(-4, 0);
    ctx.moveTo(4, 0);
    ctx.lineTo(14, 0);
    ctx.moveTo(0, -14);
    ctx.lineTo(0, -4);
    ctx.moveTo(0, 4);
    ctx.lineTo(0, 14);
    ctx.stroke();

    // корпус
    roundRect(bx, by, bw, bh, 14);
    ctx.fillStyle = "rgba(16, 16, 22, 0.94)";
    ctx.fill();
    ctx.strokeStyle = "#57b86e";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    roundRect(bx + 10, by + 9, bw - 20, 34, 8);
    ctx.fillStyle = "#060609";
    ctx.fill();
    ctx.strokeStyle = "rgba(87, 184, 110, 0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.font = '700 20px "JetBrains Mono", monospace';
    ctx.fillStyle = reading ? "#fff" : "rgba(255, 255, 255, 0.4)";
    ctx.fillText(reading ? `${fmt(reading.v, 2)} c` : "— c", bx + bw / 2, by + 27);

    ctx.textAlign = "left";
    ctx.font = "800 10px Inter, system-ui, sans-serif";
    ctx.fillStyle = "#57b86e";
    ctx.fillText("СКОРОСТЬ", bx + 12, by + bh - 14);
    ctx.textAlign = "right";
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = "rgba(185, 185, 200, 0.9)";
    ctx.fillText(reading ? fmtKms(reading.n) : "нет луча", bx + bw - 12, by + bh - 14);

    ctx.restore();
  }

  function render(scene, beams, front) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawMedia();
    drawNormal();
    if (state.laserOn) {
      drawBeams(scene, beams, front);
      drawAngles(scene, front);
    }
    drawLaser(scene.main);
    const S = probePos();
    const reading = probeReading(beams, front, S);
    placeProbeBody(S, reading, scene.main);
    drawProbe(S, reading);
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    const front = frontPath(now);
    const waving = state.mode === "wave" && !state.whiteLight && state.laserOn;
    if (waving) waveTime += dt;

    const scene = computeScene();
    const beams = beamSegments(scene);
    const growing = state.laserOn && beams.some(({ seg }) => seg.I >= MIN_I && front < seg.phase0 + seg.n * seg.len);

    if (dirty || waving || growing || wasGrowing) {
      render(scene, beams, front);
      dirty = false;
    }
    wasGrowing = growing;
    requestAnimationFrame(frame);
  }

  /* ---------- Панель управления ---------- */

  const dom = {
    wavelength: $("wavelength"),
    wavelengthValue: $("wavelengthValue"),
    wavelengthSwatch: $("wavelengthSwatch"),
    whiteLight: $("whiteLight"),
    boost: $("boost"),
    boostBadge: $("boostBadge"),
    mode: [...document.querySelectorAll('input[name="mode"]')],
    swap: $("swap"),
    hint: $("hint"),
    tirBadge: $("tirBadge"),
    rRT: $("rRT"),
    rtBarR: $("rtBarR"),
  };

  const media = ["top", "bottom"].map((key) => {
    const root = document.querySelector(`[data-medium="${key}"]`);
    const prop = key === "top" ? "nTop" : "nBottom";
    const chips = PRESETS.map((preset) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = preset.name;
      chip.title = `n = ${fmt(preset.n, 2)}`;
      chip.addEventListener("click", () => {
        state[prop] = preset.n;
        changed();
      });
      root.querySelector(".chips").append(chip);
      return { chip, preset };
    });
    const range = root.querySelector(".n-range");
    range.addEventListener("input", () => {
      state[prop] = Number(range.value);
      changed();
    });
    return {
      prop,
      chips,
      range,
      output: root.querySelector(".n-value"),
      actual: root.querySelector(".n-actual"),
      name: root.querySelector(".medium__name"),
      swatch: root.querySelector(".medium__swatch"),
    };
  });

  const setFill = (range, t) => range.style.setProperty("--fill", `${(clamp(t, 0, 1) * 100).toFixed(1)}%`);

  function syncControls() {
    dom.wavelength.value = state.wavelength;
    dom.wavelength.disabled = state.whiteLight;
    const color = rgba(laserRGB(), 1);
    dom.wavelengthSwatch.style.background = color;
    dom.wavelengthSwatch.style.color = color;
    dom.wavelengthValue.textContent = state.whiteLight ? "белый свет" : `${state.wavelength} нм`;
    dom.whiteLight.checked = state.whiteLight;
    dom.boost.checked = state.boost;
    dom.boostBadge.hidden = !state.boost;

    // волновой режим показывает одну длину волны, для белого света он недоступен
    dom.mode.forEach((r) => {
      r.checked = r.value === state.mode;
      r.disabled = r.value === "wave" && state.whiteLight;
    });

    for (const m of media) {
      const n = state[m.prop];
      m.range.value = n;
      setFill(m.range, (n - 1) / 1.5);
      m.output.textContent = fmt(n, 2);
      const red = refractiveIndex(n, 700);
      const violet = refractiveIndex(n, 400);
      if (violet - red < 0.0005) m.actual.textContent = "без дисперсии: n одинаков для всех цветов";
      else if (state.whiteLight) m.actual.textContent = `красный ${fmt(red, 3)} · фиолетовый ${fmt(violet, 3)}`;
      else m.actual.textContent = `при ${state.wavelength} нм: ${fmt(refractiveIndex(n, state.wavelength), 3)}`;
      m.name.textContent = mediumName(n);
      m.chips.forEach(({ chip, preset }) => chip.setAttribute("aria-pressed", String(Math.abs(preset.n - n) < 0.005)));
      m.swatch.style.background = mediumTint(n);
    }
  }

  function updateReadouts() {
    const { rays } = computeScene();
    const Rf = rays.reduce((sum, o) => sum + o.Rf, 0) / rays.length;
    const tir = rays.filter((o) => o.theta2 === null).length;
    dom.rRT.textContent = `${fmtPct(Rf)} / ${fmtPct(1 - Rf)}`;
    dom.rtBarR.style.width = `${(Rf * 100).toFixed(2)}%`;
    // у белого света критический угол у каждого цвета свой: фиолетовый отражается полностью раньше красного
    dom.tirBadge.hidden = !tir || !state.laserOn;
    const partial = tir < rays.length;
    dom.tirBadge.textContent = partial ? "Полное внутреннее отражение части спектра" : "Полное внутреннее отражение";
    dom.tirBadge.classList.toggle("is-below", state.sideY < 0);
    // при частичном ПВО у границы идёт веер цветов и подпись γ — плашку поднимаем выше
    dom.tirBadge.classList.toggle("is-partial", partial);
  }

  function changed() {
    syncControls();
    updateReadouts();
    dirty = true;
  }

  function setLaser(on) {
    state.laserOn = on;
    if (on) onTime = performance.now();
    changed();
  }

  dom.wavelength.addEventListener("input", () => {
    state.wavelength = Number(dom.wavelength.value);
    changed();
  });

  dom.whiteLight.addEventListener("change", () => {
    state.whiteLight = dom.whiteLight.checked;
    if (state.whiteLight) state.mode = "ray";
    changed();
  });

  dom.boost.addEventListener("change", () => {
    state.boost = dom.boost.checked;
    changed();
  });

  dom.mode.forEach((r) =>
    r.addEventListener("change", () => {
      state.mode = r.value;
      changed();
    })
  );

  dom.swap.addEventListener("click", () => {
    [state.nTop, state.nBottom] = [state.nBottom, state.nTop];
    changed();
  });

  /* ---------- Мышь и касания ---------- */

  let drag = null;

  function pointer(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function aimLaserAt(p) {
    const dx = p.x - O.x;
    const dy = p.y - O.y;
    if (Math.hypot(dx, dy) < 6) return;
    if (dy !== 0) state.sideY = dy < 0 ? -1 : 1;
    if (dx !== 0) state.sideX = dx < 0 ? -1 : 1;
    const angle = Math.min(MAX_ANGLE, toDeg(Math.atan2(Math.abs(dx), Math.abs(dy))));
    state.angle = Math.round(angle * 10) / 10;
    changed();
  }

  function hideHint() {
    dom.hint.classList.add("is-hidden");
  }

  function updateCursor(p) {
    if (drag) {
      canvas.style.cursor = "grabbing";
      return;
    }
    if (hitProbe(p)) {
      canvas.style.cursor = "grab";
      return;
    }
    const hit = hitLaser(p, computeOptics());
    canvas.style.cursor = hit === "button" ? "pointer" : hit === "body" ? "grab" : "default";
  }

  canvas.addEventListener("pointerdown", (e) => {
    const p = pointer(e);
    if (hitProbe(p)) {
      const S = probePos();
      drag = { type: "probe", dx: S.x - p.x, dy: S.y - p.y };
    } else {
      const hit = hitLaser(p, computeOptics());
      if (hit) drag = { type: "laser", onButton: hit === "button", start: p, moved: false };
    }
    if (!drag) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // указатель уже отпущен — перетаскивание продолжится без захвата
    }
    hideHint();
    updateCursor(p);
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = pointer(e);
    if (!drag) {
      if (e.pointerType === "mouse") updateCursor(p);
      return;
    }
    if (drag.type === "probe") {
      const S = clampProbe({ x: p.x + drag.dx, y: p.y + drag.dy });
      state.probe = { fx: S.x / W, fy: S.y / H };
      dirty = true;
    } else {
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 4) return;
      drag.moved = true;
      aimLaserAt(p);
    }
  });

  function endDrag(e) {
    if (!drag) return;
    if (drag.type === "laser" && !drag.moved && drag.onButton && e.type === "pointerup") setLaser(!state.laserOn);
    drag = null;
    updateCursor(pointer(e));
  }

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  /* ---------- Запуск ---------- */

  new ResizeObserver(layout).observe(stage);
  layout();
  changed();
  if (document.fonts) document.fonts.ready.then(() => (dirty = true));
  requestAnimationFrame(frame);
})();
