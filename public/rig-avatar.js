// Zero-dependency WebGL2 2.5D Live2D-style deformable mesh avatar renderer.
// Implements the same renderer interface as createDrawnAvatar / createPackAvatar in public/avatar.js
// (setActive, setPack, setEmotion, setActivity, setTalking, blink, warm, gesture, setVersion, setFull, receiveGesture, receiveFrames)
// plus optional interactive gaze/debug hooks for standalone QA.

const VERT_SRC = `#version 300 es
precision highp float;

in vec2 aUv;

uniform vec2 uCanvasScale;   // fits rig aspect ratio into viewport
uniform vec2 uCameraPan;     // camera offset in rig UV space
uniform float uCameraZoom;   // 1.0 = full, 2.2 = face closeup
uniform float uExplode;      // 0.0 = normal, 1.0 = exploded 3D inspect
uniform float uOrbitYaw;     // exploded view horizontal orbit

uniform vec2 uPivot;         // layer pivot in UV [0..1]
uniform vec2 uHeadPivot;     // head pivot in UV [0..1]
uniform float uHeadOffsetY;  // optional vertical seat offset for head-attached layers
uniform float uDepth;        // layer 2.5D depth (-0.35 back_hair .. +0.26 bangs)
uniform int uGroup;          // 0=body, 1=head, 2=eyes, 3=iris, 4=mouth, 5=brow

uniform float uBreath;       // -1..1 breathing cycle
uniform vec3 uHeadPose;      // (yaw, pitch, roll) in radians/normalized
uniform vec2 uSway;          // damped spring sway (x, y)
uniform float uSwayWeight;   // 0..1 spring bend weight
uniform vec2 uOffset;        // extra layer offset (e.g. iris gaze, brow lift)
uniform vec2 uScale;         // extra layer scale around uPivot (e.g. eye blink, mouth open)
uniform float uRot;          // extra layer rotation around uPivot (e.g. brow tilt, arm wave)

out vec2 vUv;
out vec2 vClipUv;

vec2 rot2d(vec2 p, float a) {
  float c = cos(a), s = sin(a);
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

void main() {
  vUv = aUv;
  vec2 p = aUv;

  // 1) Local layer scale & rotation around its own pivot (blinking, brow tilt, arm wave, iris scale).
  vec2 lp = p - uPivot;
  lp *= uScale;
  lp = rot2d(lp, uRot);
  p = uPivot + lp;

  // 2) Spring-physics hair/limb bend anchored at uPivot (stronger further below pivot).
  if (uSwayWeight > 0.001) {
    float dist = max(0.0, p.y - uPivot.y);
    float bend = pow(clamp(dist * 2.2, 0.0, 1.5), 1.55) * uSwayWeight;
    p.x += uSway.x * bend;
    p.y += uSway.y * bend * 0.35;
  }

  // Track unshifted eye-socket position for sclera alpha clipping before iris gaze offset.
  vec2 clipP = aUv;
  if (uGroup == 3) {
    vec2 cp = clipP - uPivot;
    cp.y *= uScale.y;
    clipP = uPivot + cp;
  }

  // 3) Extra translation (iris gaze, brow lift, mouth bounce).
  p += uOffset;

  // 4) Breathing motion.
  float breathY = -uBreath * 0.0055;
  if (uGroup == 0) {
    // Torso/arms breathe gently upward from waist.
    float chest = clamp((0.72 - p.y) * 2.2, 0.0, 1.0);
    p.y += breathY * chest;
    p.x += (p.x - 0.5) * uBreath * 0.006 * chest;
  } else {
    p.y += breathY * 1.1;
  }

  // 5) 2.5D Head yaw / pitch / roll for all head-attached groups (head, eyes, iris, mouth, brow).
  if (uGroup >= 1) {
    vec2 hp = p - uHeadPivot;
    hp = rot2d(hp, uHeadPose.z);
    // Perspective foreshortening & 2.5D depth parallax
    float yaw = uHeadPose.x;
    float pitch = uHeadPose.y;
    hp.x *= 1.0 - abs(yaw) * 0.06;
    hp.x += yaw * (0.042 * uDepth + 0.004);
    hp.y += pitch * (0.036 * uDepth + 0.004);
    p = uHeadPivot + hp;
    p.y += uHeadOffsetY;
  }

  // For iris clipping, store clip UV in unshifted sclera texture space.
  vClipUv = aUv;
  if (uGroup == 3) {
    // Inverse of iris gaze offset so vClipUv samples eye_sclera at the socket position.
    vClipUv = aUv + uOffset;
  }

  // 6) Exploded 3D inspection offset (optional QA mode).
  if (uExplode > 0.001) {
    float zOff = uDepth * 0.55 * uExplode;
    p.x += sin(uOrbitYaw) * zOff;
    p.y -= cos(uOrbitYaw) * zOff * 0.12;
  }

  // 7) Camera zoom/pan and aspect fit to clip space [-1, 1].
  vec2 cam = (p - vec2(0.5) - uCameraPan) * uCameraZoom;
  vec2 ndc = vec2(cam.x * 2.0 * uCanvasScale.x, -cam.y * 2.0 * uCanvasScale.y);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vClipUv;

uniform sampler2D uTex;
uniform sampler2D uClipTex;
uniform int uHasClip;
uniform float uAlpha;
uniform float uWireframe;
uniform float uBlush;        // procedural cheek blush intensity on head_base
uniform vec2 uCheekL;
uniform vec2 uCheekR;

out vec4 outColor;

void main() {
  if (uWireframe > 0.5) {
    outColor = vec4(0.35, 0.85, 1.0, 0.55);
    return;
  }
  vec4 c = texture(uTex, vUv);
  float a = c.a * uAlpha;
  if (uHasClip == 1) {
    float maskA = texture(uClipTex, vClipUv).a;
    a *= smoothstep(0.15, 0.55, maskA);
  }
  if (uBlush > 0.01 && a > 0.1) {
    float dL = length((vUv - uCheekL) * vec2(1.0, 1.45));
    float dR = length((vUv - uCheekR) * vec2(1.0, 1.45));
    float b = (smoothstep(0.055, 0.0, dL) + smoothstep(0.055, 0.0, dR)) * 0.28 * uBlush;
    c.rgb = mix(c.rgb, vec3(0.98, 0.45, 0.48), clamp(b, 0.0, 0.45));
  }
  if (a < 0.004) discard;
  outColor = vec4(c.rgb * a, a);
}
`;

const EMOTION_PRESETS = {
  neutral:   { browY: 0.0,   browTiltL:  0.0,  browTiltR:  0.0,  eyeOpen: 1.0,  happyEyes: false, blush: 0.15, irisScale: 1.0,  gazeBias: [0, 0],     mouth: "closed" },
  happy:     { browY: -0.005, browTiltL: -0.05, browTiltR:  0.05, eyeOpen: 1.0,  happyEyes: true,  blush: 0.85, irisScale: 1.04, gazeBias: [0, -0.002], mouth: "a" },
  sad:       { browY: -0.003, browTiltL: -0.18, browTiltR:  0.18, eyeOpen: 0.78, happyEyes: false, blush: 0.0,  irisScale: 0.98, gazeBias: [0, 0.006],  mouth: "closed" },
  angry:     { browY:  0.005, browTiltL:  0.22, browTiltR: -0.22, eyeOpen: 0.84, happyEyes: false, blush: 0.25, irisScale: 0.94, gazeBias: [0, 0],     mouth: "closed" },
  surprised: { browY: -0.011, browTiltL: -0.06, browTiltR:  0.06, eyeOpen: 1.12, happyEyes: false, blush: 0.2,  irisScale: 0.86, gazeBias: [0, -0.003], mouth: "o" },
  shy:       { browY: -0.003, browTiltL: -0.14, browTiltR:  0.14, eyeOpen: 0.86, happyEyes: false, blush: 1.35, irisScale: 1.0,  gazeBias: [0.008, 0.004], mouth: "closed" },
  thinking:  { browY: -0.002, browTiltL:  0.10, browTiltR: -0.04, eyeOpen: 0.92, happyEyes: false, blush: 0.05, irisScale: 0.98, gazeBias: [-0.009, -0.005], mouth: "closed" },
};

const GROUP_IDS = { body: 0, head: 1, eyes: 2, iris: 3, mouth: 4, brow: 5 };

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(`WebGL2 shader compile failed: ${gl.getShaderInfoLog(s)}`);
  }
  return s;
}

function createProgram(gl) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VERT_SRC));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`WebGL2 program link failed: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

/** Build a subdivided nx x ny grid mesh over UV [0..1]^2 for smooth 2.5D vertex deformation. */
function createGridMesh(gl, nx = 16, ny = 16) {
  const verts = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      verts.push(i / nx, j / ny);
    }
  }
  const indices = [];
  const wireIndices = [];
  const row = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      indices.push(a, b, c, b, d, c);
      wireIndices.push(a, b, a, c);
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  const wireEbo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireEbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(wireIndices), gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, ebo, wireEbo, indexCount: indices.length, wireCount: wireIndices.length };
}

function createTexture(gl, img) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

/** Check whether this browser supports WebGL2. */
export function supportsWebGL2() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2", { alpha: true, premultipliedAlpha: true }));
  } catch {
    return false;
  }
}

/**
 * Creates a WebGL2 2.5D deformable rig avatar renderer inside `host`.
 * Compatible with public/avatar.js's renderer interface.
 */
export function createRigAvatar(host, onError = (err) => console.error("rig avatar error:", err)) {
  let active = false;
  let canvas = null;
  let gl = null;
  let prog = null;
  let mesh = null;
  let uniforms = null;
  let rig = null;
  let layers = [];
  let layerById = new Map();
  let loadToken = 0;

  let emotion = "neutral";
  let talking = false;
  let full = true;
  let blinkUntil = 0;
  let nextBlink = performance.now() + 2600;
  let blinkVal = 0; // 0 = open, 1 = closed
  let mouthTimer = 0;
  let mouthPhase = 0; // 0=closed, 1=a, 2=o
  let gestureName = null;
  let gestureStart = 0;
  let gestureUntil = 0;

  // Pointer tracking in normalized [-1, 1] relative to canvas center
  let targetPointerX = 0;
  let targetPointerY = 0;
  let pointerX = 0;
  let pointerY = 0;

  // Smoothed expression state
  const cur = {
    browY: 0, browTiltL: 0, browTiltR: 0, eyeOpen: 1, blush: 0.15, irisScale: 1,
    gazeX: 0, gazeY: 0, yaw: 0, pitch: 0, roll: 0,
  };

  // Camera & QA debug controls
  const cam = { zoom: 1.0, targetZoom: 1.0, panX: 0, panY: 0, targetPanX: 0, targetPanY: 0, explode: 0, targetExplode: 0, orbitYaw: 0, wireframe: false };

  function onPointerMove(e) {
    if (!active || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    targetPointerX = Math.max(-1, Math.min(1, nx));
    targetPointerY = Math.max(-1, Math.min(1, ny));
  }
  window.addEventListener("pointermove", onPointerMove, { passive: true });

  function ensureGl() {
    if (gl) return true;
    canvas = document.createElement("canvas");
    canvas.className = "rig-canvas";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return false;
    prog = createProgram(gl);
    mesh = createGridMesh(gl, 16, 16);
    const u = (name) => gl.getUniformLocation(prog, name);
    uniforms = {
      uCanvasScale: u("uCanvasScale"), uCameraPan: u("uCameraPan"), uCameraZoom: u("uCameraZoom"),
      uExplode: u("uExplode"), uOrbitYaw: u("uOrbitYaw"),
      uPivot: u("uPivot"), uHeadPivot: u("uHeadPivot"), uHeadOffsetY: u("uHeadOffsetY"), uDepth: u("uDepth"), uGroup: u("uGroup"),
      uBreath: u("uBreath"), uHeadPose: u("uHeadPose"), uSway: u("uSway"), uSwayWeight: u("uSwayWeight"),
      uOffset: u("uOffset"), uScale: u("uScale"), uRot: u("uRot"),
      uTex: u("uTex"), uClipTex: u("uClipTex"), uHasClip: u("uHasClip"),
      uAlpha: u("uAlpha"), uWireframe: u("uWireframe"), uBlush: u("uBlush"), uCheekL: u("uCheekL"), uCheekR: u("uCheekR"),
    };
    return true;
  }

  function disposeTextures() {
    if (!gl) return;
    for (const l of layers) if (l.tex) gl.deleteTexture(l.tex);
    layers = [];
    layerById.clear();
  }

  /** Load a rig manifest (`rig.json` object or URL + base path). */
  async function loadRig(manifest, baseUrl = "") {
    if (!ensureGl()) throw new Error("WebGL2 is not available in this browser.");
    const token = ++loadToken;
    const data = typeof manifest === "string" ? await (await fetch(manifest)).json() : manifest;
    const loaded = await Promise.all(
      data.layers.map(async (spec) => {
        const url = spec.url ?? (baseUrl ? `${baseUrl.replace(/\/$/, "")}/${spec.file}` : spec.file);
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error(`Failed to load rig layer: ${url}`));
          img.src = url;
        });
        return { spec, img };
      }),
    );
    if (token !== loadToken) return;
    disposeTextures();
    rig = data;
    layers = loaded
      .sort((a, b) => a.spec.z - b.spec.z)
      .map(({ spec, img }) => ({
        ...spec,
        groupId: GROUP_IDS[spec.group] ?? 0,
        tex: createTexture(gl, img),
        swayX: 0, swayY: 0, velX: 0, velY: 0,
      }));
    layerById = new Map(layers.map((l) => [l.id, l]));
    if (active && canvas.parentElement !== host) host.replaceChildren(canvas);
  }

  let lastTime = performance.now();

  function stepAndRender(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    if (!active || !gl || !rig || !layers.length) return;

    // Resize canvas to device pixel ratio
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const t = now * 0.001;
    const preset = EMOTION_PRESETS[emotion] ?? EMOTION_PRESETS.neutral;

    // Smooth pointer & ambient idle look
    const idleLookX = Math.sin(t * 0.55) * 0.14;
    const idleLookY = Math.cos(t * 0.41) * 0.08;
    const lerp = (a, b, k) => a + (b - a) * Math.min(1, dt * k);
    pointerX = lerp(pointerX, targetPointerX * 0.85 + idleLookX, 5.5);
    pointerY = lerp(pointerY, targetPointerY * 0.75 + idleLookY, 5.5);

    // Smooth expression parameters
    cur.browY = lerp(cur.browY, preset.browY, 8);
    cur.browTiltL = lerp(cur.browTiltL, preset.browTiltL, 8);
    cur.browTiltR = lerp(cur.browTiltR, preset.browTiltR, 8);
    cur.eyeOpen = lerp(cur.eyeOpen, preset.eyeOpen, 10);
    cur.blush = lerp(cur.blush, preset.blush, 5);
    cur.irisScale = lerp(cur.irisScale, preset.irisScale, 8);

    const prevYaw = cur.yaw;
    const prevPitch = cur.pitch;
    cur.yaw = lerp(cur.yaw, pointerX * 0.52, 4.5);
    cur.pitch = lerp(cur.pitch, pointerY * 0.38, 4.5);
    cur.roll = lerp(cur.roll, -pointerX * 0.055 + Math.sin(t * 0.8) * 0.014, 4.5);

    cur.gazeX = lerp(cur.gazeX, pointerX * 0.011 + preset.gazeBias[0], 11);
    cur.gazeY = lerp(cur.gazeY, pointerY * 0.007 + preset.gazeBias[1], 11);

    // Camera smooth transitions
    cam.zoom = lerp(cam.zoom, cam.targetZoom, 7);
    cam.panX = lerp(cam.panX, cam.targetPanX, 7);
    cam.panY = lerp(cam.panY, cam.targetPanY, 7);
    cam.explode = lerp(cam.explode, cam.targetExplode, 6);
    if (cam.explode > 0.05) cam.orbitYaw = Math.sin(t * 0.65) * 0.75 + pointerX * 0.45;
    else cam.orbitYaw = lerp(cam.orbitYaw, 0, 8);

    // Auto-blink state machine
    if (now > nextBlink) {
      blinkUntil = now + 145;
      nextBlink = now + 2600 + Math.random() * 3400;
    }
    const targetBlink = now < blinkUntil ? 1 : 0;
    blinkVal = lerp(blinkVal, targetBlink, targetBlink ? 28 : 16);

    // Talking lip-sync cadence
    if (talking && now > mouthTimer) {
      mouthPhase = (mouthPhase + 1 + Math.floor(Math.random() * 2)) % 3;
      mouthTimer = now + 85 + Math.random() * 65;
    }

    // Breathing & wind gust
    const breath = Math.sin(t * 1.9);
    const wind = Math.sin(t * 1.3) * 0.004 + Math.sin(t * 2.9) * 0.002;
    const headAccelX = (cur.yaw - prevYaw) / dt;
    const headAccelY = (cur.pitch - prevPitch) / dt;

    // Step damped spring physics for hair & arms
    for (const l of layers) {
      if (!l.spring) continue;
      const k = l.spring.stiffness;
      const damp = Math.pow(l.spring.damping, dt * 60);
      const targetX = (-headAccelX * 0.012 + wind) * l.spring.sway;
      const targetY = (-headAccelY * 0.008 + breath * 0.002) * l.spring.sway;
      l.velX = (l.velX + (targetX - l.swayX) * k * dt) * damp;
      l.velY = (l.velY + (targetY - l.swayY) * k * dt) * damp;
      l.swayX = Math.max(-0.04, Math.min(0.04, l.swayX + l.velX * dt));
      l.swayY = Math.max(-0.03, Math.min(0.03, l.swayY + l.velY * dt));
    }

    // Gesture animation (Live2D arm-swap layers when present, with smooth spring bounce; rigid-arm fallback otherwise)
    let armLRot = 0, armRRot = 0;
    const gestureActive = now < gestureUntil;
    const isWaveSwap = gestureActive && gestureName === "wave" && layerById.has("arm_l_wave");
    const isCheerSwap = gestureActive && gestureName === "cheer" && layerById.has("arms_cheer_low") && layerById.has("arms_cheer_high");
    const gestureStep = gestureActive ? Math.floor(Math.max(0, now - gestureStart) / 260) % 2 : 0;
    let waveRock = 0, cheerBounceY = 0;
    if (gestureActive) {
      const gt = (now - gestureStart) * 0.001;
      const env = Math.min(1, gt * 6) * Math.min(1, (gestureUntil - now) / 220);
      if (isWaveSwap) {
        waveRock = Math.sin(gt * 12) * 0.045 * env;
      } else if (isCheerSwap) {
        cheerBounceY = -Math.abs(Math.sin(gt * 9)) * 0.014 * env;
      } else if (gestureName === "wave") {
        armRRot = (-0.55 + Math.sin(gt * 11) * 0.16) * env;
      } else if (gestureName === "cheer") {
        armLRot = (0.45 + Math.sin(gt * 10) * 0.12) * env;
        armRRot = (-0.45 - Math.sin(gt * 10) * 0.12) * env;
      }
    }
    const activeMouth = talking
      ? (mouthPhase === 1 ? "a" : mouthPhase === 2 ? "o" : "closed")
      : (isCheerSwap || isWaveSwap ? "a" : preset.mouth);

    // Aspect ratio fit
    const rigAspect = rig.width / rig.height;
    const viewAspect = cw / ch;
    const scaleX = viewAspect > rigAspect ? rigAspect / viewAspect : 1.0;
    const scaleY = viewAspect > rigAspect ? 1.0 : viewAspect / rigAspect;

    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(prog);
    gl.bindVertexArray(mesh.vao);
    gl.uniform2f(uniforms.uCanvasScale, scaleX, scaleY);
    gl.uniform2f(uniforms.uCameraPan, cam.panX, cam.panY);
    gl.uniform1f(uniforms.uCameraZoom, cam.zoom);
    gl.uniform1f(uniforms.uExplode, cam.explode);
    gl.uniform1f(uniforms.uOrbitYaw, cam.orbitYaw);
    gl.uniform2f(uniforms.uHeadPivot, rig.headPivot[0], rig.headPivot[1]);
    gl.uniform1f(uniforms.uHeadOffsetY, rig.headOffsetY ?? 0);
    gl.uniform1f(uniforms.uBreath, breath);
    gl.uniform3f(uniforms.uHeadPose, cur.yaw, cur.pitch, cur.roll);
    gl.uniform2f(uniforms.uCheekL, 0.445, 0.242);
    gl.uniform2f(uniforms.uCheekR, 0.585, 0.236);

    const scleraLayer = layerById.get("eye_sclera");
    const eyesClosed = preset.happyEyes || blinkVal > 0.72;
    const openEyeScaleY = Math.max(0.05, cur.eyeOpen * (1 - blinkVal));

    for (const l of layers) {
      // Visibility & alpha per layer
      let alpha = 1.0;
      if (l.id === "arm_l") {
        if (isWaveSwap || isCheerSwap) alpha = 0;
      } else if (l.id === "arm_r") {
        if (isCheerSwap) alpha = 0;
      } else if (l.id === "arm_l_wave") {
        alpha = isWaveSwap && (!layerById.has("arm_l_wave2") || gestureStep === 0) ? 1.0 : 0.0;
      } else if (l.id === "arm_l_wave2") {
        alpha = isWaveSwap && gestureStep === 1 ? 1.0 : 0.0;
      } else if (l.id === "arms_cheer_low") {
        alpha = isCheerSwap && gestureStep === 0 ? 1.0 : 0.0;
      } else if (l.id === "arms_cheer_high") {
        alpha = isCheerSwap && gestureStep === 1 ? 1.0 : 0.0;
      } else if (l.id === "eye_sclera" || l.id === "iris_l" || l.id === "iris_r" || l.id === "eyelashes_open") {
        if (eyesClosed) alpha = 0;
      } else if (l.id === "eyelashes_happy") {
        alpha = preset.happyEyes ? 1.0 : 0.0;
      } else if (l.id === "eyelashes_closed") {
        alpha = !preset.happyEyes && blinkVal > 0.72 ? 1.0 : 0.0;
      } else if (l.id === "mouth_closed") {
        alpha = activeMouth === "closed" ? 1.0 : 0.0;
      } else if (l.id === "mouth_a") {
        alpha = activeMouth === "a" ? 1.0 : 0.0;
      } else if (l.id === "mouth_o") {
        alpha = activeMouth === "o" ? 1.0 : 0.0;
      }
      if (alpha <= 0.001) continue;

      let offX = 0, offY = cheerBounceY, sx = 1, sy = 1, rot = 0;
      if (l.id === "eye_sclera" || l.id === "eyelashes_open") {
        sy = openEyeScaleY;
      } else if (l.id === "iris_l" || l.id === "iris_r") {
        offX = cur.gazeX;
        offY = cur.gazeY + cheerBounceY;
        sx = cur.irisScale;
        sy = cur.irisScale * Math.min(1, openEyeScaleY + 0.15);
      } else if (l.id === "brow_l") {
        offY = cur.browY + cheerBounceY;
        rot = cur.browTiltL;
      } else if (l.id === "brow_r") {
        offY = cur.browY + cheerBounceY;
        rot = cur.browTiltR;
      } else if (l.id === "arm_l") {
        rot = armLRot;
      } else if (l.id === "arm_r") {
        rot = armRRot;
      } else if (l.id === "arm_l_wave" || l.id === "arm_l_wave2") {
        rot = waveRock;
      }

      gl.uniform2f(uniforms.uPivot, l.pivot[0], l.pivot[1]);
      gl.uniform1f(uniforms.uDepth, l.depth);
      gl.uniform1i(uniforms.uGroup, l.groupId);
      gl.uniform2f(uniforms.uSway, l.swayX, l.swayY);
      gl.uniform1f(uniforms.uSwayWeight, l.spring ? 1.0 : 0.0);
      gl.uniform2f(uniforms.uOffset, offX, offY);
      gl.uniform2f(uniforms.uScale, sx, sy);
      gl.uniform1f(uniforms.uRot, rot);
      gl.uniform1f(uniforms.uAlpha, alpha);
      gl.uniform1f(uniforms.uBlush, l.id === "head_base" ? cur.blush : 0.0);
      gl.uniform1f(uniforms.uWireframe, 0.0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, l.tex);
      gl.uniform1i(uniforms.uTex, 0);

      if (l.clipTo && scleraLayer?.tex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, scleraLayer.tex);
        gl.uniform1i(uniforms.uClipTex, 1);
        gl.uniform1i(uniforms.uHasClip, 1);
      } else {
        gl.uniform1i(uniforms.uHasClip, 0);
      }

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ebo);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);

      if (cam.wireframe) {
        gl.uniform1f(uniforms.uWireframe, 1.0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.wireEbo);
        gl.drawElements(gl.LINES, mesh.wireCount, gl.UNSIGNED_SHORT, 0);
      }
    }
    gl.bindVertexArray(null);
  }

  function tick(now) {
    try {
      stepAndRender(now);
    } catch (err) {
      onError(err);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  return {
    setActive(on) {
      active = on;
      host.classList.toggle("rig-active", on);
      if (on && canvas && rig && layers.length && canvas.parentElement !== host) host.replaceChildren(canvas);
    },
    setPack(info) {
      if (info?.rig) loadRig(info.rig, info.rigBaseUrl ?? "").catch(onError);
    },
    loadRig,
    setEmotion(name) {
      emotion = EMOTION_PRESETS[name] ? name : "neutral";
    },
    setActivity(_name) {},
    setTalking(on) {
      talking = Boolean(on);
      host.classList.toggle("talking", talking);
    },
    blink(ms = 145) {
      blinkUntil = performance.now() + ms;
    },
    warm() {
      return Promise.resolve();
    },
    gesture(name, ms = 2400) {
      gestureName = name;
      gestureStart = performance.now();
      gestureUntil = gestureStart + ms;
    },
    setFull(_on) {},
    /** Camera & QA inspection presets: "full" | "closeup" | "exploded". */
    setCameraPreset(mode) {
      if (mode === "closeup") {
        cam.targetZoom = 2.55;
        cam.targetPanX = 0.015;
        cam.targetPanY = -0.27;
        cam.targetExplode = 0.0;
        cam.wireframe = false;
      } else if (mode === "exploded") {
        cam.targetZoom = 1.15;
        cam.targetPanX = 0.0;
        cam.targetPanY = -0.05;
        cam.targetExplode = 1.0;
        cam.wireframe = true;
      } else {
        cam.targetZoom = 1.0;
        cam.targetPanX = 0.0;
        cam.targetPanY = 0.0;
        cam.targetExplode = 0.0;
        cam.wireframe = false;
      }
    },
    setPointer(nx, ny) {
      targetPointerX = Math.max(-1, Math.min(1, nx));
      targetPointerY = Math.max(-1, Math.min(1, ny));
    },
    setVersion() {},
    receiveGesture() {},
    receiveFrames() {},
  };
}
