import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const publicVendor = path.join(rootDir, 'public', 'vendor');
const androidVendor = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'vendor');
const targets = [publicVendor];

if (fs.existsSync(path.join(rootDir, 'android', 'app', 'src', 'main'))) {
  targets.push(androidVendor);
}

for (const dir of targets) {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
}

function copyFileToTargets(srcPath, relDest) {
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing vendor source: ${srcPath}`);
  }
  for (const dir of targets) {
    const dest = path.join(dir, relDest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(srcPath, dest);
  }
}

function writeTextToTargets(relDest, content) {
  for (const dir of targets) {
    const dest = path.join(dir, relDest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
  }
}

function extractExportedTemplateString(tsPath, exportName) {
  if (!fs.existsSync(tsPath)) return null;
  const tsContent = fs.readFileSync(tsPath, 'utf8');
  const re = new RegExp(`export const ${exportName}\\s*=\\s*(String\\.raw)?\\\`([\\s\\S]*?)\\\`;\\s*$`);
  const match = tsContent.match(re);
  if (!match) return null;
  if (match[1] === 'String.raw') return match[2];
  return match[2].replace(/\\`/g, '`').replace(/\\\$/g, '$').replace(/\\\\/g, '\\');
}

// 1. GSAP 3 + TextPlugin + MotionPathPlugin
copyFileToTargets(path.join(rootDir, 'node_modules', 'gsap', 'dist', 'gsap.min.js'), 'gsap.min.js');
copyFileToTargets(path.join(rootDir, 'node_modules', 'gsap', 'dist', 'TextPlugin.min.js'), 'TextPlugin.min.js');
copyFileToTargets(path.join(rootDir, 'node_modules', 'gsap', 'dist', 'MotionPathPlugin.min.js'), 'MotionPathPlugin.min.js');

// 2. Three.js stable UMD offline bundle (window.THREE)
const threeMinSrc = path.join(rootDir, 'node_modules', 'three', 'build', 'three.min.js');
copyFileToTargets(threeMinSrc, 'three.min.js');
for (const dir of targets) {
  for (const staleFile of ['three.module.min.js', 'three.core.min.js']) {
    const stalePath = path.join(dir, staleFile);
    if (fs.existsSync(stalePath)) {
      fs.unlinkSync(stalePath);
    }
  }
}

// 3. Anime.js + Lottie-Web
copyFileToTargets(path.join(rootDir, 'node_modules', 'animejs', 'lib', 'anime.min.js'), 'anime.min.js');
copyFileToTargets(path.join(rootDir, 'node_modules', 'lottie-web', 'build', 'player', 'lottie.min.js'), 'lottie.min.js');

// 4. Clean CSS Reset
const resetCss = `*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
img, svg, video, canvas { display: block; max-width: 100%; }
`;
writeTextToTargets('reset.css', resetCss);

// 5. Offline Font Pack (IBM Plex Mono + Inter)
const monoDir = path.join(rootDir, 'node_modules', '@fontsource', 'ibm-plex-mono', 'files');
const monoFiles = [
  ['ibm-plex-mono-latin-400-normal.woff2', 'ibm-plex-mono-400.woff2'],
  ['ibm-plex-mono-latin-500-normal.woff2', 'ibm-plex-mono-500.woff2'],
  ['ibm-plex-mono-latin-700-normal.woff2', 'ibm-plex-mono-700.woff2']
];
for (const [srcName, destName] of monoFiles) {
  const srcFile = path.join(monoDir, srcName);
  if (fs.existsSync(srcFile)) copyFileToTargets(srcFile, path.join('fonts', destName));
}

const interDir = path.join(rootDir, 'node_modules', '@fontsource', 'inter', 'files');
const interFiles = [
  ['inter-latin-400-normal.woff2', 'inter-400.woff2'],
  ['inter-latin-500-normal.woff2', 'inter-500.woff2'],
  ['inter-latin-600-normal.woff2', 'inter-600.woff2'],
  ['inter-latin-700-normal.woff2', 'inter-700.woff2']
];
for (const [srcName, destName] of interFiles) {
  const srcFile = path.join(interDir, srcName);
  if (fs.existsSync(srcFile)) copyFileToTargets(srcFile, path.join('fonts', destName));
}

const jetBrainsDir = path.join(rootDir, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const jetBrainsFiles = [
  ['jetbrains-mono-latin-400-normal.woff2', 'jetbrains-mono-400.woff2'],
  ['jetbrains-mono-latin-500-normal.woff2', 'jetbrains-mono-500.woff2'],
  ['jetbrains-mono-latin-600-normal.woff2', 'jetbrains-mono-600.woff2'],
  ['jetbrains-mono-latin-700-normal.woff2', 'jetbrains-mono-700.woff2']
];
for (const [srcName, destName] of jetBrainsFiles) {
  const srcFile = path.join(jetBrainsDir, srcName);
  if (fs.existsSync(srcFile)) copyFileToTargets(srcFile, path.join('fonts', destName));
}

const offlineFontsCss = `@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('./fonts/inter-400.woff2') format('woff2');
}
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url('./fonts/inter-500.woff2') format('woff2');
}
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url('./fonts/inter-600.woff2') format('woff2');
}
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('./fonts/inter-700.woff2') format('woff2');
}
@font-face {
  font-family: 'IBM Plex Mono';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('./fonts/ibm-plex-mono-400.woff2') format('woff2');
}
@font-face {
  font-family: 'IBM Plex Mono';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url('./fonts/ibm-plex-mono-500.woff2') format('woff2');
}
@font-face {
  font-family: 'IBM Plex Mono';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('./fonts/ibm-plex-mono-700.woff2') format('woff2');
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('./fonts/jetbrains-mono-400.woff2') format('woff2');
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url('./fonts/jetbrains-mono-500.woff2') format('woff2');
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url('./fonts/jetbrains-mono-600.woff2') format('woff2');
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('./fonts/jetbrains-mono-700.woff2') format('woff2');
}
`;
writeTextToTargets('offline-fonts.css', offlineFontsCss);

// 6. Export hyper-sandbox.js and hyper-shaders.js
const sandboxCode = extractExportedTemplateString(
  path.join(rootDir, 'src', 'engine', 'hyperSandboxSource.ts'),
  'HYPER_SANDBOX_SCRIPT'
);
if (!sandboxCode) {
  throw new Error('Failed to extract HYPER_SANDBOX_SCRIPT from src/engine/hyperSandboxSource.ts');
}
writeTextToTargets('hyper-sandbox.js', sandboxCode);

const shadersCode = extractExportedTemplateString(
  path.join(rootDir, 'src', 'engine', 'shaderTransitions.ts'),
  'HYPER_SHADERS_SCRIPT'
);
if (!shadersCode) {
  throw new Error('Failed to extract HYPER_SHADERS_SCRIPT from src/engine/shaderTransitions.ts');
}
writeTextToTargets('hyper-shaders.js', shadersCode);

// Verify critical offline bundles exist and are non-trivial (> 50 KB)
for (const dir of targets) {
  for (const requiredFile of ['three.min.js', 'gsap.min.js']) {
    const filePath = path.join(dir, requiredFile);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size <= 50_000) {
      throw new Error(`Invalid or undersized offline vendor bundle: ${filePath}`);
    }
  }
}

console.log('[sync-vendor] Synced offline vendor assets to:', targets.join(', '));
