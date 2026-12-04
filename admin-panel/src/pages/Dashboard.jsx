import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { fmtDate, money, num, STATUSES, STATUS_MAP } from '../constants.js';
import { Pill, StatusPill, Empty, CallResponse } from '../components/ui.jsx';
import { useFunnel } from '../funnel.jsx';
import Icon from '../components/Icon.jsx';
import { cap } from '../risk.jsx';

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'custom', label: 'Custom' },
];
const PREV_LABEL = { today: 'vs yesterday', yesterday: 'vs day before', '7d': 'vs previous 7 days', '30d': 'vs previous 30 days', '90d': 'vs previous 90 days', custom: 'vs previous period' };
const SOURCE_COLORS = { Facebook: '#1877f2', Google: '#ea4335', TikTok: '#111827', Direct: '#64748b' };

const store = {
  get(k, d) { try { return localStorage.getItem('fbd_dash_' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fbd_dash_' + k, v); } catch { /* ignore */ } },
};
const todayYmd = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
const plural = (n, w) => `${num(n)} ${w}${Number(n) === 1 ? '' : 's'}`;

function formatDwell(sec) {
  if (!sec || sec < 60) return `${Math.round(sec || 0)}s`;
  return `${num(Math.floor(sec / 60))}m ${Math.round(sec % 60)}s`;
}

export default function Dashboard() {
  const { funnels } = useFunnel();
  const [funnel, setFunnel] = useState(() => store.get('funnel', ''));
  const [range, setRange] = useState(() => store.get('range', 'today'));
  const [from, setFrom] = useState(() => store.get('from', todayYmd()));
  const [to, setTo] = useState(() => store.get('to', todayYmd()));
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => { store.set('funnel', funnel); store.set('range', range); store.set('from', from); store.set('to', to); }, [funnel, range, from, to]);
  useEffect(() => {
    if (funnel && funnels.length && !funnels.some((f) => f._id === funnel)) setFunnel('');
  }, [funnels, funnel]);

  useEffect(() => {
    let live = true;
    setErr(''); setLoading(true);
    const params = { funnel, range, ...(range === 'custom' ? { from, to } : {}) };
    api('/dashboard', { params })
      .then((x) => { if (live) setD(x); })
      .catch((e) => { if (live) setErr(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [funnel, range, from, to]);

  const r = d?.report;

  return (
    <div className="dash">
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="page-sub">
            {r ? (r.from === r.to ? r.from : `${r.from} → ${r.to}`) : 'Sales, conversion and where visitors drop off.'}
            {loading && d && <span className="muted"> · updating…</span>}
          </p>
        </div>
        <div className="dash-controls">
          <select className="funnel-filter" value={funnel} onChange={(e) => setFunnel(e.target.value)} title="Funnel">
            <option value="">All funnels</option>
            {funnels.map((f) => <option key={f._id} value={f._id}>{f.name || f.slug}</option>)}
          </select>
          <div className="seg dash-range">
            {RANGES.map((x) => (
              <button key={x.key} className={range === x.key ? 'is-active' : ''} onClick={() => setRange(x.key)}>{x.label}</button>
            ))}
          </div>
          {range === 'custom' && (
            <div className="dash-dates">
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <span className="muted">→</span>
              <input type="date" value={to} min={from} max={todayYmd()} onChange={(e) => setTo(e.target.value)} />
            </div>
          )}
        </div>
      </div>

      {err && <p className="err">{err}</p>}
      {!r && !err && <p className="muted">Loading…</p>}
      {r && <Report r={r} prevLabel={PREV_LABEL[r.key] || PREV_LABEL.custom} />}
    </div>
  );
}

function Report({ r, prevLabel }) {
  const k = r.kpis;
  const totalStatus = Object.values(r.status).reduce((a, b) => a + b, 0);

  return (
    <>
      <div className="kpi-grid">
        <Kpi icon="chart" label="Revenue" value={money(k.revenue)} change={r.changes.revenue} prev={prevLabel} accent />
        <Kpi icon="orders" label="Orders" value={num(k.orders)} change={r.changes.orders} prev={prevLabel} />
        <Kpi icon="tag" label="Avg. order value" value={money(k.aov)} change={r.changes.aov} prev={prevLabel} />
        <Kpi icon="users" label="Unique visitors" value={num(k.visitors)} sub={`${num(k.visits)} visits`} change={r.changes.visitors} prev={prevLabel} />
        <Kpi icon="pulse" label="Conversion rate" value={k.conversionRate != null ? k.conversionRate + '%' : '—'} change={r.changes.conversionRate} prev={prevLabel} />
      </div>

      <div className="dash-row">
        <div className="card dash-chart-card">
          <div className="card-head">
            <h3>Orders &amp; revenue</h3>
            <span className="muted">{r.granularity === 'hour' ? 'by hour' : 'by day'}</span>
          </div>
          <Chart series={r.series} hourly={r.granularity === 'hour'} />
        </div>

        <div className="card">
          <div className="card-head"><h3>Conversion funnel</h3></div>
          <FunnelSteps steps={[
            { label: 'Visitors', value: k.visitors },
            { label: 'Clicked order button', value: k.orderClicks },
            { label: 'Placed order', value: k.orders },
          ]} />
          <div className="dash-chips">
            <Chip icon="phone" label="Call clicks" value={k.calls} />
            <Chip icon="chat" label="WhatsApp clicks" value={k.whatsapp} />
          </div>
        </div>
      </div>

      <div className="dash-row three">
        <div className="card">
          <div className="card-head"><h3>Order status</h3><span className="muted">{plural(totalStatus, 'order')}</span></div>
          {totalStatus === 0 ? <Empty>No orders in this period.</Empty> : (
            <>
              <div className="stack-bar">
                {STATUSES.filter((s) => r.status[s.key]).map((s) => (
                  <span key={s.key} style={{ width: `${(r.status[s.key] / totalStatus) * 100}%`, background: s.color }} title={`${s.label}: ${r.status[s.key]}`} />
                ))}
              </div>
              <ul className="legend-list">
                {STATUSES.filter((s) => r.status[s.key]).map((s) => (
                  <li key={s.key}><i style={{ background: s.color }} />{s.label}<b>{num(r.status[s.key])}</b></li>
                ))}
              </ul>
              <div className="rate-row">
                <Rate label="Confirmed+" value={r.rates.confirmRate} good />
                <Rate label="Cancelled" value={r.rates.cancelRate} />
                <Rate label="Delivery success" value={r.rates.deliverySuccess} good />
              </div>
            </>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h3>Confirmation call</h3><Link to="/order-call" className="muted">Settings</Link></div>
          {r.call.shown === 0 ? <Empty>No call screens shown in this period.</Empty> : (
            <ul className="metric-list">
              <li><span>Call screen shown</span><b>{num(r.call.shown)}</b></li>
              <li><span>Answered</span><b>{num(r.call.accepted)} <small>{pctOf(r.call.accepted, r.call.shown)}</small></b></li>
              <li><span className="ok-text">Confirmed</span><b>{num(r.call.confirmed)} <small>{pctOf(r.call.confirmed, r.call.shown)}</small></b></li>
              <li><span className="err-text">Cancelled</span><b>{num(r.call.cancelled)} <small>{pctOf(r.call.cancelled, r.call.shown)}</small></b></li>
            </ul>
          )}
          <div className="card-sub-head">Incomplete checkouts</div>
          <ul className="metric-list">
            <li><span>Captured</span><b>{num(r.incomplete.total)}</b></li>
            <li><span>Recovered</span><b>{num(r.incomplete.converted)} <small>{r.incomplete.recoveryRate != null ? r.incomplete.recoveryRate + '%' : ''}</small></b></li>
          </ul>
        </div>

        <div className="card">
          <div className="card-head"><h3>Traffic sources</h3></div>
          {r.sources.length === 0 ? <Empty>No orders in this period.</Empty> : (
            <ul className="bar-list">
              {r.sources.map((s) => (
                <li key={s._id}>
                  <div className="bar-list-top"><span>{s._id || 'Direct'}</span><b>{plural(s.count, 'order')} · {money(s.revenue)}</b></div>
                  <span className="meter"><span style={{ width: `${(s.count / Math.max(1, k.orders)) * 100}%`, background: SOURCE_COLORS[s._id] || '#64748b' }} /></span>
                </li>
              ))}
            </ul>
          )}
          <div className="card-sub-head">Top packages</div>
          {r.offers.length === 0 ? <p className="muted" style={{ margin: 0, fontSize: '.84rem' }}>—</p> : (
            <ul className="metric-list">
              {r.offers.map((o) => (
                <li key={o._id || 'x'}><span className="ellipsis" title={o._id}>{o._id || 'Untitled'}</span><b>{plural(o.orders, 'order')} <small>{money(o.revenue)}</small></b></li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <AreasCard areas={r.areas || []} risk={r.risk || {}} />

      <Sections sections={r.sections} />

      <div className="card">
        <div className="card-head">
          <h3>Orders in this period</h3>
          <Link to="/orders" className="btn-ghost sm">View all <Icon name="external" size={13} /></Link>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Phone</th><th className="num">Total</th><th>Status</th><th>Source</th><th>Placed</th></tr></thead>
            <tbody>
              {r.recent.map((o) => (
                <tr key={o._id}>
                  <td><Link to={'/orders/' + o._id} className="cell-strong">#{o.orderNumber}</Link></td>
                  <td>{o.customer?.name}</td>
                  <td>{o.customer?.phone}</td>
                  <td className="num cell-strong">{money(o.total)}</td>
                  <td><StatusPill status={o.status} /> <CallResponse call={o.orderCall} /></td>
                  <td className="muted">{o.source}</td>
                  <td className="muted">{fmtDate(o.createdAt)}</td>
                </tr>
              ))}
              {r.recent.length === 0 && <tr><td colSpan="7" className="muted">No orders in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

const pctOf = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '');

function Kpi({ icon, label, value, sub, change, prev, accent }) {
  const dir = change == null ? 'new' : change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  return (
    <div className={'kpi' + (accent ? ' accent' : '')}>
      <div className="kpi-top"><span className="kpi-icon"><Icon name={icon} size={16} /></span>{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-foot">
        {dir === 'new' ? <span className="delta flat">new</span>
          : <span className={'delta ' + dir}>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '•'} {Math.abs(change)}%</span>}
        <span className="muted">{sub || prev}</span>
      </div>
    </div>
  );
}

function Chip({ icon, label, value }) {
  return <div className="dash-chip"><Icon name={icon} size={15} /><span>{label}</span><b>{num(value)}</b></div>;
}

function Rate({ label, value, good }) {
  return (
    <div className="rate">
      <div className={'rate-value' + (value ? (good ? ' good' : ' bad') : '')}>{value != null ? value + '%' : '—'}</div>
      <div className="rate-label">{label}</div>
    </div>
  );
}

function FunnelSteps({ steps }) {
  const top = Math.max(1, steps[0].value);
  return (
    <div className="fsteps">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1].value : null;
        return (
          <div className="fstep" key={s.label}>
            <div className="fstep-head">
              <span>{s.label}</span>
              <b>{num(s.value)}{i > 0 && <small> {prev ? Math.round((s.value / prev) * 100) + '%' : '—'}</small>}</b>
            </div>
            <span className="fstep-bar"><span style={{ width: `${Math.max(2, (s.value / top) * 100)}%` }} /></span>
          </div>
        );
      })}
    </div>
  );
}

// Page order of the landing sections (classic layout) + a face for each.
const SECTION_META = {
  top_banner: { icon: '🏷️', order: 1 },
  hero_showcase: { icon: '🖼️', order: 2 },
  checkout: { icon: '🛒', order: 3 },
  size_chart: { icon: '📏', order: 4 },
  product_video: { icon: '🎬', order: 5 },
  benefits: { icon: '✨', order: 6 },
  usage: { icon: '📘', order: 7 },
  info_bar: { icon: 'ℹ️', order: 8 },
  reviews: { icon: '⭐', order: 9 },
  footer: { icon: '📞', order: 10 },
};

/** Exit share → colour from calm green to hot red. */
function heat(share) {
  if (share >= 40) return { fg: '#dc2626', bg: 'rgba(239,68,68,.10)', bar: 'linear-gradient(90deg,#f97316,#ef4444)' };
  if (share >= 20) return { fg: '#ea580c', bg: 'rgba(249,115,22,.09)', bar: 'linear-gradient(90deg,#facc15,#f97316)' };
  if (share > 0) return { fg: '#ca8a04', bg: 'rgba(250,204,21,.08)', bar: 'linear-gradient(90deg,#a3e635,#facc15)' };
  return { fg: '#059669', bg: 'transparent', bar: 'linear-gradient(90deg,#34d399,#10b981)' };
}

function sectionTip(key) {
  if (key === 'checkout') return 'Try fewer form fields, a clearer price/offer, or trust badges (COD, free returns) right above the button.';
  if (key === 'hero_showcase') return 'The first images decide fast — lead with your best photo and a short, bold promise.';
  if (key === 'top_banner') return 'Visitors leave before scrolling — make the banner and first screen load fast and match the ad.';
  if (key === 'size_chart') return 'Size confusion — make the chart easier to read or add a “not sure? call us” line.';
  if (key === 'reviews') return 'Add more real photo reviews to build trust.';
  return 'Tighten this section or move the order button closer to it.';
}

function Sections({ sections }) {
  const [view, setView] = useState('journey');
  const [shown, setShown] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(id); }, []);

  const rows = sections
    .filter((s) => s.views || s.exits || s.dwellSeconds)
    .map((s) => ({ ...s, ...(SECTION_META[s.key] || { icon: '▫️', order: 99 }) }));
  if (!rows.length) return null;

  const totalExits = rows.reduce((a, s) => a + (s.exits || 0), 0);
  const maxViews = Math.max(1, ...rows.map((s) => s.views || 0));
  const maxDwell = Math.max(1, ...rows.map((s) => s.dwellSeconds || 0));
  const ordered = [...rows].sort((a, b) => a.order - b.order);
  const topExit = [...rows].sort((a, b) => b.exits - a.exits)[0];
  const topTime = [...rows].sort((a, b) => b.dwellSeconds - a.dwellSeconds)[0];
  const topExitShare = totalExits ? Math.round((topExit.exits / totalExits) * 100) : 0;
  const totalViews = rows.reduce((a, s) => a + (s.views || 0), 0);
  const avgPerView = totalViews ? rows.reduce((a, s) => a + s.dwellSeconds, 0) / totalViews : 0;

  return (
    <div className="card sec-card">
      <div className="card-head">
        <div>
          <h3>Visitor journey</h3>
          <p className="page-sub">How far visitors scroll, where they spend time, and where they leave.</p>
        </div>
        <div className="seg sec-toggle">
          <button className={view === 'journey' ? 'is-active' : ''} onClick={() => setView('journey')}>Journey</button>
          <button className={view === 'table' ? 'is-active' : ''} onClick={() => setView('table')}>Table</button>
        </div>
      </div>

      <div className="sec-insights">
        <div className="sec-insight hot">
          <span className="sec-insight-icon">🚪</span>
          <div>
            <div className="sec-insight-label">Biggest drop-off</div>
            <div className="sec-insight-value">{topExit.exits ? <>{topExit.label} <b>{topExitShare}%</b></> : 'No exits yet'}</div>
          </div>
        </div>
        <div className="sec-insight warm">
          <span className="sec-insight-icon">⏱️</span>
          <div>
            <div className="sec-insight-label">Most attention</div>
            <div className="sec-insight-value">{topTime.label} <b>{formatDwell(topTime.dwellSeconds)}</b></div>
          </div>
        </div>
        <div className="sec-insight cool">
          <span className="sec-insight-icon">👀</span>
          <div>
            <div className="sec-insight-label">Avg. time per section view</div>
            <div className="sec-insight-value"><b>{formatDwell(avgPerView)}</b> · {num(totalExits)} exits</div>
          </div>
        </div>
      </div>

      {topExit.exits > 0 && topExitShare >= 25 && (
        <div className="sec-tip">
          <b>💡 Tip:</b> {topExitShare}% of people who leave do it at <b>{topExit.label}</b>. {sectionTip(topExit.key)}
        </div>
      )}

      {view === 'journey' ? (
        <ol className={'journey' + (shown ? ' is-shown' : '')}>
          {ordered.map((s, i) => {
            const share = totalExits ? Math.round((s.exits / totalExits) * 100) : 0;
            const h = heat(share);
            const reach = Math.round((s.views / maxViews) * 100);
            const avg = s.views ? s.dwellSeconds / s.views : 0;
            return (
              <li key={s.key} className="journey-step" style={{ background: h.bg, transitionDelay: `${i * 60}ms` }}>
                <span className="journey-dot" style={{ borderColor: h.fg }}>{s.icon}</span>
                <div className="journey-main">
                  <div className="journey-top">
                    <b>{s.label}</b>
                    {s === topExit && s.exits > 0 && <span className="journey-flag">Top exit</span>}
                    {s === topTime && <span className="journey-flag cool">Most time</span>}
                  </div>
                  <div className="journey-bars">
                    <div className="journey-bar" title={`${num(s.views)} views (${reach}% of the most-viewed section)`}>
                      <span className="journey-bar-fill reach" style={{ width: `${Math.max(2, reach)}%`, transitionDelay: `${i * 60}ms` }} />
                    </div>
                    <div className="journey-bar thin" title={`${formatDwell(s.dwellSeconds)} total time`}>
                      <span className="journey-bar-fill" style={{ width: `${Math.max(1, (s.dwellSeconds / maxDwell) * 100)}%`, background: '#8b5cf6', transitionDelay: `${i * 60 + 120}ms` }} />
                    </div>
                  </div>
                  <div className="journey-meta">
                    <span>👀 {num(s.views)} views</span>
                    <span>⏱️ {formatDwell(s.dwellSeconds)} total · {formatDwell(avg)} avg</span>
                  </div>
                </div>
                <div className="journey-exit" style={{ color: h.fg }}>
                  <div className="journey-exit-num">{s.exits ? `↘ ${num(s.exits)}` : '✓ 0'}</div>
                  <div className="journey-exit-label">{s.exits ? `left here · ${share}%` : 'no one left'}</div>
                  <div className="journey-exit-bar"><span style={{ width: `${share}%`, background: h.bar }} /></div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Section</th><th>Time spent</th><th className="num">Views</th><th className="num">Exits</th><th>Share of exits</th></tr></thead>
            <tbody>
              {[...rows].sort((a, b) => b.dwellSeconds - a.dwellSeconds).map((sec) => {
                const exitPct = totalExits ? Math.round((sec.exits / totalExits) * 100) : 0;
                return (
                  <tr key={sec.key}>
                    <td className="cell-strong">{sec.icon} {sec.label}</td>
                    <td><div className="meter-cell"><span style={{ minWidth: 62 }}>{formatDwell(sec.dwellSeconds)}</span><span className="meter"><span style={{ width: `${Math.round((sec.dwellSeconds / maxDwell) * 100)}%`, background: '#8b5cf6' }} /></span></div></td>
                    <td className="num">{num(sec.views)}</td>
                    <td className="num" style={{ color: sec.exits ? '#dc2626' : undefined, fontWeight: 600 }}>{num(sec.exits)}</td>
                    <td><div className="meter-cell"><span style={{ minWidth: 34 }}>{exitPct}%</span><span className="meter"><span style={{ width: `${exitPct}%`, background: heat(exitPct).bar }} /></span></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {view === 'journey' && (
        <div className="journey-legend">
          <span><i style={{ background: 'linear-gradient(90deg,#3b82f6,#06b6d4)' }} />Reach (views)</span>
          <span><i style={{ background: '#8b5cf6' }} />Time spent</span>
          <span><i style={{ background: 'linear-gradient(90deg,#f97316,#ef4444)' }} />Exits</span>
          <span className="muted">Sections in page order (top → bottom)</span>
        </div>
      )}
    </div>
  );
}

/** SVG chart: orders as bars, revenue as a line, with axis labels + hover. */
function Chart({ series, hourly }) {
  const [hover, setHover] = useState(null);
  const W = 640, H = 220, L = 40, R = 12, T = 12, B = 26;
  const maxOrders = Math.max(1, ...series.map((s) => s.orders));
  const maxRev = Math.max(1, ...series.map((s) => s.revenue));
  const bw = (W - L - R) / Math.max(1, series.length);
  const x = (i) => L + i * bw;
  const yO = (v) => H - B - (v / maxOrders) * (H - T - B);
  const yR = (v) => H - B - (v / maxRev) * (H - T - B);
  const line = series.map((s, i) => `${x(i) + bw / 2},${yR(s.revenue)}`).join(' ');
  const label = (s) => (hourly ? `${s.key.slice(11)}:00` : new Date(s.key + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }));
  const ticks = useMemo(() => {
    const n = series.length;
    const every = Math.max(1, Math.ceil(n / 7));
    return series.map((s, i) => (i % every === 0 ? i : null)).filter((i) => i != null);
  }, [series]);
  const empty = series.every((s) => !s.orders);
  const h = hover != null ? series[hover] : null;

  return (
    <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Orders and revenue">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - R} y1={T + (H - T - B) * f} y2={T + (H - T - B) * f} stroke="#eef2f6" />
            <text x={L - 6} y={T + (H - T - B) * f + 4} textAnchor="end" className="chart-axis">{Math.round(maxOrders * (1 - f))}</text>
          </g>
        ))}
        {series.map((s, i) => (
          <g key={s.key} onMouseEnter={() => setHover(i)}>
            <rect x={x(i)} y={T} width={bw} height={H - T - B} fill={hover === i ? '#f8fafc' : 'transparent'} />
            <rect x={x(i) + bw * 0.18} y={yO(s.orders)} width={Math.max(1, bw * 0.64)} height={H - B - yO(s.orders)} rx="2" fill="#e11d48" opacity={hover === i ? 1 : 0.8} />
          </g>
        ))}
        {!empty && <polyline points={line} fill="none" stroke="#0d9488" strokeWidth="2" strokeLinejoin="round" pointerEvents="none" />}
        {ticks.map((i) => (
          <text key={i} x={x(i) + bw / 2} y={H - 8} textAnchor="middle" className="chart-axis">{label(series[i])}</text>
        ))}
      </svg>
      <div className="chart-legend">
        <span><i style={{ background: '#e11d48' }} />Orders</span>
        <span><i style={{ background: '#0d9488' }} />Revenue</span>
        {h ? <span className="chart-hover">{label(h)}: <b>{plural(h.orders, 'order')}</b> · <b>{money(h.revenue)}</b>{h.visitors != null ? ` · ${num(h.visitors)} visitors` : ''}</span>
          : empty ? <span className="muted">No orders in this period</span> : <span className="muted">Hover a bar for details</span>}
      </div>
    </div>
  );
}

/** Where orders come from (district in the address, else the IP's city) + fake-order risk. */
function AreasCard({ areas, risk }) {
  const max = Math.max(1, ...areas.map((a) => a.orders));
  const high = risk.high || 0;
  const medium = risk.medium || 0;
  return (
    <div className="card">
      <div className="card-head">
        <h3>Orders by area</h3>
        <span className="muted">
          {high > 0 && <span className="err-text">{plural(high, 'high-risk order')}</span>}
          {high > 0 && medium > 0 && ' · '}
          {medium > 0 && <span style={{ color: '#d97706' }}>{medium} to check</span>}
        </span>
      </div>
      {areas.length === 0 ? <Empty>No orders in this period.</Empty> : (
        <ul className="bar-list">
          {areas.map((a) => {
            const name = a.district ? cap(a.district) + (a.division && a.division !== a.district ? ', ' + cap(a.division) : '') : 'Unknown area';
            const failRate = a.delivered + a.failed ? Math.round((a.failed / (a.delivered + a.failed)) * 100) : null;
            return (
              <li key={a.district + '|' + a.division}>
                <div className="bar-list-top">
                  <span>{name}{a.byIp === a.orders && a.district ? <small className="muted"> (by IP)</small> : null}</span>
                  <b>
                    {plural(a.orders, 'order')}
                    {a.failed > 0 && <small className="err-text"> · {a.failed} cancelled/returned{failRate != null ? ` (${failRate}%)` : ''}</small>}
                    {a.risky > 0 && <small style={{ color: '#d97706' }}> · {a.risky} risky</small>}
                  </b>
                </div>
                <span className="meter"><span style={{ width: `${(a.orders / max) * 100}%`, background: '#0ea5e9' }} /></span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted" style={{ margin: '10px 0 0', fontSize: '.8rem' }}>Area comes from the district written in the address; when there is none, from the internet (IP) location — mobile data often shows the operator’s city.</p>
    </div>
  );
}
