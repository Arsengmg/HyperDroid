import React, { useRef, useState } from 'react';
import { useStudioStore } from '../store/useStudioStore';
import { isAndroidNative, startWifiPushServer, stopWifiPushServer } from '../engine/nativeBridge';
import { copyTextSafe } from '../services/aiStudioService';
import { useDialogA11y } from './useDialogA11y';

export const WifiPushModal: React.FC = () => {
  const open = useStudioStore((s) => s.wifiModalOpen);
  const setOpen = useStudioStore((s) => s.setWifiModalOpen);
  const wifiState = useStudioStore((s) => s.wifiState);
  const setWifiState = useStudioStore((s) => s.setWifiState);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const [busy, setBusy] = useState(false);
  const [allowLan, setAllowLan] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y(open, frameRef, () => setOpen(false));

  if (!open) return null;

  const endpointUrl = wifiState.urls[0] || `http://127.0.0.1:${wifiState.port}`;
  const curlCmd = `curl -X POST "${endpointUrl}/push" -H "Content-Type: application/json" -H "X-HyperDroid-Token: ${wifiState.token || 'YOUR_TOKEN'}" -d @project.json`;

  async function handleToggleServer() {
    setBusy(true);
    try {
      if (wifiState.running) {
        await stopWifiPushServer();
        setWifiState({ ...wifiState, running: false });
      } else {
        const next = await startWifiPushServer(wifiState.port || 8765, !allowLan);
        setWifiState(next);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setWifiState({ ...wifiState, error: msg });
    } finally {
      setBusy(false);
    }
  }

  async function copyCommand() {
    try {
      await copyTextSafe(curlCmd);
      setStatusBanner({ kind: 'info', text: 'Perintah push Wi-Fi/ADB disalin.' });
    } catch (err) {
      setStatusBanner({ kind: 'error', text: `Gagal menyalin perintah: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        ref={frameRef}
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wifi-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="wifi-modal-title" className="panel-heading">
            Penerima Wi-Fi &amp; ADB Push
          </h2>
          <button type="button" className="btn" style={{ minHeight: '44px' }} onClick={() => setOpen(false)}>
            Tutup (Esc)
          </button>
        </div>

        <div className="modal-body">
          <div className="kv-grid">
            <div className="kv-cell">
              <div className="kv-label">Status Penerima</div>
              <div className="kv-value" style={{ color: wifiState.running ? 'var(--signal-pass)' : 'var(--text-muted)' }}>
                {wifiState.running ? 'AKTIF' : 'MATI'}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Port</div>
              <div className="kv-value tabular">{wifiState.port}</div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Token Sesi</div>
              <div className="kv-value tabular">{wifiState.token || 'Belum aktif'}</div>
            </div>
          </div>

          {!isAndroidNative() && (
            <div className="badge warn">
              MODE WEB: Server socket HTTP lokal berjalan di dalam APK Android pada port 8765.
            </div>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', fontSize: '12px' }}>
            <input
              type="checkbox"
              checked={allowLan}
              disabled={wifiState.running}
              onChange={(e) => setAllowLan(e.target.checked)}
            />
            <span>Izinkan koneksi LAN Wi-Fi (jika tidak dicentang, hanya ADB/localhost 127.0.0.1 &bull; disarankan)</span>
          </label>
          {allowLan && (
            <div className="badge warn" style={{ whiteSpace: 'normal' }}>
              Peringatan: Traffic Wi-Fi push menggunakan HTTP lokal tanpa TLS. Gunakan hanya di jaringan tepercaya.
            </div>
          )}

          {wifiState.error && (
            <div className="badge error" role="alert">
              {wifiState.error}
            </div>
          )}

          <div className="field-group">
            <label htmlFor="wifi-curl-cmd" className="field-label">
              Perintah Push Agent (LAN atau adb reverse tcp:8765 tcp:8765)
            </label>
            <textarea
              id="wifi-curl-cmd"
              className="textarea"
              readOnly
              value={curlCmd}
            />
          </div>

          {wifiState.lastReceivedName && (
            <div className="kv-cell">
              <div className="kv-label">Proyek Terakhir Diterima</div>
              <div style={{ fontSize: '12px', marginTop: '4px' }}>
                {wifiState.lastReceivedName}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-cta" onClick={copyCommand}>
            Salin cURL
          </button>
          <button
            type="button"
            className={`btn btn-cta ${wifiState.running ? 'btn-danger' : 'btn-primary'}`}
            onClick={handleToggleServer}
            disabled={busy || !isAndroidNative()}
          >
            {wifiState.running ? 'Matikan Server' : 'Nyalakan Penerima'}
          </button>
        </div>
      </div>
    </div>
  );
};
