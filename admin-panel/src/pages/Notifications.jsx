import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import {
  pushSupported, isIOS, isStandalone, canInstall, onInstallChange, promptInstall,
  currentSubscription, enablePush, disablePush, registerExisting,
  soundOn, setSoundOn, playOrderSound, SOUND_URL,
} from '../push.js';

const fmt = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

// Install the panel as an app + turn on "new order" push alerts per device.
export default function Notifications() {
  const [on, setOn] = useState(false);
  const [myEndpoint, setMyEndpoint] = useState('');
  const [sound, setSound] = useState(soundOn());
  const [devices, setDevices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [installable, setInstallable] = useState(canInstall());
  const ios = isIOS();
  const standalone = isStandalone();
  const supported = pushSupported();
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'default';

  // "On" means: this browser has a subscription AND the server knows it. A
  // subscription the server lost (or never got) is re-sent automatically.
  const load = useCallback(async () => {
    let list = [];
    try { list = (await api('/push')).devices || []; } catch { /* ignore */ }
    let sub = null;
    try { sub = await currentSubscription(); } catch { /* ignore */ }
    if (sub && !list.some((d) => sub.endpoint.endsWith(d.endpointTail))) {
      try { await registerExisting(sub); list = (await api('/push')).devices || []; } catch { /* ignore */ }
    }
    setDevices(list);
    setMyEndpoint(sub?.endpoint || '');
    setOn(!!sub && list.some((d) => sub.endpoint.endsWith(d.endpointTail)));
  }, []);
  const isMine = (d) => myEndpoint && myEndpoint.endsWith(d.endpointTail);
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
              <button className="btn-ghost" disabled={busy || !on} onClick={() => run(async () => { const r = await api('/push/test', { method: 'POST', body: { endpoint: myEndpoint } }); if (!r.sent) throw new Error('This device did not get it — tap “Turn off”, then “Turn on alerts” again.'); }, 'Test sent to this device — check the notification bar.')}>Send test to this device</button>
            </div>
          </>
        )}
        {msg && <div style={{ marginTop: 10 }}><Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice></div>}
        {supported && !on && perm !== 'denied' && <p className="muted" style={{ marginBottom: 0, fontSize: '.85rem' }}>Do this on every phone / computer that should get alerts — each device is turned on separately.</p>}
      </div>

      <div className="card">
        <div className="card-head">
          <h3><Icon name="bell" size={17} /> Order sound</h3>
          <button className="btn-ghost sm" onClick={() => playOrderSound()}>▶ Play</button>
        </div>
        <label className="cbx" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={sound} onChange={(e) => { setSoundOn(e.target.checked); setSound(e.target.checked); if (e.target.checked) playOrderSound(); }} />
          Play this sound when an order comes in while the panel is open
        </label>
        <div className="steps-list">
          <p style={{ marginTop: 0 }}>To hear it even when the app is closed (Android), set it as the notification sound once:</p>
          <ol>
            <li><a href={SOUND_URL} download="SafeCommerce-order.wav"><b>Download the order sound</b></a> to this phone.</li>
            <li>Open the phone <b>Settings → Apps → SafeCommerce</b> (or <b>Chrome</b> if you use it in the browser) <b>→ Notifications</b>.</li>
            <li>Open the <b>merchant.safecommerce.net</b> / <b>General</b> category → <b>Sound</b> → pick <b>SafeCommerce-order</b> (from Downloads).</li>
          </ol>
          <p className="muted" style={{ marginBottom: 0, fontSize: '.85rem' }}>iPhone always uses its standard notification sound for web apps.</p>
        </div>
      </div>

      <div className="card">
        <h3>Devices getting alerts ({devices.length})</h3>
        {devices.length === 0 ? <p className="muted" style={{ margin: 0 }}>No device yet.</p> : (
          <ul className="device-list">
            {devices.map((d) => (
              <li key={d.id}>
                <Icon name={/iPhone|Android/.test(d.device) ? 'smartphone' : 'monitor'} size={18} />
                <div>
                  <b>{d.device}</b>{isMine(d) ? <span className="badge-default" style={{ marginLeft: 6 }}>This device</span> : d.mine && <span className="muted"> · you</span>}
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
