import { useRef, useState, type ChangeEvent } from 'react';
import { Bell, Check, Music, Play, Square, Trash2, Upload, Volume2, X } from 'lucide-react';
import type { AppSettings, RingtoneMeta } from '../types';
import { deleteRingtoneRecord, saveRingtoneFile } from '../lib/offlineDb';
import {
  playRingtone,
  requestNotificationPermission,
  stopRingtone,
} from '../lib/reminderEngine';
import { formatFileSize } from '../lib/utils';

export interface RingtoneModalProps {
  open: boolean;
  settings: AppSettings;
  ringtones: RingtoneMeta[];
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRingtonesChanged: () => Promise<void>;
}

export function RingtoneModal({
  open,
  settings,
  ringtones,
  onClose,
  onUpdateSettings,
  onRingtonesChanged,
}: RingtoneModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | 'chime' | null>(null);
  const [error, setError] = useState('');
  const [notifStatus, setNotifStatus] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  if (!open) return null;

  const handleUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    setError('');
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(file.name)) {
      setError('Please choose an audio file (MP3, WAV, OGG, M4A, or AAC).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Please pick an audio file under 15 MB for smooth offline IndexedDB storage.');
      return;
    }

    setUploading(true);
    try {
      const meta = await saveRingtoneFile(file);
      await onRingtonesChanged();
      await onUpdateSettings({ defaultRingtoneId: meta.id });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to store audio file offline.');
    } finally {
      setUploading(false);
    }
  };

  const handlePreview = async (id: string | null) => {
    const token = id ?? 'chime';
    if (previewingId === token) {
      stopRingtone();
      setPreviewingId(null);
      return;
    }
    setPreviewingId(token);
    await playRingtone(id, settings.ringtoneVolume, settings.ringtoneLoop);
  };

  const handleStop = () => {
    stopRingtone();
    setPreviewingId(null);
  };

  const handleDelete = async (id: string) => {
    if (previewingId === id) {
      handleStop();
    }
    await deleteRingtoneRecord(id);
    if (settings.defaultRingtoneId === id) {
      await onUpdateSettings({ defaultRingtoneId: null });
    }
    await onRingtonesChanged();
  };

  const handleRequestNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifStatus(res);
  };

  const handleClose = () => {
    handleStop();
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Alarm & Ringtone Settings"
      onClick={handleClose}
    >
      <div className="modal-panel" onClick={(ev) => ev.stopPropagation()}>
        <div className="modal-header">
          <div className="row" style={{ gap: 10 }}>
            <Music size={18} style={{ color: 'var(--accent-teal)' }} />
            <div>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                Offline Alarms &amp; Custom Ringtones
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Uploaded audio files are saved offline inside IndexedDB on this device.
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={handleClose}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          {/* Volume & Loop Controls */}
          <div className="sidebar-card">
            <div className="row-between">
              <span className="row" style={{ fontSize: 13, fontWeight: 600 }}>
                <Volume2 size={15} style={{ color: 'var(--accent-teal)' }} />
                Alarm Volume
              </span>
              <strong style={{ fontSize: 13 }}>{settings.ringtoneVolume}%</strong>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              value={settings.ringtoneVolume}
              onChange={(e) => void onUpdateSettings({ ringtoneVolume: Number(e.target.value) })}
              style={{ width: '100%', accentColor: 'var(--accent)' }}
            />

            <div className="row-between" style={{ paddingTop: 4 }}>
              <label
                className="row"
                style={{ fontSize: 13, fontWeight: 600, cursor: 'pointer', gap: 8 }}
              >
                <input
                  type="checkbox"
                  checked={settings.ringtoneLoop}
                  onChange={(e) => void onUpdateSettings({ ringtoneLoop: e.target.checked })}
                  style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
                />
                Loop alarm until dismissed or muted
              </label>

              {previewingId !== null && (
                <button type="button" className="btn btn-danger btn-sm" onClick={handleStop}>
                  <Square size={12} />
                  Stop
                </button>
              )}
            </div>
          </div>

          {/* Browser Notifications */}
          <div className="sidebar-card">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <div className="row" style={{ fontSize: 13, fontWeight: 600 }}>
                  <Bell size={14} style={{ color: 'var(--accent-teal)' }} />
                  Browser Desktop Notifications
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  Permission status: <strong>{notifStatus}</strong>
                </div>
              </div>

              {notifStatus !== 'granted' && notifStatus !== 'unsupported' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleRequestNotifications()}
                >
                  Enable Notifications
                </button>
              )}
            </div>
          </div>

          {/* Upload Custom Audio */}
          <div className="row-between">
            <span style={{ fontSize: 13, fontWeight: 700 }}>Ringtone Library</span>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac"
                style={{ display: 'none' }}
                onChange={(e) => void handleUpload(e)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                {uploading ? 'Saving Offline...' : 'Upload Audio File'}
              </button>
            </div>
          </div>

          {error && <div className="error-box">{error}</div>}

          {/* Built-in Synthesized Chime Row */}
          <div
            className="sidebar-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderColor: settings.defaultRingtoneId === null ? 'var(--accent)' : 'var(--border)',
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>
                Built-in Taskify Chime (Web Audio API)
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Zero-dependency pleasant chord chime • Works 100% offline
              </div>
            </div>

            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handlePreview(null)}
              >
                {previewingId === 'chime' ? <Square size={12} /> : <Play size={12} />}
                {previewingId === 'chime' ? 'Stop' : 'Preview'}
              </button>

              <button
                type="button"
                className={`btn btn-sm ${
                  settings.defaultRingtoneId === null ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() => void onUpdateSettings({ defaultRingtoneId: null })}
              >
                {settings.defaultRingtoneId === null && <Check size={13} />}
                {settings.defaultRingtoneId === null ? 'Default' : 'Use'}
              </button>
            </div>
          </div>

          {/* Uploaded Offline Ringtones */}
          {ringtones.map((rt) => {
            const isDefault = settings.defaultRingtoneId === rt.id;
            const isPlaying = previewingId === rt.id;
            return (
              <div
                key={rt.id}
                className="sidebar-card"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderColor: isDefault ? 'var(--accent)' : 'var(--border)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {rt.name}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {formatFileSize(rt.size_bytes)} • Stored offline in IndexedDB
                  </div>
                </div>

                <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handlePreview(rt.id)}
                  >
                    {isPlaying ? <Square size={12} /> : <Play size={12} />}
                    {isPlaying ? 'Stop' : 'Preview'}
                  </button>

                  <button
                    type="button"
                    className={`btn btn-sm ${isDefault ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => void onUpdateSettings({ defaultRingtoneId: rt.id })}
                  >
                    {isDefault && <Check size={13} />}
                    {isDefault ? 'Default' : 'Use'}
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ color: 'var(--coral)' }}
                    title="Delete ringtone"
                    onClick={() => void handleDelete(rt.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={handleClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
