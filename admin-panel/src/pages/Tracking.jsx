import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { useFunnelApi, FunnelFilter, useFunnel } from '../funnel.jsx';
import { fmtDate } from '../constants.js';
import { Pill, Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

export default function Tracking() {
  const [tab, setTab] = useState('settings');
  return (
    <div>
      <div className="page-head">
        <h1>Tracking</h1>
        <div className="tabs">
          <button className={'tab' + (tab === 'settings' ? ' active' : '')} onClick={() => setTab('settings')}>Settings</button>
          <button className={'tab' + (tab === 'orders' ? ' active' : '')} onClick={() => setTab('orders')}>Orders → Facebook</button>
          <button className={'tab' + (tab === 'events' ? ' active' : '')} onClick={() => setTab('events')}>Event log</button>
        </div>
      </div>
      {tab === 'settings' ? <Settings /> : tab === 'orders' ? <OrderFacebookLog /> : <EventLog />}
    </div>
  );
}

// ─── Settings ───────────────────────────────────────────────
function Settings() {
  const fapi = useFunnelApi();
  const [cfg, setCfg] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCfg(null);
    fapi('/tracking').then((d) => setCfg(d.tracking)).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [fapi]);

  function upd(platform, patch) {
    setCfg((c) => ({ ...c, [platform]: { ...c[platform], ...patch } }));
  }

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const d = await fapi('/tracking', { method: 'PUT', body: cfg });
      setCfg(d.tracking);
      setMsg({ type: 'ok', text: 'Saved.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  if (!cfg) return <p className="muted">Loading…</p>;

  return (
    <div className="track-settings">
      <p className="muted" style={{ marginTop: 0 }}>
        The Pixel ID is public (it goes into the page), but tokens/secrets stay on the server and are masked here.
        Leave a token blank to keep the existing one.
      </p>

      {/* Facebook */}
      <PlatformCard title="Facebook" icon="facebook" enabled={cfg.facebook.enabled}
        onToggle={(v) => upd('facebook', { enabled: v })}>
        <Field label="Pixel ID" value={cfg.facebook.pixelId} onChange={(v) => upd('facebook', { pixelId: v })} placeholder="123456789012345" />
        <Secret label="Conversions API Access Token" set={cfg.facebook.accessTokenSet}
          onChange={(v) => upd('facebook', { accessToken: v })} />
        <Field label="Test Event Code (optional)" value={cfg.facebook.testEventCode} onChange={(v) => upd('facebook', { testEventCode: v })} placeholder="TEST12345" />
      </PlatformCard>

      {/* Google */}
      <PlatformCard title="Google (GA4 + Ads)" icon="google" enabled={cfg.google.enabled}
        onToggle={(v) => upd('google', { enabled: v })}>
        <Field label="GA4 Measurement ID" value={cfg.google.measurementId} onChange={(v) => upd('google', { measurementId: v })} placeholder="G-XXXXXXXXXX" />
        <Secret label="Measurement Protocol API Secret" set={cfg.google.apiSecretSet}
          onChange={(v) => upd('google', { apiSecret: v })} />
        <Field label="Google Ads Conversion ID (optional)" value={cfg.google.adsConversionId} onChange={(v) => upd('google', { adsConversionId: v })} placeholder="AW-XXXXXXXXX" />
        <Field label="Google Ads Conversion Label (optional)" value={cfg.google.adsConversionLabel} onChange={(v) => upd('google', { adsConversionLabel: v })} placeholder="abcdEFGhij" />
      </PlatformCard>

      {/* TikTok */}
      <PlatformCard title="TikTok" icon="tiktok" enabled={cfg.tiktok.enabled}
        onToggle={(v) => upd('tiktok', { enabled: v })}>
        <Field label="Pixel ID" value={cfg.tiktok.pixelId} onChange={(v) => upd('tiktok', { pixelId: v })} placeholder="CXXXXXXXXXXXXXXXXX" />
        <Secret label="Events API Access Token" set={cfg.tiktok.accessTokenSet}
          onChange={(v) => upd('tiktok', { accessToken: v })} />
        <Field label="Test Event Code (optional)" value={cfg.tiktok.testEventCode} onChange={(v) => upd('tiktok', { testEventCode: v })} placeholder="TEST12345" />
      </PlatformCard>

      <div className="save-bar">
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      </div>
    </div>
  );
}

function PlatformCard({ title, enabled, onToggle, children }) {
  return (
    <div className="card track-card">
      <div className="track-card-head">
        <h3>{title}</h3>
        <label className="switch">
          <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
          <span>{enabled ? 'On' : 'Off'}</span>
        </label>
      </div>
      <div className={enabled ? '' : 'dimmed'}>{children}</div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }) {
  return (
    <div className="fld">
      <label>{label}</label>
      <input value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

function Secret({ label, set, onChange }) {
  return (
    <div className="fld">
      <label>{label} {set && <span className="ok-text">✓ configured</span>}</label>
      <input type="password" placeholder={set ? '•••• (enter a new token to change)' : 'Paste token'}
        onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </div>
  );
}

// ─── Event Log ──────────────────────────────────────────────
function EventLog() {
  const { nameOf, multi } = useFunnel();
  const [data, setData] = useState({ events: [], statusCounts: {} });
  const [filters, setFilters] = useState({ platform: '', status: '', funnel: '' });
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api('/tracking/events', { params: { ...filters, limit: 100 } });
      setData(d);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);

  const { events, statusCounts } = data;

  return (
    <div>
      <div className="log-toolbar">
        <FunnelFilter value={filters.funnel} onChange={(v) => setFilters((f) => ({ ...f, funnel: v }))} />
        <select value={filters.platform} onChange={(e) => setFilters((f) => ({ ...f, platform: e.target.value }))}>
          <option value="">All platforms</option>
          <option value="facebook">Facebook</option>
          <option value="google">Google</option>
          <option value="tiktok">TikTok</option>
        </select>
        <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
          <option value="">All statuses</option>
          <option value="success">success</option>
          <option value="failed">failed</option>
          <option value="blocked">blocked (browser)</option>
        </select>
        <span className="counts">
          {statusCounts.success || 0} success · {statusCounts.failed || 0} failed
        </span>
        <button className="btn-ghost" onClick={load}><Icon name="refresh" size={15} /> Refresh</button>
      </div>

      {loading ? (
        <p className="muted">Loading…</p>
      ) : events.length === 0 ? (
        <p className="muted">No server-side events yet. Try placing a test order.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Time</th>{multi && <th>Funnel</th>}<th>Platform</th><th>Event</th><th>Status</th><th className="num">Attempts</th><th>Details</th></tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e._id}>
                  <td className="muted">{fmtDate(e.createdAt)}</td>
                  {multi && <td>{nameOf(e.productId) ? <Pill color="#7c3aed">{nameOf(e.productId)}</Pill> : <span className="muted">—</span>}</td>}
                  <td>{e.platform}{e.channel === 'browser' ? <span className="muted"> · browser</span> : ''}</td>
                  <td>{e.eventName}</td>
                  <td>
                    <Pill color={e.status === 'success' ? '#10b981' : '#ef4444'}>{e.status}</Pill>
                    {e.error && <div className="err-small">{e.error}</div>}
                  </td>
                  <td className="num">{e.attempts}</td>
                  <td><button className="btn-ghost sm" onClick={() => setOpen(e)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <div className="modal" onClick={() => setOpen(null)}>
          <div className="modal-box" onClick={(ev) => ev.stopPropagation()}>
            <div className="modal-head">
              <h3>{open.platform} · {open.eventName} · {open.eventId}</h3>
              <button className="btn-ghost" onClick={() => setOpen(null)}><Icon name="x" size={16} /></button>
            </div>
            <h4>Payload</h4>
            <pre>{JSON.stringify(open.payload, null, 2)}</pre>
            <h4>Response</h4>
            <pre>{JSON.stringify(open.response, null, 2)}</pre>
            {open.error && <><h4>Error</h4><pre className="err">{open.error}</pre></>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Orders → Facebook ──────────────────────────────────────
// Per order: did Purchase (and the rest of that visit's events) reach
// Facebook via the server (Conversion API) and via the browser pixel?
const REASON_TEXT = {
  suppressed: 'Meta suppressed it (event not verified in Events Manager)',
  script_blocked: 'Pixel script blocked (ad-blocker / browser privacy)',
  no_pixel: 'No pixel on the page',
};
const EVENT_ORDER = ['PageView', 'ViewContent', 'Scroll20', 'Scroll50', 'OrderButtonClick', 'WhatsAppClick', 'CallClick', 'AddToCart', 'InitiateCheckout', 'Purchase', 'OrderConfirmed', 'Delivered', 'Cancelled', 'Returned'];

function Dot({ ev, label }) {
  if (!ev) return <span className="fbl-dot none" title={`${label}: not recorded`}>— {label}</span>;
  const title = ev.accepted ? `${label}: accepted` : `${label}: ${REASON_TEXT[ev.reason] || ev.reason || ev.status}`;
  return <span className={'fbl-dot ' + (ev.accepted ? 'ok' : 'bad')} title={title}>{ev.accepted ? '✅' : '⛔'} {label}</span>;
}

function OrderFacebookLog() {
  const [funnel, setFunnel] = useState('');
  const [data, setData] = useState({ orders: [] });
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api('/tracking/orders', { params: { funnel, limit: 50 } })); }
    finally { setLoading(false); }
  }, [funnel]);
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <div className="log-toolbar">
        <FunnelFilter value={funnel} onChange={setFunnel} />
        <span className="counts">Server = Conversion API (Facebook’s reply) · Browser = pixel request seen leaving the visitor’s browser</span>
        <button className="btn-ghost" onClick={load}><Icon name="refresh" size={15} /> Refresh</button>
      </div>
      <p className="muted" style={{ fontSize: '.82rem', margin: '0 0 10px' }}>
        Browser results are only recorded for visits after this log was added. ⛔ on the browser side usually means Meta suppressed an unverified event — confirm it under Events Manager → Settings → Event statuses.
      </p>

      {loading ? <p className="muted">Loading…</p> : data.orders.length === 0 ? <p className="muted">No orders yet.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Placed</th><th>Purchase → Facebook</th><th>Other events of the visit</th><th /></tr></thead>
            <tbody>
              {data.orders.map((o) => {
                const others = o.events.filter((e) => e.eventName !== 'Purchase');
                const okCount = others.filter((e) => e.accepted).length;
                const badCount = others.length - okCount;
                return (
                  <tr key={o._id}>
                    <td className="cell-strong">#{o.orderNumber}</td>
                    <td>{o.customer}</td>
                    <td className="muted">{fmtDate(o.createdAt)}</td>
                    <td><div className="fbl-dots"><Dot ev={o.purchase.server} label="Server" /><Dot ev={o.purchase.browser} label="Browser" /></div></td>
                    <td>
                      {others.length === 0 ? <span className="muted">—</span> : (
                        <span><b className="ok-text">{okCount} accepted</b>{badCount > 0 && <> · <b className="err-text">{badCount} not</b></>}</span>
                      )}
                    </td>
                    <td><button className="btn-ghost sm" onClick={() => setOpen(o)}>Details</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <div className="modal" onClick={() => setOpen(null)}>
          <div className="modal-box" style={{ maxWidth: 760 }} onClick={(ev) => ev.stopPropagation()}>
            <div className="modal-head">
              <h3>Order #{open.orderNumber} — Facebook events</h3>
              <button className="btn-ghost" onClick={() => setOpen(null)}><Icon name="x" size={16} /></button>
            </div>
            {open.events.length === 0 ? <p className="muted">No Facebook events recorded for this order’s visit.</p> : (
              <table className="table mini">
                <thead><tr><th>Event</th><th>Server (Conversion API)</th><th>Browser (pixel)</th></tr></thead>
                <tbody>
                  {[...new Set(open.events.map((e) => e.eventName))]
                    .sort((a, b) => (EVENT_ORDER.indexOf(a) + 1 || 99) - (EVENT_ORDER.indexOf(b) + 1 || 99))
                    .map((name) => {
                      const s = open.events.filter((e) => e.eventName === name && e.channel === 'server').pop();
                      const b = open.events.filter((e) => e.eventName === name && e.channel === 'browser').pop();
                      const cell = (ev) => !ev ? <span className="muted">—</span> : (
                        <div>
                          <Pill color={ev.accepted ? '#10b981' : '#ef4444'} small>{ev.accepted ? 'Accepted' : ev.channel === 'browser' ? 'Blocked' : 'Failed'}</Pill>
                          <span className="muted" style={{ fontSize: '.74rem', marginLeft: 6 }}>{fmtDate(ev.at)}</span>
                          {!ev.accepted && ev.reason && <div className="err-small">{REASON_TEXT[ev.reason] || ev.reason}</div>}
                        </div>
                      );
                      return <tr key={name}><td className="cell-strong">{name}</td><td>{cell(s)}</td><td>{cell(b)}</td></tr>;
                    })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
