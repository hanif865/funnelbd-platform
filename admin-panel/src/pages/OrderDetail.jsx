import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api.js';
import { STATUSES, fmtDate, money, fieldLabel } from '../constants.js';
import { StatusPill, CallResponse, Pill, Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { useFunnel } from '../funnel.jsx';
import { useAuth } from '../auth.jsx';
import { RiskPill, RISK_COLOR, RISK_LABEL, cap, ratioColor } from '../risk.jsx';

/** "Android · CPH2579 · Facebook app" from a user agent. */
function deviceOf(ua = '') {
  const app = /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook app' : /Instagram/.test(ua) ? 'Instagram app' : '';
  const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
  const dev = m ? 'Android · ' + m[1].trim() : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
    : /Windows/.test(ua) ? 'Windows computer' : /Macintosh/.test(ua) ? 'Mac computer' : /Linux|CrOS/.test(ua) ? 'Linux computer' : '';
  return [dev || 'Unknown device', app].filter(Boolean).join(' · ');
}

function waLink(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const intl = digits.startsWith('0') ? '88' + digits : digits;
  return 'https://wa.me/' + intl;
}

const FRAUD_VERDICT = {
  good: 'Good',
  caution: 'Caution',
  risky: 'Risky',
  unknown: 'No data',
};

function callResult(c) {
  if (c.response === 'confirmed') return 'Customer confirmed';
  if (c.response === 'cancelled') return 'Customer cancelled';
  if (c.declinedAt) return 'Declined the call';
  if (c.acceptedAt) return 'Answered, no choice made';
  return 'No answer';
}

/** Courier-wide delivery history for this number (SafeCommerce Courier API). */
function CourierRatio({ check, fresh }) {
  // A failed re-check keeps the earlier good result; show the error under it.
  const err = fresh && !fresh.ok ? fresh.error : (check && !check.ok && check.error) || '';
  if (!check?.ok) return err ? <Notice type="err">{err}</Notice> : null;
  const settled = check.delivered + check.cancelled;
  return (
    <div className="ratio-box" style={{ '--c': ratioColor(check.ratio) }}>
      <div className="ratio-head">
        <div className="ratio-big">{check.total ? (check.ratio ?? '—') + '%' : 'New'}</div>
        <div>
          <b>{check.badge || (check.total ? 'Courier delivery ratio' : 'No parcels on record')}</b>
          <div className="muted">{check.total ? `${check.delivered} delivered · ${check.cancelled} cancelled · ${check.total} parcels (all couriers)` : 'No courier has delivered to this number before.'}</div>
        </div>
      </div>
      {settled > 0 && <div className="ratio-bar"><span style={{ width: Math.round((check.delivered / settled) * 100) + '%' }} /></div>}
      {check.couriers?.length > 0 && (
        <div className="ratio-couriers">
          {check.couriers.map((c) => (
            <div key={c.name} className="kv"><span>{cap(c.name)}</span><b>{c.total ? `${c.delivered}/${c.total} · ${c.ratio ?? Math.round((c.delivered / Math.max(1, c.delivered + c.cancelled)) * 100)}%` : '—'}</b></div>
          ))}
        </div>
      )}
      {check.advice && <p className="ratio-advice">{check.advice}</p>}
      <div className="muted ratio-foot">Checked {fmtDate(check.checkedAt)}{check.remaining != null && ` · ${check.remaining} checks left`}</div>
      {err && <Notice type="err">{err}</Notice>}
    </div>
  );
}

export default function OrderDetail() {
  const { id } = useParams();
  const { nameOf, multi } = useFunnel();
  const [order, setOrder] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [fraud, setFraud] = useState(null);
  const [courierMsg, setCourierMsg] = useState(null);
  const [guard, setGuard] = useState(null);
  const [sameDevice, setSameDevice] = useState([]);
  const [blockMsg, setBlockMsg] = useState(null);
  const { admin } = useAuth();
  const isAdmin = admin?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const res = await api('/orders/' + id);
      setOrder(res.order);
      setHistory(res.phoneHistory || []);
      setSameDevice(res.sameDevice || []);
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
    api('/fraud-guard').then((r) => setGuard(r.guard)).catch(() => {});
  }, [load]);

  async function block(kind, value, blocked) {
    setBlockMsg(null);
    try {
      const r = await api('/fraud-guard/block', { method: 'POST', body: { [kind]: value, blocked } });
      setGuard(r.guard);
      setBlockMsg({ ok: true, text: blocked ? `Blocked — new orders from this ${{ ip: 'IP', phone: 'number', device: 'device' }[kind]} will be refused.` : 'Unblocked.' });
    } catch (e) { setBlockMsg({ ok: false, text: e.message }); }
  }

  async function changeStatus(status) {
    setBusy(true);
    try {
      const res = await api('/orders/' + id + '/status', { method: 'PATCH', body: { status } });
      setOrder(res.order);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runFraud() {
    setBusy(true);
    try {
      const r = await api('/orders/' + id + '/fraud');
      setFraud(r);
      if (r.order) setOrder((o) => ({ ...o, courierCheck: r.order.courierCheck, risk: r.order.risk }));
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function toCourier() {
    setBusy(true); setCourierMsg(null);
    try { const r = await api('/orders/' + id + '/courier', { method: 'POST' }); setOrder(r.order); setCourierMsg({ ok: true, text: 'Sent to courier.' }); }
    catch (e) { setCourierMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  async function addNote(e) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    try {
      const res = await api('/orders/' + id + '/notes', { method: 'POST', body: { text: note } });
      setOrder((o) => ({ ...o, notes: res.notes }));
      setNote('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="err">{error}</p>;
  if (!order) return <p className="muted">Loading…</p>;

  // Same tokens the server blocks on (hardware only together with its network).
  const tr = order.tracking || {};
  const devicePayload = { deviceId: tr.deviceId, fpBrowser: tr.fpBrowser, fpDevice: tr.fpDevice, net: tr.net, ip: tr.ip };
  const devTokens = [tr.deviceId && 'd:' + tr.deviceId, tr.fpBrowser && tr.net && 'b:' + tr.fpBrowser + '@' + tr.net, tr.fpDevice && tr.net && 'h:' + tr.fpDevice + '@' + tr.net].filter(Boolean);

  return (
    <div className="detail">
      <div className="page-head">
        <h1>
          Order #{order.orderNumber}{' '}
          <StatusPill status={order.status} />
          <CallResponse call={order.orderCall} small={false} />
          <RiskPill risk={order.risk} />
          {multi && nameOf(order.productId) && (
            <Pill color="#7c3aed" small>{nameOf(order.productId)}</Pill>
          )}
        </h1>
        <Link to="/orders" className="btn-ghost"><Icon name="back" size={16} /> Back to list</Link>
      </div>

      <div className="detail-grid">
        {/* Left: customer + items */}
        <div className="card">
          <h3>Customer</h3>
          <div className="kv"><span>Name</span><b>{order.customer.name}</b></div>
          <div className="kv"><span>Phone</span><b>{order.customer.phone}</b></div>
          <div className="kv"><span>Address</span><b>{order.customer.address}</b></div>

          {order.customFields && Object.keys(order.customFields).length > 0 && (
            <>
              <h4>Size, colour &amp; other details</h4>
              {Object.entries(order.customFields).map(([k, v]) => (
                <div className="kv" key={k}>
                  <span>{fieldLabel(order, k)}</span>
                  <b style={{ color: '#2563eb' }}>{String(v)}</b>
                </div>
              ))}
            </>
          )}

          <div className="quick-actions">
            <a className="btn-outline" href={'tel:' + order.customer.phone}><Icon name="phone" size={16} /> Call</a>
            <a className="btn-outline" href={waLink(order.customer.phone)} target="_blank" rel="noreferrer"><Icon name="chat" size={16} /> WhatsApp</a>
          </div>

          <h3 style={{ marginTop: 20 }}>Location &amp; fake-order check</h3>
          {order.risk?.level ? (
            <div className="risk-box" style={{ '--c': RISK_COLOR[order.risk.level] }}>
              <b>{RISK_LABEL[order.risk.level]} · score {order.risk.score}/100</b>
              {order.risk.reasons?.length > 0
                ? <ul>{order.risk.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                : <p className="muted" style={{ margin: '4px 0 0' }}>Nothing suspicious found.</p>}
            </div>
          ) : <p className="muted" style={{ marginTop: 0 }}>Not scored (older order).</p>}
          <div className="kv"><span>Area (from address)</span><b>{order.area?.district ? cap(order.area.district) + (order.area.division ? ', ' + cap(order.area.division) + ' division' : '') : '— no district in address'}</b></div>
          <div className="kv"><span>Internet location (IP)</span><b>{[order.tracking?.geoCity, order.tracking?.geoRegion].filter(Boolean).map(cap).join(', ') || '—'}{order.tracking?.geoCountry && order.tracking.geoCountry !== 'bd' ? ` · ${order.tracking.geoCountry.toUpperCase()} ⚠️` : ''}</b></div>
          {order.area?.division && order.tracking?.geoRegion && order.area.division !== order.tracking.geoRegion && (
            <p className="muted" style={{ margin: '0 0 6px', fontSize: '.8rem' }}>Address and internet are in different divisions. Mobile data often shows the operator’s city, so this alone is not proof.</p>
          )}
          <div className="kv"><span>Device</span><b>{deviceOf(order.tracking?.userAgent)}</b></div>
          {devTokens.length > 0 && (
            <div className="kv"><span>Device code</span><b style={{ fontFamily: 'monospace', fontSize: '.8rem' }}>{(order.tracking.fpDevice || order.tracking.deviceId).slice(0, 8).toUpperCase()}</b></div>
          )}
          {devTokens.length > 0 && (
            <div className="same-device">
              <b>{sameDevice.length ? `Other orders from this device (${sameDevice.length})` : 'No other orders from this device'}</b>
              {sameDevice.length > 0 && (
                <ul>
                  {sameDevice.map((x) => (
                    <li key={x._id}>
                      <Link to={'/orders/' + x._id}>#{x.orderNumber}</Link> <StatusPill status={x.status} />
                      <span className={x.phone !== order.customer.phone ? 'err-text' : 'muted'}> {x.name} · {x.phone}</span>
                      <span className="muted"> · {x.how}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="kv"><span>Came from an ad click</span><b>{order.tracking?.fbclid || order.tracking?.gclid || order.tracking?.ttclid ? 'Yes' : 'No'}</b></div>
          {typeof order.tracking?.fillMs === 'number' && order.tracking.fillMs > 0 && (
            <div className="kv"><span>Time to fill the form</span><b>{Math.round(order.tracking.fillMs / 1000)} s</b></div>
          )}
          <div className="kv"><span>IP address</span><b style={{ fontFamily: 'monospace', fontSize: '.8rem', wordBreak: 'break-all' }}>{order.tracking?.ip || '—'}</b></div>
          {isAdmin && guard && (
            <div className="quick-actions">
              {devTokens.length > 0 && (devTokens.some((x) => guard.blockedDevices?.includes(x))
                ? <button className="btn-ghost" onClick={() => block('device', devicePayload, false)}>Unblock device</button>
                : <button className="btn-ghost danger" onClick={() => block('device', devicePayload, true)}><Icon name="ban" size={16} /> Block this device</button>)}
              {guard.blockedPhones.includes(order.customer.phone)
                ? <button className="btn-ghost" onClick={() => block('phone', order.customer.phone, false)}>Unblock number</button>
                : <button className="btn-ghost danger" onClick={() => block('phone', order.customer.phone, true)}><Icon name="ban" size={16} /> Block this number</button>}
              {order.tracking?.ip && (guard.blockedIps.includes(order.tracking.ip)
                ? <button className="btn-ghost" onClick={() => block('ip', order.tracking.ip, false)}>Unblock IP</button>
                : <button className="btn-ghost danger" onClick={() => block('ip', order.tracking.ip, true)}><Icon name="ban" size={16} /> Block this IP</button>)}
            </div>
          )}
          {blockMsg && <Notice type={blockMsg.ok ? 'ok' : 'err'}>{blockMsg.text}</Notice>}

          <h3 style={{ marginTop: 20 }}>Order</h3>
          <div className="kv">
            <div>
              <b style={{ fontSize: '1rem', display: 'block' }}>{order.offerTitle}</b>
              {(order.variantSummary || (order.customFields && Object.keys(order.customFields).length > 0)) && (
                <div style={{ marginTop: 5, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {order.variantSummary ? (
                    <Pill color="#2563eb" small>{order.variantSummary}</Pill>
                  ) : (
                    Object.entries(order.customFields || {}).map(([k, v]) => (
                      <Pill key={k} color="#2563eb" small>{fieldLabel(order, k)}: {String(v)}</Pill>
                    ))
                  )}
                </div>
              )}
            </div>
            <b>{money(order.unitPrice)} × {order.quantity}</b>
          </div>
          <div className="kv"><span>Subtotal</span><b>{money(order.subtotal)}</b></div>
          <div className="kv"><span>Delivery ({order.deliveryZoneName})</span><b>{money(order.deliveryCharge)}</b></div>
          <div className="kv total"><span>Total</span><b>{money(order.total)}</b></div>

          <div className="kv" style={{ marginTop: 14 }}><span>Source (attribution)</span><b>{order.source}</b></div>
          {(order.tracking?.utm?.campaign || order.tracking?.campaignId) && (
            <div className="kv"><span>Campaign</span><b>{order.tracking?.utm?.campaign || order.tracking?.campaignId}</b></div>
          )}
          {order.tracking?.adId && (
            <div className="kv"><span>Ad ID</span><b style={{ fontFamily: 'monospace' }}>{order.tracking.adId}</b></div>
          )}
          {order.tracking?.adsetId && (
            <div className="kv"><span>AdSet ID</span><b style={{ fontFamily: 'monospace' }}>{order.tracking.adsetId}</b></div>
          )}
          {order.tracking?.fbclid && (
            <div className="kv"><span>FB Click ID (fbclid)</span><b style={{ fontFamily: 'monospace', fontSize: '0.8rem', wordBreak: 'break-all' }}>{order.tracking.fbclid}</b></div>
          )}
          {order.tracking?.ttclid && (
            <div className="kv"><span>TikTok Click ID</span><b style={{ fontFamily: 'monospace', fontSize: '0.8rem', wordBreak: 'break-all' }}>{order.tracking.ttclid}</b></div>
          )}
          {order.tracking?.gclid && (
            <div className="kv"><span>Google Click ID</span><b style={{ fontFamily: 'monospace', fontSize: '0.8rem', wordBreak: 'break-all' }}>{order.tracking.gclid}</b></div>
          )}
          {order.tracking?.eventId && (
            <div className="kv"><span>Dedup Event ID</span><span className="muted" style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{order.tracking.eventId}</span></div>
          )}
        </div>

        {/* Right: status, notes, history */}
        <div className="card">
          <h3>Change status</h3>
          <div className="status-btns">
            {STATUSES.map((s) => (
              <button
                key={s.key}
                disabled={busy || s.key === order.status}
                className={'status-btn' + (s.key === order.status ? ' current' : '')}
                style={{ borderColor: s.color, color: s.key === order.status ? '#fff' : s.color, background: s.key === order.status ? s.color : '#fff' }}
                onClick={() => changeStatus(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>

          {order.orderCall?.shownAt && (
            <>
              <h3 style={{ marginTop: 20 }}>Confirmation call</h3>
              <div className="kv"><span>Result</span><b>{callResult(order.orderCall)}</b></div>
              <div className="kv"><span>Shown</span><b>{fmtDate(order.orderCall.shownAt)}</b></div>
              {order.orderCall.respondedAt && <div className="kv"><span>Answered</span><b>{fmtDate(order.orderCall.respondedAt)}</b></div>}
              <p className="muted" style={{ fontSize: '.84rem', margin: '8px 0 0' }}>This does not change the order status — update it above if needed.</p>
            </>
          )}

          <h3 style={{ marginTop: 20 }}>Courier &amp; fraud check</h3>
          <div className="courier-box">
            {order.courier?.consignmentId ? (
              <div className="kv"><span>{order.courier.provider}</span><b>{order.courier.trackingCode || order.courier.consignmentId}</b></div>
            ) : (
              <button className="btn-outline" disabled={busy} onClick={toCourier}><Icon name="truck" size={16} /> Send to courier</button>
            )}
            <button className="btn-ghost" disabled={busy} onClick={runFraud}><Icon name="shield" size={16} /> {busy ? 'Checking…' : order.courierCheck?.ok ? 'Check again' : 'Fraud check'}</button>
          </div>
          {courierMsg && <Notice type={courierMsg.ok ? 'ok' : 'err'}>{courierMsg.text}</Notice>}
          <CourierRatio check={order.courierCheck} fresh={fraud?.courier} />
          {fraud && (
            <div className={'fraud-result ' + fraud.verdict}>
              <b>Your own store: {FRAUD_VERDICT[fraud.verdict] || fraud.verdict}</b>
              <div className="muted">
                {fraud.internal.totalOrders} orders · {fraud.internal.delivered} delivered · {fraud.internal.failed} failed
                {fraud.internal.successRate != null && ` · ${fraud.internal.successRate}% success rate`}
              </div>
            </div>
          )}

          <h3 style={{ marginTop: 20 }}>Notes</h3>
          <form onSubmit={addNote} className="note-form">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Write a note…" />
            <button className="btn-primary" disabled={busy}>Add</button>
          </form>
          <ul className="notes">
            {(order.notes || []).slice().reverse().map((n, i) => (
              <li key={i}>
                <p>{n.text}</p>
                <span className="muted">{n.by} · {fmtDate(n.at)}</span>
              </li>
            ))}
            {(!order.notes || order.notes.length === 0) && <li className="muted">No notes yet.</li>}
          </ul>

          <h3 style={{ marginTop: 20 }}>Status history</h3>
          <ul className="timeline">
            {(order.statusHistory || []).slice().reverse().map((h, i) => (
              <li key={i}>
                <StatusPill status={h.status} small />
                <span className="muted">{h.by} · {fmtDate(h.at)}</span>
              </li>
            ))}
          </ul>

          {history.length > 0 && (
            <>
              <h3 style={{ marginTop: 20 }}>Previous orders from this phone</h3>
              <ul className="history">
                {history.map((h) => (
                  <li key={h._id}>
                    <Link to={'/orders/' + h._id}>#{h.orderNumber}</Link>
                    <StatusPill status={h.status} small />
                    <span>{money(h.total)}</span>
                    <span className="muted">{fmtDate(h.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
