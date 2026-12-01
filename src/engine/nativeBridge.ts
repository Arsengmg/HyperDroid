import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  AspectRatioId,
  DeviceCapabilities,
  HyperProject,
  RenderConfig,
  RenderTelemetry,
  WifiServerState
} from '../types/project';

export interface NativeFrameCapturePayload {
  htmlContent: string;
  currentTimeSec: number;
  width: number;
  height: number;
  aspectRatio: AspectRatioId;
  fps: number;
  durationSec: number;
  transparentOverlay: boolean;
  fileName: string;
  mediaAliases: Array<{
    alias: string;
    uri: string;
    kind: string;
  }>;
}

export interface NativeFrameCaptureResult {
  saved: boolean;
  fileName: string;
  contentUri: string;
  displayPath: string;
  width: number;
  height: number;
  byteSize: number;
}

export interface HyperRenderPluginInterface {
  probeCapabilities(): Promise<DeviceCapabilities>;
  startRender(options: {
    jobId: string;
    htmlContent: string;
    config: RenderConfig;
    mediaAliases: Array<{
      alias: string;
      uri: string;
      kind: string;
      startTimeSec: number;
      volume: number;
      muted?: boolean;
      solo?: boolean;
    }>;
  }): Promise<{ jobId: string; started: boolean }>;
  cancelRender(options: { jobId: string }): Promise<{ cancelled: boolean }>;
  getRenderStatus(options: { jobId?: string }): Promise<RenderTelemetry>;
  startWifiPushServer(options: { port?: number }): Promise<WifiServerState>;
  stopWifiPushServer(): Promise<{ stopped: boolean }>;
  getWifiPushStatus(): Promise<WifiServerState>;
  pickLocalMedia(options: { kind: string }): Promise<{
    cancelled?: boolean;
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    durationSec?: number;
    uri?: string;
  }>;
  shareVideoUri(options: { uri: string; title?: string }): Promise<{ shared: boolean }>;
  saveImagePng(options: {
    base64Data: string;
    fileName: string;
  }): Promise<{ saved: boolean; contentUri: string; displayPath: string; byteSize: number }>;
  captureFramePng(options: NativeFrameCapturePayload): Promise<NativeFrameCaptureResult>;
  addListener(
    eventName: 'renderTelemetry',
    listenerFunc: (telemetry: RenderTelemetry) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'wifiProjectReceived',
    listenerFunc: (payload: {
      name: string;
      codeMode: 'single-html' | 'split-tabs';
      singleHtml?: string;
      indexHtml?: string;
      styleCss?: string;
      scriptJs?: string;
      variablesJson?: string;
      durationSec?: number;
      fps?: number;
    }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const HyperRenderNative = registerPlugin<HyperRenderPluginInterface>('HyperRender');

export const isAndroidNative = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export async function probeDeviceCapabilities(): Promise<DeviceCapabilities> {
  if (isAndroidNative()) {
    try {
      return await HyperRenderNative.probeCapabilities();
    } catch (err) {
      console.warn('[HyperDroid] Native capability probe failed:', err);
    }
  }
  return {
    isNative: false,
    platform: 'web',
    selectedCodec: 'WEB PREVIEW (APK Required for Hardware H.264/HEVC)',
    hardwareAccelerated: false,
    hevcSupported: false,
    maxWidth: 3840,
    maxHeight: 2160,
    freeStorageBytes: 0,
    totalRamBytes: 0,
    availRamBytes: 0,
    thermalStatus: 'NOT_APPLICABLE_WEB',
    androidSdkInt: 0
  };
}

export async function startNativeRenderJob(
  jobId: string,
  htmlContent: string,
  config: RenderConfig,
  project: HyperProject
): Promise<{ jobId: string; started: boolean }> {
  if (!isAndroidNative()) {
    throw new Error(
      'Hardware CFR MP4 encoding requires the installed Android APK. In Web Preview, use Export Project ZIP or Frame Snapshot.'
    );
  }
  return HyperRenderNative.startRender({
    jobId,
    htmlContent,
    config,
    mediaAliases: project.mediaAliases.map((m) => ({
      alias: m.alias,
      uri: m.uri,
      kind: m.kind,
      startTimeSec: m.startTimeSec ?? 0,
      volume: m.volume ?? 1.0,
      muted: Boolean(m.muted),
      solo: Boolean(m.solo)
    }))
  });
}

export async function cancelNativeRenderJob(jobId: string): Promise<void> {
  if (!isAndroidNative()) return;
  await HyperRenderNative.cancelRender({ jobId });
}

export async function startWifiPushServer(): Promise<WifiServerState> {
  if (!isAndroidNative()) {
    return {
      running: false,
      port: 8765,
      urls: [],
      token: 'ANDROID_APK_ONLY',
      lastReceivedName: null,
      lastReceivedAt: null,
      error: 'Local HTTP Push Server binds inside the Android APK. Run on Android device or push via ADB.'
    };
  }
  return HyperRenderNative.startWifiPushServer({ port: 8765 });
}

export async function stopWifiPushServer(): Promise<void> {
  if (!isAndroidNative()) return;
  await HyperRenderNative.stopWifiPushServer();
}

export async function subscribeRenderTelemetry(
  cb: (telemetry: RenderTelemetry) => void
): Promise<() => void> {
  if (!isAndroidNative()) return () => {};
  const handle = await HyperRenderNative.addListener('renderTelemetry', cb);
  return () => {
    void handle.remove();
  };
}

export async function subscribeWifiProjectReceived(
  cb: (payload: Parameters<HyperRenderPluginInterface['addListener']>[1] extends (p: infer P) => void ? P : never) => void
): Promise<() => void> {
  if (!isAndroidNative()) return () => {};
  const handle = await HyperRenderNative.addListener(
    'wifiProjectReceived',
    cb as (payload: unknown) => void
  );
  return () => {
    void handle.remove();
  };
}

export async function pickNativeMedia(kind: string) {
  if (!isAndroidNative()) return null;
  return HyperRenderNative.pickLocalMedia({ kind });
}

export async function shareNativeVideo(uri: string, title: string): Promise<void> {
  if (!isAndroidNative()) return;
  await HyperRenderNative.shareVideoUri({ uri, title });
}

export async function saveNativeImagePng(
  base64Data: string,
  fileName: string
): Promise<{ saved: boolean; contentUri: string; displayPath: string; byteSize: number } | null> {
  if (!isAndroidNative()) return null;
  return HyperRenderNative.saveImagePng({ base64Data, fileName });
}

export async function captureNativeFramePng(
  payload: NativeFrameCapturePayload
): Promise<NativeFrameCaptureResult | null> {
  if (!isAndroidNative()) return null;
  return HyperRenderNative.captureFramePng(payload);
}
