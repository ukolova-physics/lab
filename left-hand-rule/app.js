// Демонстрация «Правило левой руки»: сила Ампера и сила Лоренца между полюсами магнита
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const canvas = $("scene");
  const labelLayer = $("labels");

  function webglAvailable() {
    try {
      const c = document.createElement("canvas");
      return Boolean(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
    } catch {
      return false;
    }
  }

  if (!window.THREE || !webglAvailable()) {
    $("fallback").hidden = false;
    $("hint").hidden = true;
    return;
  }

  const T = window.THREE;

  const COLORS = {
    north: 0x3d6fe0,
    south: 0xd2473f,
    field: 0x8cc2ff,
    current: 0xff5a6e,
    force: 0x57b86e,
    velocity: 0xffffff,
    plus: 0xff9a4d,
    minus: 0x4cc3ff,
    copper: 0xc98a4a,
    palmSkin: 0xf8d2b4, // ладонь светлее тыльной стороны — сразу видно, куда она смотрит
    backSkin: 0xe8b089,
    nail: 0xf7dcd3,
    crease: 0xb07c5e,
    sleeve: 0x2b2e38,
  };

  const DIRS = { up: [0, 1, 0], down: [0, -1, 0], toward: [0, 0, 1], away: [0, 0, -1] };
  // Все направления в демонстрации — вдоль осей, поэтому и руку в режиме проверки ставим вдоль осей
  const AXES = { left: [-1, 0, 0], right: [1, 0, 0], ...DIRS };
  const OBJECTS = ["wire", "plus", "minus"];
  const UP = new T.Vector3(0, 1, 0);
  const HAND_OFFSET = 0.55; // рука стоит со стороны ладони — проводник проходит за её тыльной стороной
  const START_GUESS = { palm: "toward", fingers: "up" }; // ладонь к зрителю — при поле вдоль x это всегда неверно

  const state = { mode: "show", object: "wire", north: "right", dir: "up", guess: { ...START_GUESS } };
  let handDragging = false; // руку сейчас вращают мышью или пальцем

  const toRad = (deg) => (deg * Math.PI) / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  /* ---------- Направления ---------- */

  // Линии поля идут от северного полюса к южному
  const fieldDir = () => new T.Vector3(state.north === "right" ? -1 : 1, 0, 0);
  // Направление тока в проводнике или скорости частицы
  const motionDir = () => new T.Vector3(...DIRS[state.dir]);
  const charge = () => (state.object === "minus" ? -1 : 1);
  // Четыре пальца — по току; у отрицательной частицы ток направлен против её скорости
  const fingersDir = () => motionDir().multiplyScalar(charge());
  // Сила Ампера F ∥ I × B и сила Лоренца F = q·v × B смотрят туда же
  const forceDir = () => new T.Vector3().crossVectors(fingersDir(), fieldDir());

  // Поворот руки, при котором пальцы смотрят по f, а ладонь — по n.
  // В модели пальцы направлены по +Y, ладонь — по +Z, большой палец — по −X.
  function handQuaternion(f, n) {
    const thumb = new T.Vector3().crossVectors(n, f);
    return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(thumb.negate(), f, n));
  }

  // Положение левой руки по правилу: ладонь навстречу полю — линии входят в неё
  const ruleQuaternion = () => handQuaternion(fingersDir(), fieldDir().negate());

  const axis = (key) => new T.Vector3(...AXES[key]);
  const sameDir = (a, b) => a.distanceTo(b) < 1e-6;
  const parallel = (a, b) => Math.abs(axis(a).dot(axis(b))) > 0.5;
  const guessQuaternion = () => handQuaternion(axis(state.guess.fingers), axis(state.guess.palm));
  const guessResult = (guess = state.guess) => ({
    fingersOk: sameDir(axis(guess.fingers), fingersDir()),
    palmOk: sameDir(axis(guess.palm), fieldDir().negate()),
  });

  /* ---------- Сцена ---------- */

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(35, 1, 0.1, 100);

  scene.add(new T.HemisphereLight(0xffffff, 0x1b2233, 0.85));
  const sun = new T.DirectionalLight(0xffffff, 0.85);
  sun.position.set(4, 6, 7);
  const rim = new T.DirectionalLight(0x9fb8ff, 0.35);
  rim.position.set(-6, 2, -4);
  scene.add(sun, rim);

  const floor = new T.GridHelper(14, 28, 0x2c2c3a, 0x1d1d28);
  floor.position.y = -1.9;
  scene.add(floor);

  const mat = (color, extra) => new T.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.05, ...extra });
  const glowMat = (color) => mat(color, { emissive: color, emissiveIntensity: 0.35, roughness: 0.35 });

  // Стрелка из цилиндра и конуса, растёт из начала координат вдоль +Y
  function makeArrow(color, length, radius) {
    const material = glowMat(color);
    const headLength = radius * 6;
    const shaft = new T.Mesh(new T.CylinderGeometry(radius, radius, length - headLength, 16), material);
    shaft.position.y = (length - headLength) / 2;
    const head = new T.Mesh(new T.ConeGeometry(radius * 2.6, headLength, 24), material);
    head.position.y = length - headLength / 2;
    const arrow = new T.Group();
    arrow.add(shaft, head);
    return arrow;
  }

  // Магнит: два полупрозрачных полюса друг напротив друга — сквозь них видно поле и руку
  const poleGeo = new T.BoxGeometry(0.7, 2.4, 2.4);
  const poleEdgesGeo = new T.EdgesGeometry(poleGeo);
  function makePole(x) {
    const pole = new T.Mesh(poleGeo, mat(COLORS.south, { roughness: 0.45, transparent: true, opacity: 0.5, depthWrite: false }));
    pole.add(new T.LineSegments(poleEdgesGeo, new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })));
    pole.position.x = x;
    scene.add(pole);
    return pole;
  }
  const leftPole = makePole(-2.6);
  const rightPole = makePole(2.6);

  // Линии поля между полюсами: сетка 3×3 без центральной — там проводник и рука
  const fieldMat = new T.MeshBasicMaterial({ color: COLORS.field, transparent: true, opacity: 0.55 });
  const fieldLineGeo = new T.CylinderGeometry(0.014, 0.014, 4.5, 8);
  const fieldConeGeo = new T.ConeGeometry(0.075, 0.22, 16);
  const fieldLines = [];
  const fieldCones = [];
  const fieldSymbols = [];

  // Условное обозначение линии, идущей вдоль взгляда: ⊗ — поле от нас (хвост стрелки), ⊙ — на нас (острие)
  const symbolMat = new T.MeshBasicMaterial({ color: COLORS.field, transparent: true, opacity: 0.95, depthWrite: false });
  const symbolRingGeo = new T.TorusGeometry(0.15, 0.02, 8, 40);
  const symbolDotGeo = new T.CircleGeometry(0.06, 24);
  const symbolBarGeo = new T.BoxGeometry(0.24, 0.032, 0.005);
  function makeFieldSymbol(y, z) {
    const symbol = new T.Group();
    const dot = new T.Mesh(symbolDotGeo, symbolMat);
    const cross = new T.Group();
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      const bar = new T.Mesh(symbolBarGeo, symbolMat);
      bar.rotation.z = angle;
      cross.add(bar);
    }
    symbol.add(new T.Mesh(symbolRingGeo, symbolMat), dot, cross);
    // поверх полупрозрачного полюса (он не пишет глубину), но за непрозрачной рукой
    symbol.traverse((part) => (part.renderOrder = 2));
    symbol.userData = { y, z, dot, cross };
    symbol.visible = false;
    scene.add(symbol);
    return symbol;
  }

  for (const y of [-0.75, 0, 0.75]) {
    for (const z of [-0.75, 0, 0.75]) {
      if (y === 0 && z === 0) continue;
      const line = new T.Mesh(fieldLineGeo, fieldMat);
      line.rotation.z = Math.PI / 2;
      line.position.set(0, y, z);
      scene.add(line);
      fieldLines.push(line);
      for (const x of [-1.35, 1.35]) {
        const cone = new T.Mesh(fieldConeGeo, fieldMat);
        cone.position.set(x, y, z);
        scene.add(cone);
        fieldCones.push(cone);
      }
      fieldSymbols.push(makeFieldSymbol(y, z));
    }
  }

  // Проводник с током: медный стержень и стрелка тока на конце
  const wire = new T.Group();
  const wireRod = new T.Mesh(new T.CylinderGeometry(0.055, 0.055, 3.6, 20), mat(COLORS.copper, { metalness: 0.6, roughness: 0.35 }));
  const wireHead = new T.Mesh(new T.ConeGeometry(0.15, 0.36, 24), glowMat(COLORS.current));
  wireHead.position.y = 1.98;
  wire.add(wireRod, wireHead);
  scene.add(wire);

  // Заряженная частица со стрелкой скорости и пунктиром траектории
  const particle = new T.Group();
  const ball = new T.Mesh(new T.SphereGeometry(0.24, 32, 16), mat(COLORS.plus, { emissive: COLORS.plus, emissiveIntensity: 0.45, roughness: 0.3 }));
  const halo = new T.Mesh(
    new T.SphereGeometry(0.38, 32, 16),
    new T.MeshBasicMaterial({ color: COLORS.plus, transparent: true, opacity: 0.18, depthWrite: false })
  );
  const velocity = makeArrow(COLORS.velocity, 1.5, 0.04);
  particle.add(ball, halo, velocity);
  const path = new T.Line(
    new T.BufferGeometry(),
    new T.LineDashedMaterial({ color: COLORS.plus, dashSize: 0.14, gapSize: 0.1, transparent: true, opacity: 0.8 })
  );
  scene.add(particle, path);

  // Сила Ампера или Лоренца
  const force = makeArrow(COLORS.force, 1.6, 0.05);
  scene.add(force);

  // Кожа: ладонная сторона (нормаль к +Z) светлее тыльной — раскрашиваем вершины по нормали
  const palmTone = new T.Color(COLORS.palmSkin);
  const backTone = new T.Color(COLORS.backSkin);
  const toneColor = new T.Color();

  function skinTone(geometry) {
    const normals = geometry.attributes.normal;
    const colors = new Float32Array(normals.count * 3);
    for (let i = 0; i < normals.count; i++) {
      const t = clamp((normals.getZ(i) + 0.15) / 0.75, 0, 1);
      toneColor.copy(backTone).lerp(palmTone, t * t * (3 - 2 * t));
      colors.set([toneColor.r, toneColor.g, toneColor.b], i * 3);
    }
    geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
    return geometry;
  }

  // Палец из трёх фаланг: растёт из начала координат по +Y, суставы слегка согнуты к ладони (+Z).
  // Ноготь — на тыльной стороне (−Z), складки на сгибах — на ладонной.
  function buildFinger(radius, lengths, curl, mats) {
    const root = new T.Group();
    let joint = root;
    lengths.forEach((len, i) => {
      const r = radius * (1 - 0.09 * i);
      const bone = new T.Group();
      if (i > 0) bone.rotation.x = curl;
      joint.add(bone);

      const segment = new T.Mesh(skinTone(new T.CapsuleGeometry(r, len, 8, 18)), mats.skin);
      segment.position.y = len / 2;
      bone.add(segment);

      if (i > 0) {
        const arc = Math.PI * 0.7;
        const fold = new T.Mesh(new T.TorusGeometry(r * 1.0, 0.008, 4, 16, arc), mats.crease);
        fold.rotation.set(Math.PI / 2, 0, Math.PI / 2 - arc / 2);
        bone.add(fold);
      }

      if (i === lengths.length - 1) {
        const nail = new T.Mesh(new T.SphereGeometry(1, 20, 12), mats.nail);
        nail.scale.set(r * 0.8, len * 0.46, r * 0.32);
        nail.position.set(0, len * 0.7, -r * 0.84);
        bone.add(nail);
      }

      joint = new T.Group();
      joint.position.y = len;
      bone.add(joint);
    });
    return root;
  }

  // Ладонь — скруглённый брусок (суперэллипсоид): ровная середина, мягкие края,
  // к запястью уже, к пальцам тоньше. Поверхность задана формулой, чтобы линии ладони шли по ней.
  const PALM = { a: 0.43, b: 0.5, c: 0.14, e1: 0.32, e2: 0.5 };
  const palmTaperX = (y) => 0.84 + 0.16 * clamp((y / PALM.b + 1) / 2, 0, 1);
  const palmTaperZ = (y) => 1 - 0.32 * Math.pow(clamp(y / PALM.b, 0, 1), 2);
  const signedPow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

  // Высота ладонной стороны над серединой толщины в точке (x, y); 0 — за краем ладони
  function palmSurfaceZ(x, y) {
    const u = Math.abs(x / (PALM.a * palmTaperX(y)));
    const v = Math.abs(y / PALM.b);
    const s = 1 - Math.pow(u, 2 / PALM.e1) - Math.pow(v, 2 / PALM.e1);
    return s <= 0 ? 0 : PALM.c * palmTaperZ(y) * Math.pow(s, PALM.e2 / 2);
  }

  function palmGeometry() {
    const geo = new T.SphereGeometry(1, 72, 56);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = PALM.b * signedPow(p.getY(i), PALM.e1);
      const x = PALM.a * signedPow(p.getX(i), PALM.e1) * palmTaperX(y);
      const z = PALM.c * signedPow(p.getZ(i), PALM.e2) * palmTaperZ(y);
      p.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  // Левая рука: пальцы по +Y, ладонь смотрит по +Z, большой палец отогнут по −X
  function buildHand() {
    const mats = {
      skin: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0 }),
      nail: mat(COLORS.nail, { roughness: 0.22 }),
      crease: mat(COLORS.crease, { roughness: 0.85 }),
    };
    const group = new T.Group();
    const bump = (r, [sx, sy, sz], [x, y, z]) => {
      const mesh = new T.Mesh(skinTone(new T.SphereGeometry(r, 28, 18)), mats.skin);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(x, y, z);
      group.add(mesh);
      return mesh;
    };

    group.add(new T.Mesh(skinTone(palmGeometry()), mats.skin));

    // возвышения у основания большого пальца и мизинца — пологие, чтобы плавно переходили в ладонь
    bump(0.26, [0.9, 1.25, 0.32], [-0.25, -0.2, palmSurfaceZ(-0.25, -0.2) - 0.055]);
    bump(0.2, [0.7, 1.3, 0.25], [0.26, -0.18, palmSurfaceZ(0.26, -0.18) - 0.04]);
    // мышца у основания большого пальца с тыльной стороны
    bump(0.2, [0.95, 0.85, 0.6], [-0.42, -0.1, -0.01]);

    // четыре пальца: указательный ближе к большому, лёгкий веер
    const fingers = [
      { x: -0.29, spread: 0.05, radius: 0.092, lengths: [0.3, 0.2, 0.16] },
      { x: -0.095, spread: 0.0, radius: 0.095, lengths: [0.34, 0.22, 0.17] },
      { x: 0.11, spread: -0.04, radius: 0.09, lengths: [0.32, 0.21, 0.16] },
      { x: 0.3, spread: -0.1, radius: 0.077, lengths: [0.24, 0.16, 0.13] },
    ];
    for (const f of fingers) {
      const y = 0.42 - Math.abs(f.x) * 0.1;
      const finger = buildFinger(f.radius, f.lengths, 0.07, mats);
      finger.position.set(f.x, y, 0);
      finger.rotation.z = f.spread;
      group.add(finger);
      // костяшка — мягкий бугорок на тыльной стороне
      bump(f.radius * 1.15, [1.05, 0.8, 0.38], [f.x, y + 0.01, -palmSurfaceZ(f.x, y) + 0.015]);
    }

    // большой палец: три фаланги, отогнут на 90° (+Y фаланг → −X руки)
    const thumb = buildFinger(0.118, [0.2, 0.25, 0.2], 0.06, mats);
    thumb.position.set(-0.36, -0.1, 0.03);
    thumb.rotation.z = Math.PI / 2;
    group.add(thumb);

    // запястье сужается к рукаву; косточка со стороны мизинца
    const wristGeo = new T.CylinderGeometry(0.3, 0.27, 0.56, 32, 1, true);
    const wrist = new T.Mesh(skinTone(wristGeo), mats.skin);
    wrist.scale.set(1, 1, 0.5);
    wrist.position.y = -0.74;
    group.add(wrist);
    bump(0.07, [1.2, 1.4, 0.45], [0.25, -0.64, -0.11]);

    const sleeve = new T.Mesh(new T.CylinderGeometry(0.42, 0.44, 0.55, 32), mat(COLORS.sleeve, { roughness: 0.85 }));
    sleeve.scale.set(1, 1, 0.62);
    sleeve.position.y = -1.27;
    const cuff = new T.Mesh(new T.CylinderGeometry(0.43, 0.43, 0.06, 32), mat(COLORS.force, { roughness: 0.6 }));
    cuff.scale.set(1, 1, 0.63);
    cuff.position.y = -1.0;
    group.add(sleeve, cuff);

    // линии на ладони идут по её поверхности — по ним тоже видно, где ладонь, а где тыльная сторона
    for (const [cx, cy, radius, start, arc] of [
      [0.05, -0.75, 1.0, 1.25, 0.68], // линия сердца
      [0.1, -0.95, 1.0, 1.3, 0.68], // линия головы
      [-0.48, -0.22, 0.42, -1.0, 1.75], // линия жизни вокруг большого пальца
    ]) {
      const points = [];
      for (let i = 0; i <= 32; i++) {
        const t = start + (arc * i) / 32;
        const x = cx + radius * Math.cos(t);
        const y = cy + radius * Math.sin(t);
        const z = palmSurfaceZ(x, y);
        if (z > PALM.c * 0.45) points.push(new T.Vector3(x, y, z + 0.004));
      }
      const curve = new T.CatmullRomCurve3(points);
      group.add(new T.Mesh(new T.TubeGeometry(curve, 48, 0.01, 6, false), mats.crease));
    }
    return group;
  }

  const hand = buildHand();
  hand.position.z = HAND_OFFSET;
  const handPivot = new T.Group(); // рука поворачивается вокруг проводника (частицы)
  handPivot.add(hand);
  scene.add(handPivot);

  /* ---------- Подписи ---------- */

  function makeLabel(cls, normal) {
    const el = document.createElement("span");
    el.className = `label3d ${cls}`;
    labelLayer.append(el);
    return { el, pos: new T.Vector3(), show: true, normal };
  }

  const labels = {
    motion: makeLabel("label3d--motion"),
    field: makeLabel("label3d--field"),
    force: makeLabel("label3d--force"),
    left: makeLabel("label3d--pole", new T.Vector3(0, 0, 1)),
    right: makeLabel("label3d--pole", new T.Vector3(0, 0, 1)),
    charge: makeLabel("label3d--charge"),
  };
  labels.field.el.textContent = "B";
  labels.force.el.textContent = "F";
  labels.left.pos.set(-2.6, 0, 1.25);
  labels.right.pos.set(2.6, 0, 1.25);

  let W = 0;
  let H = 0;
  const projected = new T.Vector3();
  const toCamera = new T.Vector3();

  function placeLabels() {
    for (const label of Object.values(labels)) {
      projected.copy(label.pos).project(camera);
      // подпись на грани магнита прячем, когда грань отвернулась от камеры
      const facingAway = label.normal && toCamera.subVectors(camera.position, label.pos).dot(label.normal) < 0;
      if (!label.show || projected.z > 1 || facingAway) {
        label.el.style.display = "none";
        continue;
      }
      label.el.style.display = "";
      const x = ((projected.x + 1) / 2) * W;
      const y = ((1 - projected.y) / 2) * H;
      label.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  // Когда поле идёт почти вдоль взгляда (отклонение меньше ~35°), линии и стрелки видны с торца —
  // вместо них ставим ⊗ (поле от нас) или ⊙ (на нас) у ближнего к зрителю полюса, как в учебнике
  const lookDir = new T.Vector3();
  let fieldView = "";

  function updateFieldSymbols() {
    camera.getWorldDirection(lookDir);
    const along = fieldDir().dot(lookDir); // > 0 — поле уходит от зрителя
    const endOn = Math.abs(along) > 0.82;
    const nearX = Math.sign(camera.position.x) * 2.05;
    fieldLines.forEach((line) => (line.visible = !endOn));
    fieldCones.forEach((cone) => (cone.visible = !endOn));
    for (const symbol of fieldSymbols) {
      symbol.visible = endOn;
      if (!endOn) continue;
      symbol.position.set(nearX, symbol.userData.y, symbol.userData.z);
      symbol.quaternion.copy(camera.quaternion);
      symbol.userData.dot.visible = along < 0;
      symbol.userData.cross.visible = along > 0;
    }

    const next = endOn ? (along > 0 ? "away" : "toward") : "lines";
    if (next !== fieldView) {
      fieldView = next;
      dom.lgField.textContent = {
        lines: "линии поля — входят в ладонь",
        away: "поле от нас (⊗) — входит в ладонь",
        toward: "поле на нас (⊙) — входит в ладонь",
      }[next];
    }
  }

  /* ---------- Состояние → сцена ---------- */

  function updatePath() {
    // частица движется по окружности в плоскости, перпендикулярной полю, и загибает в сторону силы
    const v = motionDir();
    const f = forceDir();
    const radius = 1.7;
    const center = f.clone().multiplyScalar(radius);
    const points = [];
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 0.75;
      points.push(center.clone().addScaledVector(f, -radius * Math.cos(a)).addScaledVector(v, radius * Math.sin(a)));
    }
    path.geometry.dispose();
    path.geometry = new T.BufferGeometry().setFromPoints(points);
    path.computeLineDistances();
  }

  // Рука стоит верно: пальцы по току, ладонь навстречу полю (пока руку крутят мышью — ещё не ответ)
  function solved() {
    if (state.mode !== "check" || handDragging) return false;
    const { fingersOk, palmOk } = guessResult();
    return fingersOk && palmOk;
  }

  const forceVisible = () => state.mode === "show" || solved();

  function applyState() {
    const B = fieldDir();
    const m = motionDir();
    const F = forceDir();
    const isWire = state.object === "wire";

    leftPole.material.color.setHex(state.north === "left" ? COLORS.north : COLORS.south);
    rightPole.material.color.setHex(state.north === "right" ? COLORS.north : COLORS.south);
    labels.left.el.textContent = state.north === "left" ? "N" : "S";
    labels.right.el.textContent = state.north === "right" ? "N" : "S";
    fieldCones.forEach((cone) => (cone.rotation.z = B.x > 0 ? -Math.PI / 2 : Math.PI / 2));

    wire.visible = isWire;
    particle.visible = !isWire;
    path.visible = !isWire;
    wire.quaternion.setFromUnitVectors(UP, m);
    velocity.quaternion.setFromUnitVectors(UP, m);
    const particleColor = state.object === "minus" ? COLORS.minus : COLORS.plus;
    ball.material.color.setHex(particleColor);
    ball.material.emissive.setHex(particleColor);
    halo.material.color.setHex(particleColor);
    path.material.color.setHex(particleColor);
    if (!isWire) updatePath();

    force.quaternion.setFromUnitVectors(UP, F);
    force.visible = forceVisible();

    labels.motion.pos.copy(m).multiplyScalar(isWire ? 2.45 : 1.9);
    labels.motion.el.textContent = isWire ? "I" : "v";
    labels.motion.el.className = `label3d ${isWire ? "label3d--motion" : "label3d--velocity"}`;
    labels.field.pos.set(B.x * 1.75, 1.05, 0.75);
    labels.force.pos.copy(F).multiplyScalar(2);
    labels.force.show = forceVisible();
    labels.charge.show = !isWire;
    labels.charge.el.textContent = state.object === "minus" ? "−" : "+";
  }

  /* ---------- Камера ---------- */

  const DEFAULT_VIEW = { az: 0.42, el: 0.24, zoom: 1 };
  const view = { ...DEFAULT_VIEW };
  let viewAnim = null;
  let fitDistance = 10;

  function placeCamera() {
    const r = fitDistance * view.zoom;
    camera.position.set(r * Math.cos(view.el) * Math.sin(view.az), r * Math.sin(view.el), r * Math.cos(view.el) * Math.cos(view.az));
    camera.lookAt(0, -0.05, 0);
  }

  function layout() {
    const rect = stage.getBoundingClientRect();
    W = rect.width;
    H = rect.height;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    // магниты (ширина ~6) и рука (высота ~4.6) целиком в кадре при любом соотношении сторон
    const vHalf = Math.tan(toRad(camera.fov / 2));
    fitDistance = Math.max(3.25 / (vHalf * camera.aspect), 2.6 / vHalf) + 1.4;
    dirty = true;
  }

  /* ---------- Режим «Проверь себя» ---------- */

  // Ближайшее к вектору направление вдоль оси, кроме параллельных оси except
  function nearestAxis(v, except) {
    let best = null;
    let bestDot = -Infinity;
    for (const key of Object.keys(AXES)) {
      if (except && parallel(key, except)) continue;
      const d = axis(key).dot(v);
      if (d > bestDot) {
        bestDot = d;
        best = key;
      }
    }
    return best;
  }

  // Положение руки после свободного вращения, выровненное по осям: сначала пальцы, потом ладонь
  function snappedGuess() {
    const q = handPivot.quaternion;
    const fingers = nearestAxis(UP.clone().applyQuaternion(q));
    const palm = nearestAxis(new T.Vector3(0, 0, 1).applyQuaternion(q), fingers);
    return { palm, fingers };
  }

  function newTask() {
    const prev = `${state.object}|${state.north}|${state.dir}`;
    do {
      state.object = pick(OBJECTS);
      state.north = pick(["left", "right"]);
      state.dir = pick(Object.keys(DIRS));
    } while (`${state.object}|${state.north}|${state.dir}` === prev);
    state.guess = { ...START_GUESS };
    changed();
  }

  function rotateHand(dx, dy) {
    // ось вращения лежит в плоскости экрана перпендикулярно движению указателя
    const turn = new T.Vector3(dy, dx, 0).normalize().applyQuaternion(camera.quaternion);
    handPivot.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(turn, Math.hypot(dx, dy) * 0.012));
    updateChecklist(snappedGuess());
  }

  /* ---------- Панель управления ---------- */

  const radios = (name) => [...document.querySelectorAll(`input[name="${name}"]`)];
  const dom = {
    newTask: $("newTask"),
    modeNote: $("modeNote"),
    dirTitle: $("dirTitle"),
    hint: $("hint"),
    solvedBadge: $("solvedBadge"),
    lgMotionSym: $("lgMotionSym"),
    lgMotion: $("lgMotion"),
    lgForce: $("lgForce"),
    lgField: $("lgField"),
    checklist: $("checklist"),
    ckFingers: $("ckFingers"),
    ckPalm: $("ckPalm"),
    guessPanel: $("guessPanel"),
  };

  const forceName = () => (state.object === "wire" ? "силу Ампера" : "силу Лоренца");

  function updateChecklist(guess = state.guess) {
    const { fingersOk, palmOk } = guessResult(guess);
    dom.ckFingers.classList.toggle("is-ok", fingersOk);
    dom.ckPalm.classList.toggle("is-ok", palmOk);
  }

  function syncControls() {
    for (const key of ["mode", "object", "north", "dir"]) {
      radios(key).forEach((r) => (r.checked = r.value === state[key]));
    }
    radios("palm").forEach((r) => (r.checked = r.value === state.guess.palm));
    // пальцы не могут смотреть туда же, куда ладонь, или в обратную сторону
    radios("fingers").forEach((r) => {
      r.checked = r.value === state.guess.fingers;
      r.disabled = parallel(r.value, state.guess.palm);
    });

    const check = state.mode === "check";
    const isWire = state.object === "wire";

    dom.newTask.hidden = !check;
    dom.guessPanel.hidden = !check;
    dom.modeNote.textContent = check
      ? "Поставьте руку по правилу кнопками ниже или поверните её мышью — она сама встанет ровно. Сила появится, когда рука встанет верно."
      : "Рука сама встаёт по правилу. Меняйте условия и следите, куда покажет большой палец.";
    dom.dirTitle.textContent = isWire ? "Направление тока" : "Направление скорости частицы";
    dom.hint.textContent = check
      ? "Тяните руку, чтобы повернуть её · тяните фон — повернуть вид"
      : "Тяните сцену, чтобы повернуть вид · двойной клик — вернуть вид";

    dom.lgMotionSym.textContent = isWire ? "I" : "v";
    dom.lgMotion.textContent = {
      wire: "ток — четыре пальца",
      plus: "скорость «+» — пальцы по v",
      minus: "скорость «−» — пальцы против v",
    }[state.object];
    dom.lgForce.textContent = `${isWire ? "сила Ампера" : "сила Лоренца"} — большой палец`;

    dom.checklist.hidden = !check;
    dom.ckFingers.textContent = {
      wire: "Пальцы направлены по току",
      plus: "Пальцы направлены по скорости",
      minus: "Пальцы против скорости (заряд «−»)",
    }[state.object];
    updateChecklist();

    dom.solvedBadge.hidden = !solved();
    dom.solvedBadge.textContent = `Верно! Большой палец показывает ${forceName()}`;
  }

  let dirty = true;

  function changed() {
    syncControls();
    applyState();
    dirty = true;
  }

  radios("mode").forEach((r) =>
    r.addEventListener("change", () => {
      state.mode = r.value;
      if (state.mode === "check") {
        dom.hint.classList.remove("is-hidden");
        newTask();
      } else {
        changed();
      }
    })
  );

  for (const key of ["object", "north", "dir"]) {
    radios(key).forEach((r) =>
      r.addEventListener("change", () => {
        state[key] = r.value;
        changed();
      })
    );
  }

  radios("palm").forEach((r) =>
    r.addEventListener("change", () => {
      // ладонь повернули вдоль пальцев — рука поворачивается на 90° вокруг большого пальца:
      // если ладонь встала туда, куда смотрели пальцы, пальцы уходят противоположно прежней ладони, и наоборот
      if (parallel(r.value, state.guess.fingers)) {
        const sign = axis(r.value).dot(axis(state.guess.fingers));
        state.guess.fingers = nearestAxis(axis(state.guess.palm).multiplyScalar(-sign));
      }
      state.guess.palm = r.value;
      changed();
    })
  );

  radios("fingers").forEach((r) =>
    r.addEventListener("change", () => {
      state.guess.fingers = r.value;
      changed();
    })
  );

  dom.newTask.addEventListener("click", newTask);

  /* ---------- Мышь и касания ---------- */

  const raycaster = new T.Raycaster();
  let drag = null;

  function pointer(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function hitsHand(p) {
    raycaster.setFromCamera(new T.Vector2((p.x / W) * 2 - 1, -(p.y / H) * 2 + 1), camera);
    return raycaster.intersectObject(hand, true).length > 0;
  }

  canvas.addEventListener("pointerdown", (e) => {
    const p = pointer(e);
    const onHand = state.mode === "check" && hitsHand(p);
    drag = { type: onHand ? "hand" : "view", x: p.x, y: p.y };
    if (onHand) {
      handDragging = true;
      changed(); // пока руку вращают, сила и «Верно!» скрыты
    }
    viewAnim = null;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // указатель уже отпущен — перетаскивание продолжится без захвата
    }
    canvas.classList.add("is-dragging");
    dom.hint.classList.add("is-hidden");
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = pointer(e);
    const dx = p.x - drag.x;
    const dy = p.y - drag.y;
    drag.x = p.x;
    drag.y = p.y;
    if (drag.type === "hand") {
      rotateHand(dx, dy);
    } else {
      view.az -= dx * 0.008;
      view.el = clamp(view.el + dy * 0.008, -1.25, 1.25);
    }
    dirty = true;
  });

  function endDrag() {
    if (!drag) return;
    if (drag.type === "hand") {
      // отпустили — рука встаёт в ближайшее положение вдоль осей, кнопки и проверка обновляются
      handDragging = false;
      state.guess = snappedGuess();
      changed();
    }
    drag = null;
    canvas.classList.remove("is-dragging");
  }

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      view.zoom = clamp(view.zoom * (1 + e.deltaY * 0.001), 0.6, 1.6);
      dirty = true;
    },
    { passive: false }
  );

  canvas.addEventListener("dblclick", () => {
    viewAnim = { from: { ...view }, start: performance.now() };
  });

  /* ---------- Анимация ---------- */

  let last = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    let animating = false;

    // рука плавно встаёт по правилу или в положение, выбранное в режиме проверки
    if (!handDragging) {
      const target = state.mode === "show" ? ruleQuaternion() : guessQuaternion();
      const angle = handPivot.quaternion.angleTo(target);
      if (angle > 0.002) {
        handPivot.quaternion.slerp(target, 1 - Math.exp(-dt * 7));
        animating = true;
      } else if (angle > 0) {
        handPivot.quaternion.copy(target);
        animating = true;
      }
    }

    if (viewAnim) {
      const t = Math.min(1, (now - viewAnim.start) / 600);
      const k = 1 - Math.pow(1 - t, 3);
      for (const key of ["az", "el", "zoom"]) view[key] = viewAnim.from[key] + (DEFAULT_VIEW[key] - viewAnim.from[key]) * k;
      if (t >= 1) viewAnim = null;
      animating = true;
    }

    if (dirty || animating) {
      placeCamera();
      updateFieldSymbols();
      renderer.render(scene, camera);
      placeLabels();
      dirty = false;
    }
    requestAnimationFrame(frame);
  }

  new ResizeObserver(layout).observe(stage);
  layout();
  changed();
  handPivot.quaternion.copy(ruleQuaternion());
  requestAnimationFrame(frame);
})();
