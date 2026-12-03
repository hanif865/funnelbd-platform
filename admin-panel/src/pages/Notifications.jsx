import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import {
  pushSupported, isIOS, isStandalone, canInstall, onInstallChange, promptInstall,
  currentSubscription, enablePush, disablePush,
} from '../push.js';

const fmt = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

// Install the panel as an app + turn on "new order" push alerts per device.
export default function Notifications() {
  const [on, setOn] = useState(false);
  const [devices, setDevices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [installable, setInstallable] = useState(canInstall());
  const ios = isIOS();
  const standalone = isStandalone();
  const supported = pushSupported();
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'default';

  const load = useCallback(async () => {
    try { setDevices((await api('/push')).devices || []); } catch { /* ignore */ }
    try { setOn(!!(await currentSubscription())); } catch { setOn(false); }
  }, []);
  useEffect(() => { load(); return onInstallChange(setInstallable); }, [load]);

  async function run(fn, ok) {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  return (
    <div className="narrow-page">
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p className="muted" style={{ margin: 0 }}>Get an alert on this phone or computer the moment a new order comes in.</p>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3><Icon name="smartphone" size={17} /> Install the app</h3>
          {standalone && <span className="badge-default">Installed</span>}
        </div>
        {standalone ? (
          <p className="muted" style={{ margin: 0 }}>You are using the installed app.</p>
        ) : ios ? (
          <div className="steps-list">
            <p style={{ marginTop: 0 }}>On iPhone, alerts only work from the installed app (iOS 16.4 or newer):</p>
            <ol>
              <li>Open this page in <b>Safari</b>.</li>
              <li>Tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</li>
              <li>Open <b>SafeCommerce</b> from the home screen and come back to this page to turn alerts on.</li>
            </ol>
          </div>
        ) : installable ? (
          <>
            <p className="muted" style={{ marginTop: 0 }}>Add SafeCommerce to your home screen / desktop — it opens like an app, full screen.</p>
            <button className="btn-primary" onClick={() => run(promptInstall, 'Installing…')} disabled={busy}><Icon name="download" size={16} /> Install app</button>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>To install: open the browser menu (⋮) and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3><Icon name="bell" size={17} /> New-order alerts on this device</h3>
          <span className={on ? 'badge-default' : 'badge-off'}>{on ? 'On' : 'Off'}</span>
        </div>
        {!supported ? (
          <p className="muted" style={{ margin: 0 }}>{ios && !standalone ? 'Install the app first (see above), then open it and turn alerts on here.' : 'This browser can’t show notifications. Use Chrome, Edge, Samsung Internet or Firefox.'}</p>
        ) : (
          <>
            {perm === 'denied' && <p className="err" style={{ marginTop: 0 }}>Notifications are blocked for this site. Allow them in the browser’s site settings (🔒 next to the address), then reload.</p>}
            <div className="btn-row">
              {on
                ? <button className="btn-ghost danger" disabled={busy} onClick={() => run(disablePush, 'Alerts turned off on this device.')}>Turn off</button>
                : <button className="btn-primary" disabled={busy || perm === 'denied'} onClick={() => run(enablePush, 'Alerts are on. You will be notified about every new order.')}><Icon name="bell" size={16} /> Turn on alerts</button>}
              <button className="btn-ghost" disabled={busy || devices.length === 0} onClick={() => run(async () => { const r = await api('/push/test', { method: 'POST' }); if (!r.sent) throw new Error('No device received it — turn alerts on first.'); }, 'Test sent — check your notifications.')}>Send test</button>
            </div>
          </>
        )}
        {msg && <div style={{ marginTop: 10 }}><Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice></div>}
      </div>

      <div className="card">
        <h3>Devices getting alerts ({devices.length})</h3>
        {devices.length === 0 ? <p className="muted" style={{ margin: 0 }}>No device yet.</p> : (
          <ul className="device-list">
            {devices.map((d) => (
              <li key={d.id}>
                <Icon name={/iPhone|Android/.test(d.device) ? 'smartphone' : 'monitor'} size={18} />
                <div>
                  <b>{d.device}</b>{d.mine && <span className="muted"> · you</span>}
                  <div className="muted" style={{ fontSize: '.8rem' }}>Added {fmt(d.createdAt)} · last alert {fmt(d.lastOkAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
