# DESIGN.md: HyperDroid Studio Basalt & Phosphor Mobile NLE System

## 1. Visual Direction & Creative Reference
- **Design System:** Google Stitch `HyperDroid Studio` ("Chronos Kinetic", Obsidian Basalt & Phosphor Emerald Precision NLE), unified with HyperFrames deterministic code-to-video workflows.
- **Core Philosophy:** Deep OLED basalt/slate layered surfaces (`#090f15` -> `#0e141b` -> `#161c23` -> `#1a2027` -> `#242a32` -> `#2f353d`) create natural depth through tonal step changes and subtle `rgba(255,255,255,0.08)` micro-hairlines instead of heavy drop shadows or generic neon gradients.
- **Semantic Role Separation:**
  - **Phosphor Emerald (`#4edea3` / `#10b981`)**: Primary render/confirm actions, active playhead needle, and keyframe diamonds.
  - **Kinetic Cyan (`#4cd7f6`)**: Secondary hardware/technical registers, 48kHz DSP metrics, audio waveforms, and selection bounding chrome.
  - **Basalt Neutrals (`#161c23` - `#2f353d`)**: Track wells, clips, cards, and non-distracting monitor surround (`#090f15`).

## 2. Verified Design Tokens & WCAG AA Contrast Ratios
- `--surface-lowest`: `#090f15` (Top chrome, bottom nav, timeline track well, telemetry readout boxes)
- `--surface`: `#0e141b` (App shell canvas background)
- `--surface-low`: `#161c23` (Pathway cards, diagnostic tiles, audio channel strips)
- `--surface-container`: `#1a2027` (Ruler, active cards, transport bar)
- `--surface-high`: `#242a32` (Secondary buttons, track labels, clip blocks, segmented controls)
- `--surface-highest`: `#2f353d` (Icon wells, slider tracks, hover states)
- `--surface-bright`: `#343a41` (Pressed/focused surfaces)
- `--on-surface`: `#dde3ed` (14.93:1 on `#090f15`, 14.35:1 on `#0e141b`, 12.72:1 on `#1a2027`)
- `--on-surface-variant`: `#bbcabf` (10.85:1 on `#0e141b`, 9.62:1 on `#1a2027`, 8.48:1 on `#242a32`)
- `--outline`: `#86948a` (6.07:1 on `#090f15`, 5.83:1 on `#0e141b`, 4.56:1 on `#242a32`)
- `--outline-variant`: `#3c4a42` (Structural ghost hairline)
- `--primary`: `#4edea3` (11.28:1 on `#090f15`, 10.84:1 on `#0e141b`)
- `--primary-container`: `#10b981`
- `--on-primary`: `#003824` (7.73:1 on `#4edea3`, 5.20:1 on `#10b981`)
- `--on-primary-container`: `#042117` (6.70:1 on `#10b981`)
- `--tertiary`: `#4cd7f6` (10.89:1 on `#0e141b`, 9.66:1 on `#1a2027`)
- `--on-tertiary`: `#003640`
- `--error`: `#ffb4ab` (10.10:1 on `#161c23`, 5.51:1 on `#93000a`)
- `--error-container`: `#93000a`
- `--warn`: `#fbbf24`

## 3. Typography & Mobile Ergonomics
- **UI Sans:** `'Inter', system-ui, sans-serif` (offline bundled via `@fontsource/inter` and `vendor/offline-fonts.css`).
- **Timecode, Code & Telemetry Mono:** `'JetBrains Mono', 'IBM Plex Mono', ui-monospace, monospace` (offline bundled via `@fontsource/jetbrains-mono` + `font-variant-numeric: tabular-nums`).
- **Safe Area & Single-Row Locking:** Top header and transport/timecode strip enforce `flex-nowrap` with zero horizontal page overflow and full `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` compliance.
- **Touch Targets:** Compact transport/tool icons are `40x40px` minimum; primary buttons, navigation tabs, and form controls are `44px` minimum height.
- **Accessibility & Zero Slop:** Viewport allows user zoom (`viewport-fit=cover`, no `user-scalable=no`); zero external CDN links or placeholder images; frosted blur limited strictly to floating chrome (top bar, bottom nav, inspector sheet); live hardware/audio readouts reflect true state rather than synthetic random numbers.
