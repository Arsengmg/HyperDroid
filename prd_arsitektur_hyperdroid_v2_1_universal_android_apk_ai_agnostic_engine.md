# Product Requirements Document (PRD): HyperDroid v2.1
**Working Title:** HyperDroid — Universal AI-Agnostic Mobile Code-to-Video Engine  
**Primary Deliverable:** Standalone Installable Android APK (`hyperdroid-universal-release.apk`)  
**Target Platform:** Android Universal (Min SDK 26 / Android 8.0+, Target SDK 35 / Android 15)  
**Core Mandate:** Code from Any AI/Agent -> 100% Local On-Device Rendering -> Constant Frame Rate (CFR) MP4 -> Zero Silent Failures  
**Status:** Production Architecture Blueprint v2.1

---

## 1. Visi & Model Alur Kerja ("AI Mana Saja -> Render di APK")
**HyperDroid** adalah aplikasi Android (`.apk`) mandiri yang berfungsi sebagai **Universal Local Video Render Engine**. Pengguna tidak terikat pada satu ekosistem AI tertentu:

```text
[AI / Agentic AI Mana Saja]                    [HyperDroid APK di HP]
- Gemini / ChatGPT / Claude (HP/Web)  --Copy-->  1. Smart Paste / ZIP Import
- Antigravity / Cursor / Claude Code  --Push-->  2. Auto-Adapter & Offline CDN Map
- HyperFrames Project Folder          --ZIP--->  3. Preview & Attach Audio/Video Lokal
                                                 4. Hardware GPU Render -> MP4 Galeri
```

### Mengapa Arsitektur v2.1 Menutup Seluruh Celah Teknis?
1. **AI-Agnostic Tolerance (Anti-Kode AI Beda-Beda):** Kode dari ChatGPT, Claude, Gemini, atau Antigravity sering memakai gaya berbeda (kadang `gsap.to()`, kadang CSS `@keyframes`, kadang `requestAnimationFrame`, kadang memanggil link CDN eksternal). HyperDroid membungkus semuanya otomatis lewat **Auto-Timeline Harvester** dan **Offline CDN Interceptor**.
2. **True CFR (Anti-Audio Desync & Patah-Patah):** Menggunakan OpenGL ES 3.0 + `EGLExt.eglPresentationTimeANDROID` sehingga durasi tiap *frame* terkunci presisi di tingkat nanodetik.
3. **Full GPU Compositor (Anti-WebGL / CSS 3D Blank):** Menjalankan `WebView` di dalam `VirtualDisplay` + `Presentation` agar Three.js, shader GLSL, `backdrop-filter`, dan `mix-blend-mode` dirender penuh oleh GPU HP.
4. **Native Video Layer 0 (Siap AMV / Klip Footage):** Klip video latar belakang `.mp4` di-*decode* langsung di *hardware* tanpa *frame* hitam.
5. **Chunked Checkpoint & Thermal Guard:** Render panjang dipecah per segmen agar tahan banting terhadap pembersihan RAM Android, *thermal throttling*, dan perbedaan *encoder* antar merek HP.

---

## 2. Lapisan Universal AI-Agnostic Ingestion (Inti Fitur BYO-Code)

### 2.1. Empat Jalur Masuk Kode di Dalam APK
1. **Smart Clipboard Paste (Tercepat dari Chat AI di HP):**
   * Tombol satu ketuk **Paste Code from AI**.
   * **Auto-Markdown Extractor:** Jika pengguna menyalin seluruh balasan chat AI (lengkap dengan teks penjelasan dan blok kode), mesin otomatis mengekstrak blok HTML/CSS/JS yang valid tanpa perlu memotong teks secara manual.
   * Mendukung **Single-File HTML** (paling umum dari Gemini/Claude/ChatGPT) maupun **3-Tab terpisah** (`index.html`, `style.css`, `script.js`).
2. **Import `.zip` / `.hfproj.zip`:** Impor langsung paket proyek multi-file (termasuk aset lokal) dari Antigravity, Cursor, atau HyperFrames PC lewat *file picker* Android.
3. **Wi-Fi / ADB Direct Push:** Endpoint HTTP lokal di APK agar *agentic AI* di PC bisa mengirim folder proyek langsung ke HP via satu perintah terminal.
4. **Built-in "Copy Prompt for Any AI" Generator:**
   * Di dalam APK tersedia tombol **Copy AI Prompt** yang otomatis menyalin instruksi standar (berisi rasio layar, durasi target, daftar aset lokal yang sudah dipilih pengguna seperti `./audio.mp3` atau `./clip1.mp4`, serta *library* yang tersedia *offline*).
   * Pengguna tinggal menempelkan *prompt* tersebut ke AI favoritnya, lalu menempelkan hasilnya kembali ke HyperDroid.

### 2.2. Local Media Alias Manager
Karena *chatbot* AI biasa tidak bisa membundel file MP3/MP4 besar di dalam teks kode:
* Pengguna memilih file lokal dari penyimpanan HP (**Audio BGM**, **SFX**, **Gambar**, **Klip Video Latar**).
* APK otomatis memasangkannya ke alamat alias standar yang bersih di `WebViewAssetLoader` (misal `./audio.mp3`, `./bg1.mp4`, `./cover.png`, `./font.ttf`) sehingga kode dari AI mana pun langsung terhubung tanpa perlu repot menulis path Android yang rumit.

### 2.3. Offline CDN Interceptor (Zero-Network Failure)
Banyak AI secara otomatis menulis tag `<script src="https://cdnjs.cloudflare.com/...">` atau `<script src="https://unpkg.com/...">`. Saat HP sedang *offline* atau koneksi lambat, render akan gagal jika tidak dicegat.
* `WebViewAssetLoader` mencegat permintaan ke URL CDN populer dan langsung menyajikan salinan lokal yang sudah dibundel di dalam APK (`assets/vendor/`):
  * **GSAP 3 Core + TextPlugin + MotionPath**
  * **Three.js (Core + Orbit/Basic Helpers)**
  * **Anime.js & Lottie-Web**
  * **Tailwind Play Runtime / Reset CSS**
  * **Bundled Display & Editorial Fonts** (Sans-Serif tebal, Serif editorial, Kaligrafi/Script, Monospace) sebagai *fallback* instan jika Google Fonts tidak terjangkau.

### 2.4. Auto-Timeline Harvester & Deterministic Sandbox (`hyper-sandbox.js`)
Disuntikkan otomatis pada `onPageStarted` agar kode dari AI yang **tidak tahu-menahu soal HyperDroid** tetap ter-render 100% deterministik:
1. **Priority 1 (Explicit API):** Jika proyek mendaftarkan `window.__timelines` atau `window.__HYPERDROID__.seekTo(t)`, jalankan langsung.
2. **Priority 2 (GSAP Auto-Harvest):** Jika kode memakai `gsap.to(...)` / `gsap.timeline()` biasa tanpa mendaftarkan apa pun, *sandbox* otomatis membekukan `gsap.globalTimeline.pause()` lalu menggeser `gsap.globalTimeline.time(t, false)` di setiap *frame*.
3. **Priority 3 (CSS & Universal Virtual Clock):**
   * Membajak `Date.now()`, `performance.now()`, dan `requestAnimationFrame()` agar mengembalikan waktu virtual $t = i / F$.
   * Menangkap seluruh animasi CSS (`document.getAnimations()`), men-pause semuanya, lalu menyinkronkan `anim.currentTime = t * 1000`.
   * Membajak `Math.random()` menggunakan Mulberry32 *seeded PRNG* agar partikel acak 100% identik antara *preview* dan MP4 akhir.
   * Menyediakan durasi otomatis (*auto-detect* dari panjang `gsap.globalTimeline.duration()` atau panjang file audio, dengan *override* manual di UI).

---

## 3. Enam Pilar Mesin Render Lokal (Zero-Loophole Engine)

### Pilar 1: `VirtualDisplay` + `Presentation` WebView (Full GPU Compositor)
Membuat `VirtualDisplay` tersembunyi pada resolusi target eksak (dengan `densityDpi = 160` agar skala selalu $1.0\times$ seragam di semua merek HP) lalu menempelkan `WebView` berlatar transparan di dalam jendela `Presentation`. Seluruh Three.js/WebGL, shader GLSL, CSS 3D, dan `backdrop-filter` berjalan penuh di GPU tanpa *frame* hitam.

### Pilar 2: OpenGL ES 3.0 Dual-Layer Compositor + Explicit EGL PTS (True CFR)
* **Layer 0 (Native Video Background):** Klip MP4 latar belakang di-*decode* di *hardware* via `MediaCodec` -> `SurfaceTexture`.
* **Layer 1 (Transparent WebView Overlay):** Kode HTML/CSS/GSAP/WebGL dikomposisi dengan *alpha blending* tepat di atas Layer 0 oleh GPU.
* **Explicit Timestamp Stamping:** Menanamkan cap waktu nanodetik presisi via `EGLExt.eglPresentationTimeANDROID`:
  $$\text{PTS}_{\text{ns}}(i) = \left\lfloor \frac{i \times 10^9}{F} \right\rfloor$$

### Pilar 3: 3-Stage Deterministic Frame Fence + Watchdog ($5000\text{ ms}$)
Setiap *frame* $i$ melewati 3 gerbang sinkronisasi:
1. **JS Compute Fence:** `seekTo(t)` -> tunggu *microtasks*, *image decode*, `gl.finish()`, dan 2 siklus `rAF`.
2. **Chromium Compositor Fence:** `webView.postVisualStateCallback(frameId)`.
3. **GL Surface Latch Fence:** Tunggu `SurfaceTexture.OnFrameAvailableListener` (dengan *smart dirty-frame fallback* untuk *frame* statis agar tidak pernah *hang*).
* **Watchdog:** Memutus eksekusi secara aman dalam $5\text{ detik}$ jika kode AI mengandung *infinite loop* lalu menampilkan pesan error baris JS yang jelas.

### Pilar 4: Chunked Checkpointed Rendering + Crash & Thermal Recovery
* **Segmen $10\text{ detik}$:** Render dipecah ke segmen sementara (`.seg_000.mp4`, `.seg_001.mp4`) lalu digabung *lossless* (*remux* tanpa *re-encode*) melalui `MediaMuxer`.
* **Auto-Recovery `onRenderProcessGone`:** Jika sistem mematikan proses `WebView`, `RenderForegroundService` otomatis membuat ulang `WebView` dan melanjutkan dari segmen terakhir yang belum selesai.
* **Adaptive Thermal Pacing:** Memantau `PowerManager.getCurrentThermalStatus()` untuk menyisipkan jeda dingin adaptif ($15\text{--}60\text{ ms}$) saat suhu masuk `MODERATE/SEVERE`.
* **Atomic MediaStore Commit:** Render selesai dan diverifikasi utuh di direktori *cache* dulu baru dipindahkan ke `Movies/HyperDroid/`.

### Pilar 5: Hardware Capability Probing & Rec.709 Color Accuracy
* Memindai `MediaCodecList` saat startup (prioritas *hardware encoder* H.264/HEVC, pembulatan dimensi kelipatan $16\text{ px}$, dan *fallback* otomatis ke `c2.android.avc.encoder` jika diperlukan).
* Menyematkan metadata `COLOR_STANDARD_BT709`, `COLOR_RANGE_LIMITED`, dan `COLOR_TRANSFER_SDR_VIDEO` agar warna tidak pudar saat diunggah ke TikTok/Reels/YouTube.

### Pilar 6: Sample-Accurate 48kHz Multi-Track Audio Engine
* Mendukung 1 BGM Utama + Multi-SFX (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`).
* Decode ke PCM $48\text{ kHz}$ Stereo 16-bit -> *mix* dengan *soft-clipping limiter* -> potong eksak pada $S_{\text{total}} = \lfloor D \times 48000 \rfloor$ -> *encode* AAC-LC $256\text{ kbps}$ -> *mux* dengan *sync drift* $\le 10\text{ ms}$.

---

## 4. Spesifikasi Build & Output APK (Deliverable Wajib)

Proyek ini **wajib menghasilkan file `.apk` siap install** (bukan sekadar aplikasi web/PWA):

| Target Build | Perintah Build | Lokasi Output APK | Kegunaan |
| :--- | :--- | :--- | :--- |
| **Debug APK** | `npm run build && npx cap sync android && cd android && ./gradlew assembleDebug` | `android/app/build/outputs/apk/debug/app-debug.apk` | Pengujian cepat via `adb install -r` |
| **Signed Release APK** | `npm run build && npx cap sync android && cd android && ./gradlew assembleRelease` | `android/app/build/outputs/apk/release/hyperdroid-universal-v1.0.apk` | Pemakaian harian & distribusi bebas tanpa Play Store |

### Konfigurasi Wajib APK
* **ABI Split / Universal:** Mendukung `arm64-v8a` (utama) dan opsional `armeabi-v7a` jika dibutuhkan kompatibilitas luas; `useLegacyPackaging = false` untuk kesesuaian 16KB page size Android 15+.
* **Signing Config:** Menyediakan skrip pembuat *keystore* lokal (`keytool`) yang dibaca dari `keystore.properties` (di-`gitignore` agar kunci aman) sehingga *release APK* langsung bisa di-install di HP mana pun tanpa *warning* unsigned.
* **Optimasi Build di PC Host (i5-3470S / 10 GB RAM / ReviOS):**
  * `org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m`
  * `org.gradle.workers.max=2`
  * Uji langsung ke HP fisik via kabel USB ADB tanpa menjalankan Emulator Android di PC.

---

## 5. Fitur Studio UI di Dalam APK
* **Project Hub & Quick Paste:** Buat proyek baru dari *clipboard*, *starter template*, atau impor ZIP.
* **Pre-Flight Linter:** Audit aset hilang, resolusi $16\text{ px}$, kode berbahaya, dan ruang kosong penyimpanan ($3\times$ estimasi ukuran file) sebelum *render*.
* **Live Preview & Timeline Scrubber:** Rasio `9:16`, `16:9`, `21:9`, `1:1`, tombol *step frame*, dan **Tap-to-Sync** penanda ketukan/lirik.
* **Code Editor + Variable Inspector:** Edit cepat kode HTML/CSS/JS lewat CodeMirror 6 atau ubah teks/warna lewat form otomatis jika proyek memakai `variables.json`.
* **Preset Export & Telemetry HUD:** *Quick Draft* (`720p30`), *Social Pro* (`1080p30/60`), *Custom Pro*, dilengkapi monitor FPS *render*, suhu, RAM, dan progres segmen.

---

## 6. Struktur Folder Proyek

```text
hyperdroid/
├── prd.md                                   # Source of Truth v2.1 (Universal APK)
├── package.json                             # React 19, Vite, GSAP 3, Zustand, Capacitor 7
├── capacitor.config.ts
├── scripts/
│   └── build-apk.ps1                        # 1-command build web -> cap sync -> signed APK
├── src/
│   ├── components/
│   │   ├── ProjectHub.tsx                   # Quick Paste AI, Template, & ZIP Importer
│   │   ├── PromptGeneratorModal.tsx         # 1-Tap Copy Universal Prompt untuk AI mana saja
│   │   ├── MediaAliasManager.tsx            # Pilih audio/video/gambar lokal -> alias ./file
│   │   ├── PreviewStage.tsx                 # Preview responsif (9:16, 16:9, 21:9, 1:1)
│   │   ├── TimelineScrubber.tsx             # Play/pause, frame-step, Tap-to-Sync markers
│   │   ├── CodeEditorPane.tsx               # CodeMirror 6 + Auto-Extract Markdown Paste
│   │   └── ExportTelemetryModal.tsx         # Pre-flight audit, preset, live telemetry HUD
│   ├── engine/
│   │   ├── aiCodeNormalizer.ts              # Ekstrak kode dari chat AI & deteksi durasi/lib
│   │   ├── hyperSandbox.ts                  # Auto-Timeline Harvester, Virtual Clock, PRNG
│   │   ├── preflightAudit.ts                # Scanner aset, dimensi, & keamanan skrip
│   │   └── nativeBridge.ts                  # Typed Capacitor bridge
│   └── templates/                           # Starter templates siap render
└── android/app/src/main/
    ├── assets/vendor/                       # Bundled Offline GSAP, Three.js, Anime.js, Fonts
    └── java/com/hyperdroid/app/
        ├── MainActivity.kt
        ├── bridge/HyperRenderPlugin.kt
        ├── service/
        │   ├── RenderForegroundService.kt
        │   ├── ThermalGovernor.kt
        │   └── WifiSyncReceiver.kt
        ├── render/
        │   ├── OfflineCdnAssetHandler.kt    # Interceptor CDN -> assets/vendor/ lokal
        │   ├── CapabilityProber.kt
        │   ├── VirtualWebViewHost.kt
        │   ├── GlDualLayerCompositor.kt
        │   ├── NativeBgVideoDecoder.kt
        │   ├── ChunkedVideoEncoder.kt
        │   └── LosslessSegmentStitcher.kt
        └── audio/SampleAccurateAudioEngine.kt
```

---

## 7. Roadmap Eksekusi & Kriteria Lulus (Zero-Loophole Acceptance)

* **Milestone 1 — APK Shell, AI Code Normalizer, Sandbox & Media Alias (Hari 1–3):** Build APK pertama (`app-debug.apk`) berhasil terpasang di HP; tempel kode mentah GSAP dari chat AI apa saja langsung jalan mulus di *preview* tanpa internet.
* **Milestone 2 — Core GPU Pipeline (`VirtualDisplay` + OpenGL ES + EGL PTS) (Hari 4–8):** Render $10\text{ detik}$ ($1080\times 1920$, $30\text{fps}$) berisi GSAP + WebGL + `backdrop-filter` menghasilkan tepat $300$ *frame* CFR (`ffprobe` terverifikasi).
* **Milestone 3 — Multi-Track Audio, Foreground Service, Thermal & Crash Recovery (Hari 9–12):** Render $48\text{ detik}$ + MP3 tetap selesai saat layar terkunci dengan *sync drift* $< 15\text{ ms}$.
* **Milestone 4 — Native Layer 0 AMV, Wi-Fi Push & Signed Release APK (Hari 13–16):** Output `hyperdroid-universal-v1.0.apk` siap pakai; lolos 5 uji ketahanan (CFR Audit, Visual Parity, 10x Stress Test tanpa *memory leak*, Mid-Render Cancel, dan 100% Airplane Mode Test).