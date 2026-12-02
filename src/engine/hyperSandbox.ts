export { HYPER_SANDBOX_SCRIPT } from './hyperSandboxSource';

export interface SandboxClockConfig {
  seed: number;
  fps: number;
}

export function frameToTimeSec(frameIndex: number, fps: number): number {
  if (fps <= 0) return 0;
  return frameIndex / fps;
}

export function timeSecToFrame(timeSec: number, fps: number): number {
  if (fps <= 0 || timeSec <= 0) return 0;
  return Math.round(timeSec * fps);
}

export function formatSmpteTimecode(timeSec: number, fps: number): string {
  const safeSec = Math.max(0, timeSec);
  const safeFps = Math.max(1, Math.round(fps));
  const totalFrames = Math.floor(safeSec * safeFps + 1e-6);
  const frames = totalFrames % safeFps;
  const totalWholeSeconds = Math.floor(totalFrames / safeFps);
  const seconds = totalWholeSeconds % 60;
  const minutes = Math.floor(totalWholeSeconds / 60) % 60;
  const hours = Math.floor(totalWholeSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}
