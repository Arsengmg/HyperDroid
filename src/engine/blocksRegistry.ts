import type { HyperProject } from '../types/project';
import { NEUTRAL_COLOR_GRADE, DEFAULT_MOTION_BLUR } from '../types/project';

export interface RegistryBlock {
  id: string;
  name: string;
  category: 'Typography' | 'Captions' | 'Data' | 'Shaders' | 'Overlay' | 'CSS';
  description: string;
  clipSnippet: string;
  projectTemplate: HyperProject;
}

export const REGISTRY_BLOCKS: RegistryBlock[] = [
  {
    id: 'blk-kinetic-editorial',
    name: 'Kinetic Editorial',
    category: 'Typography',
    description: 'Two-clip GSAP 3 composition with timed headline, divider bar, and beat meter.',
    clipSnippet: `<div id="clip-kicker-ins" class="clip" data-start="0.00" data-duration="4.00" data-track-index="1" data-track-kind="graphics" style="position:absolute;left:8%;top:12%;padding:10px 14px;background:#2BD496;color:#07291D;font-weight:700;font-size:28px;">KEYNOTE</div>`,
    projectTemplate: {
      id: 'tpl-kinetic-editorial',
      name: 'Kinetic Editorial (HyperFrames)',
      updatedAt: 1730000000000,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: #1A1918; color: #F4F3F0;
      font-family: 'Inter', sans-serif;
    }
    .comp-root {
      position: relative; width: 100vw; height: 100vh;
      padding: 8vw; display: flex; flex-direction: column; justify-content: space-between;
      border: 1px solid #34322F;
    }
    .clip-header {
      display: flex; justify-content: space-between; align-items: center;
      border-bottom: 1px solid #34322F; padding-bottom: 3vw;
      font-family: 'IBM Plex Mono', monospace; font-size: 3vw; color: #A6A49E;
    }
    .tag {
      padding: 1.2vw 2.4vw; background: var(--accent, #2BD496); color: #07291D; font-weight: 700;
    }
    .headline-wrap { overflow: hidden; margin: 4vw 0; }
    h1 {
      font-size: 12vw; line-height: 0.94; font-weight: 700; letter-spacing: -0.03em;
    }
    .accent-line { width: 100%; height: 4px; background: var(--accent, #2BD496); transform-origin: left center; }
    .sub { font-size: 4vw; line-height: 1.45; color: #D4D2CC; max-width: 90%; margin-top: 4vw; }
    .meter { display: grid; grid-template-columns: repeat(12, 1fr); gap: 1.2vw; height: 10vw; align-items: end; }
    .bar { background: #34322F; height: 100%; transform: scaleY(0.22); transform-origin: center bottom; will-change: transform; }
    .bar.hot { background: var(--accent, #2BD496); }
  </style>
</head>
<body data-composition-id="main" data-duration="10" data-fps="30">
  <div class="comp-root">
    <div id="clip-header" class="clip clip-header" data-start="0.00" data-duration="10.00" data-track-index="0" data-track-kind="graphics">
      <span id="reel-tag">HYPERDROID // CFR 30</span>
      <span class="tag" id="badge-label">LOCAL GPU</span>
    </div>

    <div id="clip-hero" class="clip" data-start="0.30" data-duration="8.50" data-track-index="1" data-track-kind="graphics">
      <div class="headline-wrap"><h1 id="headline-el" data-var-text="headline">{{headline}}</h1></div>
      <div class="accent-line"></div>
      <p class="sub" id="sub-el" data-var-text="subtitle">{{subtitle}}</p>
    </div>

    <div id="clip-meter" class="clip meter" data-start="1.00" data-duration="9.00" data-track-index="2" data-track-kind="graphics"></div>
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    var vars = window.__HYPER_VARS__ || {};
    document.documentElement.style.setProperty('--accent', vars.accentColor || '#2BD496');

    var meter = document.getElementById('clip-meter');
    for (var i = 0; i < 12; i++) {
      var b = document.createElement('div');
      b.className = 'bar' + (i >= 8 ? ' hot' : '');
      meter.appendChild(b);
    }

    var tl = gsap.timeline({ paused: true, defaults: { ease: 'power3.out' } });
    tl.from('#clip-header', { y: -16, opacity: 0.25, duration: 0.6 }, 0)
      .from('#headline-el', { yPercent: 40, duration: 0.9 }, 0.2)
      .from('.accent-line', { scaleX: 0.15, duration: 0.7 }, 0.5)
      .from('#sub-el', { y: 14, opacity: 0.2, duration: 0.7 }, 0.7)
      .to('.bar', {
        scaleY: function (idx) { return (32 + ((idx * 37) % 68)) / 100; },
        stagger: 0.05, duration: 0.9, yoyo: true, repeat: 4, ease: 'sine.inOut'
      }, 1.0)
      .to('#clip-hero', { opacity: 0.88, duration: 0.8 }, 8.0);

    window.__timelines['main'] = tl;
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: JSON.stringify(
        {
          headline: 'FRAME LOCKED',
          subtitle: 'Seekable GSAP 3 timeline composited deterministically on Android GPU.',
          accentColor: '#2BD496'
        },
        null,
        2
      ),
      aspectRatio: '9:16',
      fps: 30,
      durationSec: 10,
      seed: 133701,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [
        { id: 'bm-1', timeSec: 1.2, label: 'BEAT 1' },
        { id: 'bm-2', timeSec: 5.0, label: 'MID' }
      ],
      detectedLibraries: ['GSAP 3'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-word-captions',
    name: 'Word-by-Word Captions',
    category: 'Captions',
    description: 'High-contrast active-word highlighted vertical captions track.',
    clipSnippet: `<div id="clip-caption-block" class="clip" data-start="0.50" data-duration="4.50" data-track-index="2" data-track-kind="captions" style="position:absolute;left:10%;right:10%;bottom:14%;text-align:center;font-size:44px;font-weight:800;color:#F4F3F0;background:rgba(17,17,16,0.85);padding:16px;border:1px solid #34322F;">EVERY FRAME LOCKED</div>`,
    projectTemplate: {
      id: 'tpl-word-captions',
      name: 'Word-by-Word Captions',
      updatedAt: 1730000000500,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #141413; color: #F4F3F0; font-family: 'Inter', sans-serif; }
    .stage { width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: center; padding: 10vw; gap: 6vw; }
    .cap-line { font-size: 9vw; font-weight: 700; line-height: 1.18; display: flex; flex-wrap: wrap; gap: 2.5vw; }
    .word { padding: 0.5vw 2vw; border-radius: 6px; background: #22211F; color: #A6A49E; }
  </style>
</head>
<body data-composition-id="main" data-duration="8" data-fps="30">
  <div class="stage">
    <div id="clip-cap-1" class="clip cap-line" data-start="0.00" data-duration="4.00" data-track-index="0" data-track-kind="captions">
      <span class="word w1">WRITE</span>
      <span class="word w2">HTML.</span>
      <span class="word w3">RENDER</span>
      <span class="word w4">MP4.</span>
    </div>
    <div id="clip-cap-2" class="clip cap-line" data-start="4.00" data-duration="4.00" data-track-index="0" data-track-kind="captions">
      <span class="word w5">ZERO</span>
      <span class="word w6">DROPPED</span>
      <span class="word w7">FRAMES</span>
      <span class="word w8">ON</span>
      <span class="word w9">ANDROID.</span>
    </div>
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    var tl = gsap.timeline({ paused: true });
    var words = ['.w1','.w2','.w3','.w4','.w5','.w6','.w7','.w8','.w9'];
    words.forEach(function (sel, i) {
      var t = i * 0.8;
      tl.to(sel, { backgroundColor: '#2BD496', color: '#07291D', scale: 1.06, duration: 0.25 }, t)
        .to(sel, { backgroundColor: '#2A2927', color: '#F4F3F0', scale: 1.0, duration: 0.25 }, t + 0.6);
    });
    window.__timelines['main'] = tl;
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: '{}',
      aspectRatio: '9:16',
      fps: 30,
      durationSec: 8,
      seed: 22201,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: ['GSAP 3'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-data-chart',
    name: 'Animated Data Bar Chart',
    category: 'Data',
    description: 'HyperFrames catalog-inspired animated comparison bars with tabular numbers.',
    clipSnippet: `<div id="clip-stat-pill" class="clip" data-start="1.00" data-duration="5.00" data-track-index="1" data-track-kind="graphics" style="position:absolute;left:8%;bottom:18%;padding:14px 18px;background:#22211F;border:1px solid #34322F;color:#2BD496;font-family:'IBM Plex Mono',monospace;font-size:28px;">60.0 FPS LOCKED</div>`,
    projectTemplate: {
      id: 'tpl-data-chart',
      name: 'Animated Data Bar Chart',
      updatedAt: 1730000000800,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #1A1918; color: #F4F3F0; font-family: 'Inter', sans-serif; }
    .wrap { width: 100vw; height: 100vh; padding: 8vh 7vw; display: flex; flex-direction: column; justify-content: space-between; }
    .kicker { font-family: 'IBM Plex Mono', monospace; font-size: 2.4vh; color: #2BD496; letter-spacing: 0.12em; }
    h2 { font-size: 6vh; font-weight: 700; margin-top: 1.5vh; }
    .bars { display: flex; flex-direction: column; gap: 3.5vh; }
    .row { display: grid; grid-template-columns: 28% 1fr 18%; align-items: center; gap: 3vw; font-family: 'IBM Plex Mono', monospace; font-size: 2.6vh; }
    .track { height: 4.5vh; background: #2A2927; border: 1px solid #34322F; overflow: hidden; }
    .fill { height: 100%; width: 100%; background: #4BA3D2; transform: scaleX(0); transform-origin: left center; will-change: transform; }
    .fill.lead { background: #2BD496; }
  </style>
</head>
<body data-composition-id="main" data-duration="8" data-fps="30">
  <div class="wrap">
    <div id="clip-title" class="clip" data-start="0.00" data-duration="8.00" data-track-index="0" data-track-kind="graphics">
      <div class="kicker" id="chart-kicker">{{kicker}}</div>
      <h2 id="chart-title" data-var-text="title">{{title}}</h2>
    </div>
    <div id="clip-bars" class="clip bars" data-start="0.50" data-duration="7.50" data-track-index="1" data-track-kind="graphics">
      <div class="row"><span>GPU FENCE</span><div class="track"><div class="fill lead" data-w="96%"></div></div><span class="val">96%</span></div>
      <div class="row"><span>OFFLINE CDN</span><div class="track"><div class="fill" data-w="100%"></div></div><span class="val">100%</span></div>
      <div class="row"><span>AUDIO SYNC</span><div class="track"><div class="fill" data-w="99%"></div></div><span class="val">99%</span></div>
    </div>
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    var tl = gsap.timeline({ paused: true, defaults: { ease: 'power3.out' } });
    tl.from('#clip-title', { y: 24, opacity: 0, duration: 0.6 }, 0);
    document.querySelectorAll('.fill').forEach(function (el, idx) {
      tl.to(el, { scaleX: (parseFloat(el.getAttribute('data-w')) || 0) / 100, duration: 1.4 }, 0.7 + idx * 0.35);
    });
    window.__timelines['main'] = tl;
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: JSON.stringify({ kicker: 'BENCHMARK PROFILE', title: 'ON-DEVICE PIPELINE' }, null, 2),
      aspectRatio: '16:9',
      fps: 30,
      durationSec: 8,
      seed: 30301,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: ['GSAP 3'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-shader-transition',
    name: 'GLSL Shader Transition Reel',
    category: 'Shaders',
    description: 'Uses bundled offline hyper-shaders.js (Domain Warp + SDF Iris) at 60 FPS.',
    clipSnippet: `<div id="clip-badge-shader" class="clip" data-start="0.50" data-duration="5.00" data-track-index="1" data-track-kind="graphics" style="position:absolute;left:6%;bottom:10%;padding:12px 18px;background:#1A1918;border:1px solid #2BD496;color:#F4F3F0;font-family:'IBM Plex Mono',monospace;">WEBGL SHADER TRANSITION</div>`,
    projectTemplate: {
      id: 'tpl-shader-transitions',
      name: 'GLSL Shader Transition Reel',
      updatedAt: 1730000001000,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="/vendor/hyper-shaders.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #111110; color: #F4F3F0; font-family: 'Inter', sans-serif; }
    canvas { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
    .hud {
      position: fixed; left: 6vw; bottom: 8vh; padding: 2.2vh 3vw;
      background: rgba(26, 25, 24, 0.82); border: 1px solid #34322F; border-radius: 6px;
    }
    .k { font-family: 'IBM Plex Mono', monospace; font-size: 2vh; color: #2BD496; }
    .v { font-size: 4vh; font-weight: 700; margin-top: 0.8vh; }
  </style>
</head>
<body data-composition-id="main" data-duration="8" data-fps="30">
  <canvas id="shader-canvas"></canvas>
  <div id="clip-hud" class="clip hud" data-start="0.30" data-duration="7.20" data-track-index="1" data-track-kind="graphics">
    <div class="k">OFFLINE WEBGL // DOMAIN-WARP + IRIS</div>
    <div class="v" id="shader-title" data-var-text="title">{{title}}</div>
  </div>
  <script>
    var canvas = document.getElementById('shader-canvas');
    var runnerA = window.HyperShaders.createRunner(canvas, 'domain-warp', { fromColor: '#1A1918', toColor: '#12382B', accentColor: '#2BD496' });
    var runnerB = window.HyperShaders.createRunner(canvas, 'sdf-iris', { fromColor: '#12382B', toColor: '#1C2E3A', accentColor: '#4BA3D2' });

    function drawAt(tSec) {
      if (tSec < 4.0) {
        runnerA.render(tSec / 4.0);
      } else {
        runnerB.render((tSec - 4.0) / 4.0);
      }
    }
    if (window.__HYPERDROID__) {
      window.__HYPERDROID__.onSeek(drawAt);
    }
    drawAt(0);
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: JSON.stringify({ title: 'GLSL TRANSITION CORE' }, null, 2),
      aspectRatio: '16:9',
      fps: 30,
      durationSec: 8,
      seed: 420088,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: ['WebGL / GLSL'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-glsl-three',
    name: '3D Torus Knot (Three.js)',
    category: 'Shaders',
    description: 'Three.js 3D mesh with GLSL fragment shader and frosted HUD card.',
    clipSnippet: `<div id="clip-lower-third" class="clip" data-start="0.50" data-duration="5.00" data-track-index="1" data-track-kind="graphics" style="position:absolute;left:6%;bottom:8%;padding:16px 22px;background:rgba(26,25,24,0.85);border-left:4px solid #2BD496;color:#F4F3F0;">LOWER THIRD</div>`,
    projectTemplate: {
      id: 'tpl-glsl-three',
      name: '3D Torus Knot + GLSL (Three.js)',
      updatedAt: 1730000001500,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #111110; font-family: 'Inter', sans-serif; color: #F4F3F0; }
    canvas { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
    .hud {
      position: fixed; left: 5vw; bottom: 6vh; padding: 2.2vh 2.8vw;
      background: rgba(26, 25, 24, 0.88);
      border: 1px solid rgba(43, 212, 150, 0.65);
      border-radius: 8px;
      max-width: 72vw;
    }
    .hud-k { font-family: 'IBM Plex Mono', monospace; font-size: 1.8vh; color: #2BD496; letter-spacing: 0.14em; margin-bottom: 0.8vh; }
    .hud-v { font-size: 3.6vh; font-weight: 700; }
  </style>
</head>
<body data-composition-id="main" data-duration="10" data-fps="30">
  <div id="clip-hud-three" class="clip hud" data-start="0.00" data-duration="10.00" data-track-index="1" data-track-kind="graphics">
    <div class="hud-k">GPU VIRTUAL DISPLAY + GLSL</div>
    <div class="hud-v" id="title-hud" data-var-text="title">{{title}}</div>
  </div>
  <script>
    function bootThree() {
      if (!window.THREE) {
        window.addEventListener('hyperdroid:three-ready', bootThree, { once: true });
        return;
      }
      var THREE = window.THREE;
      var scene = new THREE.Scene();
      var camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
      camera.position.z = 3.2;

      var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.setPixelRatio(1);
      document.body.insertBefore(renderer.domElement, document.body.firstChild);

      var uniforms = { u_time: { value: 0 } };
      var mat = new THREE.ShaderMaterial({
        uniforms: uniforms,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float u_time; varying vec2 vUv; void main(){ vec2 p = vUv * 2.0 - 1.0; float d = length(p); float w = 0.5 + 0.5 * sin(d * 10.0 - u_time * 3.0); vec3 col = mix(vec3(0.07,0.08,0.07), vec3(0.17,0.83,0.59), smoothstep(0.55, 0.98, w) * (1.0 - d * 0.55)); gl_FragColor = vec4(col, 1.0); }'
      });
      var mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(0.85, 0.24, 128, 24), mat);
      scene.add(mesh);

      function drawAt(tSec) {
        uniforms.u_time.value = tSec;
        mesh.rotation.x = tSec * 0.55;
        mesh.rotation.y = tSec * 0.85;
        renderer.render(scene, camera);
      }
      if (window.__HYPERDROID__) window.__HYPERDROID__.onSeek(drawAt);
      drawAt(0);
    }
    bootThree();
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: JSON.stringify({ title: 'SHADER CORE 01' }, null, 2),
      aspectRatio: '16:9',
      fps: 30,
      durationSec: 10,
      seed: 420099,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: ['Three.js', 'WebGL / GLSL', 'CSS Backdrop Filter'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-amv-overlay',
    name: 'AMV Alpha Layer 0 Overlay',
    category: 'Overlay',
    description: 'Transparent WebView HUD designed to composite above native MP4 footage.',
    clipSnippet: `<div id="clip-amv-tag" class="clip" data-start="0.00" data-duration="4.00" data-track-index="1" data-track-kind="graphics" style="position:absolute;top:6%;left:6%;padding:10px 16px;background:rgba(26,25,24,0.8);border:1px solid #2BD496;color:#F4F3F0;font-family:'IBM Plex Mono',monospace;">AMV OVERLAY</div>`,
    projectTemplate: {
      id: 'tpl-amv-overlay',
      name: 'AMV Transparent HUD Overlay',
      updatedAt: 1730000002000,
      codeMode: 'single-html',
      singleHtml: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: transparent !important;
      font-family: 'Inter', sans-serif; color: #F4F3F0;
    }
    .overlay {
      position: relative; width: 100vw; height: 100vh;
      padding: 6vw; display: flex; flex-direction: column; justify-content: space-between;
    }
    .reticle {
      border: 1px solid rgba(43, 212, 150, 0.85);
      padding: 2.5vw 3.5vw;
      background: rgba(26, 25, 24, 0.78);
      display: flex; justify-content: space-between; font-family: 'IBM Plex Mono', monospace; font-size: 3vw;
    }
    .lyric-box {
      background: rgba(26, 25, 24, 0.86);
      border-left: 5px solid #2BD496;
      padding: 4vw;
    }
    .lyric { font-size: 7.5vw; font-weight: 700; line-height: 1.05; text-transform: uppercase; }
    .meta { margin-top: 2vw; font-family: 'IBM Plex Mono', monospace; font-size: 3vw; color: #2BD496; }
  </style>
</head>
<body data-composition-id="main" data-duration="12" data-fps="30">
  <div class="overlay">
    <div id="clip-reticle" class="clip reticle" data-start="0.00" data-duration="12.00" data-track-index="0" data-track-kind="graphics">
      <span>LAYER 1 // ALPHA OVERLAY</span>
      <span>128 BPM</span>
    </div>
    <div id="clip-lyric" class="clip lyric-box" data-start="0.40" data-duration="11.00" data-track-index="1" data-track-kind="captions">
      <div class="lyric" id="lyric-main">ZERO BLACK FRAMES</div>
      <div class="meta">COMPOSITED OVER ./bg1.mp4</div>
    </div>
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    var tl = gsap.timeline({ paused: true });
    tl.from('#clip-reticle', { y: -30, opacity: 0, duration: 0.6 }, 0)
      .from('#clip-lyric', { x: -60, opacity: 0, duration: 0.7, ease: 'power3.out' }, 0.4)
      .to('#lyric-main', { scale: 1.04, duration: 0.25, yoyo: true, repeat: 7, repeatDelay: 1.0 }, 1.0);
    window.__timelines['main'] = tl;
  </script>
</body>
</html>`,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: '{}',
      aspectRatio: '9:16',
      fps: 30,
      durationSec: 12,
      seed: 90901,
      transparentOverlay: true,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [
        { id: 'bm-amv-1', timeSec: 1.0, label: 'KICK' },
        { id: 'bm-amv-2', timeSec: 2.25, label: 'SNARE' }
      ],
      detectedLibraries: ['GSAP 3'],
      sourceOrigin: 'template'
    }
  },
  {
    id: 'blk-css-keyframes',
    name: 'Pure CSS Keyframes (1:1)',
    category: 'CSS',
    description: 'Zero-JS CSS @keyframes composition proving Web Animations API time-lock.',
    clipSnippet: `<div id="clip-css-card" class="clip" data-start="0.00" data-duration="4.00" data-track-index="0" data-track-kind="graphics" style="padding:18px;border:1px solid #2BD496;background:#22211F;color:#F4F3F0;">CSS CARD</div>`,
    projectTemplate: {
      id: 'tpl-css-keyframes',
      name: 'Pure CSS Keyframes (1:1)',
      updatedAt: 1730000003000,
      codeMode: 'split-tabs',
      singleHtml: '',
      indexHtml: `<div class="canvas-square" data-composition-id="main" data-duration="8" data-fps="30">
  <div id="clip-ring" class="clip grid-ring" data-start="0.00" data-duration="8.00" data-track-index="0" data-track-kind="graphics"></div>
  <div id="clip-title-card" class="clip title-block" data-start="0.50" data-duration="7.00" data-track-index="1" data-track-kind="graphics">
    <div class="kicker">CSS KEYFRAMES HARVESTER</div>
    <div class="main">1:1 SQUARE LOCK</div>
  </div>
</div>`,
      styleCss: `html, body {
  margin: 0; padding: 0; width: 100%; height: 100%;
  background: #1A1918; color: #F4F3F0;
  font-family: 'Inter', sans-serif;
}
.canvas-square {
  width: 100vw; height: 100vh; position: relative;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid #34322F; overflow: hidden;
}
.grid-ring {
  position: absolute; width: 62vmin; height: 62vmin;
  border: 4px solid #2BD496;
  animation: spinStep 8s linear infinite;
}
.title-block {
  position: relative; z-index: 2; text-align: center;
  background: #22211F; border: 1px solid #75726B; padding: 5vmin 7vmin;
  animation: pulseSlide 4s ease-in-out infinite alternate;
}
.kicker { font-family: 'IBM Plex Mono', monospace; font-size: 2.6vmin; color: #2BD496; letter-spacing: 0.14em; margin-bottom: 1.5vmin; }
.main { font-size: 6.5vmin; font-weight: 700; }
@keyframes spinStep {
  from { transform: rotate(0deg) scale(0.92); }
  to { transform: rotate(360deg) scale(1.08); }
}
@keyframes pulseSlide {
  from { transform: translateY(2vmin); }
  to { transform: translateY(-2vmin); }
}`,
      scriptJs: '// Pure CSS @keyframes synced automatically via document.getAnimations().',
      variablesJson: '{}',
      aspectRatio: '1:1',
      fps: 30,
      durationSec: 8,
      seed: 77711,
      transparentOverlay: false,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: ['CSS Animations'],
      sourceOrigin: 'template'
    }
  }
];
