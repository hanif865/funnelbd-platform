import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { money, num } from '../constants.js';
import { FunnelFilter, useFunnel } from '../funnel.jsx';
import { Pill, Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7d', label: 'Last 7 days' },
  { key: 'last_14d', label: 'Last 14 days' },
  { key: 'last_30d', label: 'Last 30 days' },
  { key: 'this_month', label: 'This month' },
];

/** ROAS colour cue: ≥2× green, ≥1× amber, <1× red, no data grey. */
function roasColor(r) {
  if (r == null) return '#94a3b8';
  if (r >= 2) return '#059669';
  if (r >= 1) return '#d97706';
  return '#dc2626';
}
const roasText = (r) => (r == null ? '—' : r.toFixed(2) + '×');
const CUR_SYMBOL = { USD: '$', BDT: '৳', EUR: '€', GBP: '£', INR: '₹' };
/** Amount in the ad account's own currency ($12.40, ৳500…). */
function cur(amount, currency) {
  const v = Number(amount) || 0;
  if (!currency || currency === 'BDT') return money(Math.round(v));
  const sym = CUR_SYMBOL[currency];
  const txt = v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return sym ? sym + txt : txt + ' ' + currency;
}

// Read-only spend + ROAS report with an AI analyst box. Joins Meta campaign
// spend to FunnelBD order revenue (matched via tracking.campaignId). No action
// here spends money or changes an ad — analysis only.
function AdsReport() {
  const [range, setRange] = useState('last_7d');
  const [funnel, setFunnel] = useState(''); // '' = all funnels
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);

  const [aiOn, setAiOn] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    try { setReport((await api('/meta/report', { params: { range, funnel: funnel || undefined } })).report); }
    catch (e) { setErr(e.message); setReport(null); }
    finally { setLoading(false); }
  }, [range, funnel]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api('/ai/status').then((d) => setAiOn(!!d.configured)).catch(() => setAiOn(false)); }, []);

  async function ask(overview) {
    setAsking(true); setAnswer('');
    try {
      const d = await api('/meta/report/ask', {
        method: 'POST',
        body: { range, funnel: funnel || undefined, question: overview ? '' : question },
      });
      setAnswer(d.answer || '');
      if (d.report) setReport(d.report);
    } catch (e) { setAnswer('⚠️ ' + e.message); }
    finally { setAsking(false); }
  }

  const t = report?.totals;

  return (
    <div style={{ marginTop: 28 }}>
      <div className="page-head" style={{ alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>Reports &amp; ROAS</h2>
          <p className="muted" style={{ margin: 0 }}>Ad spend matched to your order revenue. Read-only — nothing here changes an ad.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <FunnelFilter value={funnel} onChange={setFunnel} />
          <select value={range} onChange={(e) => setRange(e.target.value)} className="funnel-filter">
            {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
          <button className="btn-ghost" onClick={load} disabled={loading}><Icon name="refresh" size={15} /> Refresh</button>
        </div>
      </div>

      {err && <Notice type="err">{err}</Notice>}
      {loading && !report && <p className="muted">Loading report…</p>}

      {report && (
        <>
          <div className="stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12, margin: '12px 0 16px' }}>
            <div className="card" style={{ padding: 14 }}><div className="muted" style={{ fontSize: '.8rem' }}>Spend</div><div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{report.needsRate ? cur(t.spendNative, report.currency) : money(Math.round(t.spend))}</div>{report.currency && report.currency !== 'BDT' && <div className="muted" style={{ fontSize: '.75rem' }}>{cur(t.spendNative, report.currency)} billed{report.bdtRate ? ` · ৳${report.bdtRate}/${report.currency}` : ''}</div>}</div>
            <div className="card" style={{ padding: 14 }}><div className="muted" style={{ fontSize: '.8rem' }}>Orders (from ads)</div><div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{num(t.attributedOrders)}</div><div className="muted" style={{ fontSize: '.75rem' }}>{num(t.allOrders)} total · {num(t.unattributedOrders)} untagged</div></div>
            <div className="card" style={{ padding: 14 }}><div className="muted" style={{ fontSize: '.8rem' }}>ROAS (placed)</div><div style={{ fontSize: '1.35rem', fontWeight: 700, color: roasColor(t.attributedRoas) }}>{roasText(t.attributedRoas)}</div><div className="muted" style={{ fontSize: '.75rem' }}>blended {roasText(t.blendedRoas)}</div></div>
            <div className="card" style={{ padding: 14 }}><div className="muted" style={{ fontSize: '.8rem' }}>ROAS (delivered)</div><div style={{ fontSize: '1.35rem', fontWeight: 700, color: roasColor(t.attributedDeliveredRoas) }}>{roasText(t.attributedDeliveredRoas)}</div><div className="muted" style={{ fontSize: '.75rem' }}>realised COD cash</div></div>
            <div className="card" style={{ padding: 14 }}><div className="muted" style={{ fontSize: '.8rem' }}>Avg. cost / order</div><div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{t.avgCpa != null ? money(t.avgCpa) : '—'}</div></div>
          </div>

          {report.rows.length === 0 ? (
            <div className="empty">No campaigns in this ad account for {report.rangeLabel.toLowerCase()}.</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Campaign</th><th>Status</th><th className="num">Spend</th><th className="num">Orders</th><th className="num">Revenue</th><th className="num">Delivered</th><th className="num">ROAS</th><th className="num">Cost/order</th></tr>
                </thead>
                <tbody>
                  {report.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="cell-strong">{r.name}</td>
                      <td><Pill color={r.status === 'ACTIVE' ? '#10b981' : '#6b7280'} small>{r.status}</Pill></td>
                      <td className="num">{report.needsRate ? cur(r.spendNative, report.currency) : money(Math.round(r.spend))}</td>
                      <td className="num">{num(r.orders)}</td>
                      <td className="num">{money(r.revenue)}</td>
                      <td className="num">{money(r.deliveredRevenue)}</td>
                      <td className="num" style={{ fontWeight: 700, color: roasColor(r.roas) }} title={'Delivered ROAS ' + roasText(r.deliveredRoas)}>{roasText(r.roas)}</td>
                      <td className="num">{r.cpa != null ? money(r.cpa) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ fontSize: '.78rem', marginTop: 8 }}>
            ROAS = revenue ÷ spend. <b style={{ color: '#059669' }}>≥2×</b> good · <b style={{ color: '#d97706' }}>1–2×</b> watch · <b style={{ color: '#dc2626' }}>&lt;1×</b> losing. “Delivered” counts only delivered COD orders. Spend is in the ad account’s currency and timezone, so day edges can differ slightly from Bangladesh-time orders.
          </p>

          {/* AI analyst — read-only */}
          <div className="card" style={{ marginTop: 18 }}>
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="sparkles" size={16} /> Ask AI about these numbers</h3>
            {!aiOn ? (
              <p className="muted" style={{ marginTop: 0, fontSize: '.86rem' }}>AI is not configured yet — the platform super-admin can add an API key under Platform → AI settings. The report above works without it.</p>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    style={{ flex: 1, minWidth: 220 }}
                    placeholder="e.g. কোন ক্যাম্পেইন বন্ধ করা উচিত? / Which campaign is wasting money?"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && question.trim() && !asking) ask(false); }}
                  />
                  <button className="btn-primary" disabled={asking || !question.trim()} onClick={() => ask(false)}>{asking ? 'Thinking…' : 'Ask'}</button>
                  <button className="btn-ghost" disabled={asking} onClick={() => ask(true)}>Overview</button>
                </div>
                {answer && (
                  <div style={{ marginTop: 14, whiteSpace: 'pre-wrap', lineHeight: 1.6, background: 'var(--surface-2, #f8fafc)', borderRadius: 8, padding: '12px 14px', fontSize: '.92rem' }}>{answer}</div>
                )}
                <p className="muted" style={{ fontSize: '.75rem', marginTop: 10, marginBottom: 0 }}>The analyst only reads these numbers and advises — it can’t create, edit, pause or spend on ads.</p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const CTAS = ['SHOP_NOW', 'ORDER_NOW', 'BUY_NOW', 'GET_OFFER', 'LEARN_MORE'];
const GENDERS = [{ k: 'all', l: 'Everyone' }, { k: 'female', l: 'Women' }, { k: 'male', l: 'Men' }];
const LAUNCH_COLOR = { active: '#10b981', paused: '#6b7280', failed: '#dc2626' };

// Guided ad launch: pick a funnel → AI drafts a plan → review/edit → create the
// whole campaign PAUSED → explicit Activate (the spending step, behind a confirm).
function AdCreate({ cfg, onConfigure }) {
  const { funnels } = useFunnel();
  const [funnel, setFunnel] = useState('');
  const [plan, setPlan] = useState(null);
  const [meta, setMeta] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState(null);
  const [launches, setLaunches] = useState([]);
  const [busyId, setBusyId] = useState('');

  useEffect(() => { if (funnels.length && !funnel) setFunnel(String(funnels[0]._id)); }, [funnels, funnel]);

  const loadLaunches = useCallback(async () => {
    try { setLaunches((await api('/meta/ads/launches')).launches || []); } catch { /* ignore */ }
  }, []);
  useEffect(() => { loadLaunches(); }, [loadLaunches]);

  const set = (k, v) => setPlan((p) => ({ ...p, [k]: v }));

  async function draft() {
    if (!funnel) return;
    setDrafting(true); setMsg(null); setPlan(null);
    try {
      const d = await api('/meta/ads/plan', { method: 'POST', body: { funnel } });
      setPlan(d.plan); setMeta(d.meta);
      if (!d.meta.aiUsed) setMsg({ ok: true, text: 'AI is off on the server — showing an editable draft from your product. Set an API key to get AI-written copy.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setDrafting(false); }
  }

  async function create() {
    setCreating(true); setMsg(null);
    try {
      const d = await api('/meta/ads/launch', { method: 'POST', body: { funnel, plan } });
      setMsg({ ok: true, text: 'Created as PAUSED — nothing is spending yet. Review it in the list below, then Activate when ready.' });
      setPlan(null); setMeta(null);
      setLaunches((list) => [d.launch, ...list]);
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setCreating(false); }
  }

  async function activate(l) {
    const native = l.currency && l.currency !== 'BDT' && l.budgetNative ? ` (= ${cur(l.budgetNative, l.currency)} on your ${l.currency} ad account)` : '';
    if (!window.confirm(`Activate "${l.name}"?\n\nThis starts spending about ৳${l.dailyBudget}/day${native} on Meta until you pause it.`)) return;
    setBusyId(l._id); setMsg(null);
    try {
      const d = await api(`/meta/ads/launch/${l._id}/activate`, { method: 'POST' });
      setLaunches((list) => list.map((x) => (x._id === l._id ? d.launch : x)));
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusyId(''); }
  }

  async function pause(l) {
    setBusyId(l._id); setMsg(null);
    try {
      const d = await api(`/meta/ads/launch/${l._id}/pause`, { method: 'POST' });
      setLaunches((list) => list.map((x) => (x._id === l._id ? d.launch : x)));
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusyId(''); }
  }

  return (
    <div style={{ marginTop: 28 }}>
      <div className="page-head" style={{ alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>Create an ad</h2>
          <p className="muted" style={{ margin: 0 }}>AI drafts a campaign for a funnel. It’s created <b>paused</b> — you activate it yourself.</p>
        </div>
      </div>

      {!cfg.canCreate && (
        <Notice type="err">
          Add your <b>Facebook Page id</b> in the connection settings before creating ads.{' '}
          <button className="btn-ghost sm" onClick={onConfigure}>Open settings</button>
        </Notice>
      )}
      {msg && <Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice>}

      <div className="card">
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="fld" style={{ margin: 0, minWidth: 220 }}>
            <label>Funnel to advertise</label>
            <select value={funnel} onChange={(e) => setFunnel(e.target.value)}>
              {funnels.map((f) => <option key={f._id} value={f._id}>{f.name || f.slug}</option>)}
            </select>
          </div>
          <button className="btn-primary" onClick={draft} disabled={drafting || !funnel || !cfg.canCreate}>
            <Icon name="sparkles" size={15} /> {drafting ? 'Drafting…' : 'Draft with AI'}
          </button>
        </div>

        {plan && (
          <div style={{ marginTop: 18, borderTop: '1px solid var(--border,#e5e7eb)', paddingTop: 16 }}>
            <div className="two-col">
              <div className="fld"><label>Campaign name (internal)</label>
                <input value={plan.campaignName} onChange={(e) => set('campaignName', e.target.value)} /></div>
              <div className="fld"><label>Daily budget (৳)</label>
                <input type="number" min="100" value={plan.dailyBudget} onChange={(e) => set('dailyBudget', e.target.value)} /></div>
            </div>
            <div className="fld"><label>Primary text (ad body)</label>
              <textarea rows={4} value={plan.primaryText} onChange={(e) => set('primaryText', e.target.value)} /></div>
            <div className="two-col">
              <div className="fld"><label>Headline</label>
                <input value={plan.headline} onChange={(e) => set('headline', e.target.value)} /></div>
              <div className="fld"><label>Description</label>
                <input value={plan.description} onChange={(e) => set('description', e.target.value)} /></div>
            </div>
            <div className="two-col">
              <div className="fld"><label>Button</label>
                <select value={plan.cta} onChange={(e) => set('cta', e.target.value)}>{CTAS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}</select></div>
              <div className="fld"><label>Audience</label>
                <select value={plan.genders} onChange={(e) => set('genders', e.target.value)}>{GENDERS.map((g) => <option key={g.k} value={g.k}>{g.l}</option>)}</select></div>
            </div>
            <div className="two-col">
              <div className="fld"><label>Age min</label>
                <input type="number" min="13" max="65" value={plan.ageMin} onChange={(e) => set('ageMin', e.target.value)} /></div>
              <div className="fld"><label>Age max</label>
                <input type="number" min="13" max="65" value={plan.ageMax} onChange={(e) => set('ageMax', e.target.value)} /></div>
            </div>
            <div className="fld"><label>Destination link</label>
              <input value={plan.destinationUrl} onChange={(e) => set('destinationUrl', e.target.value)} /></div>
            <div className="fld"><label>Image URL</label>
              <input value={plan.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} placeholder="https://…" />
              {plan.imageUrl ? <img src={plan.imageUrl} alt="" style={{ marginTop: 8, maxHeight: 120, borderRadius: 8 }} onError={(e) => { e.target.style.display = 'none'; }} /> : null}
            </div>
            <p className="muted" style={{ fontSize: '.78rem' }}>Targets Bangladesh. {meta?.pixelConfigured ? 'Optimised for purchases (pixel connected).' : 'Optimised for link clicks (no pixel connected).'} Age/audience tune the reach.</p>
            <div className="save-bar" style={{ display: 'flex', gap: 8 }}>
              <button className="btn-primary" onClick={create} disabled={creating}>{creating ? 'Creating…' : 'Create (paused)'}</button>
              <button className="btn-ghost" onClick={() => setPlan(null)} disabled={creating}>Discard</button>
            </div>
          </div>
        )}
      </div>

      {launches.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <h3 style={{ marginBottom: 8 }}>Your launches</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Campaign</th><th>Status</th><th className="num">Daily budget</th><th>Created</th><th>Action</th></tr></thead>
              <tbody>
                {launches.map((l) => (
                  <tr key={l._id}>
                    <td className="cell-strong">{l.name}{l.error ? <div className="muted" style={{ fontSize: '.75rem', color: '#dc2626' }}>{l.error}</div> : null}</td>
                    <td><Pill color={LAUNCH_COLOR[l.status] || '#6b7280'} small>{l.status}</Pill></td>
                    <td className="num">{money(l.dailyBudget)}{l.currency && l.currency !== 'BDT' && l.budgetNative ? <div className="muted" style={{ fontSize: '.75rem' }}>{cur(l.budgetNative, l.currency)}</div> : null}</td>
                    <td className="muted">{new Date(l.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td>
                    <td>
                      {l.status === 'paused' && <button className="btn-primary sm" disabled={busyId === l._id} onClick={() => activate(l)}>{busyId === l._id ? '…' : 'Activate'}</button>}
                      {l.status === 'active' && <button className="btn-ghost sm danger" disabled={busyId === l._id} onClick={() => pause(l)}>{busyId === l._id ? '…' : 'Pause'}</button>}
                      {l.status === 'failed' && <span className="muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: '.78rem', marginTop: 8 }}>Activating starts real spend on Meta. New ads are always created paused; Claude never activates them for you.</p>
        </div>
      )}
    </div>
  );
}

// Per-tenant Meta Ads control: paste a token + ad account, then view campaigns
// and pause/resume them. Account-scoped via the JWT (not funnel-scoped).
export default function MetaAds() {
  const [cfg, setCfg] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [form, setForm] = useState({ accessToken: '', adAccountId: '', pageId: '', pixelId: '', bdtRate: '' });
  const [campaigns, setCampaigns] = useState([]);
  const [acctCur, setAcctCur] = useState({ currency: '', bdtRate: 1 });
  const [loadingC, setLoadingC] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadCfg = useCallback(async () => {
    const d = await api('/meta');
    setCfg(d);
    setForm((f) => ({ ...f, adAccountId: d.adAccountId || '', pageId: d.pageId || '', pixelId: d.pixelId || '', bdtRate: d.bdtRate ? String(d.bdtRate) : '' }));
    return d;
  }, []);

  const loadCampaigns = useCallback(async () => {
    setLoadingC(true); setMsg(null);
    try { const d = await api('/meta/campaigns'); setCampaigns(d.campaigns || []); setAcctCur({ currency: d.currency || '', bdtRate: d.bdtRate || 0 }); }
    catch (e) { setMsg({ ok: false, text: e.message }); setCampaigns([]); }
    finally { setLoadingC(false); }
  }, []);

  useEffect(() => { loadCfg().then((d) => { if (d.connected) loadCampaigns(); else setShowSettings(true); }); }, [loadCfg, loadCampaigns]);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      const d = await api('/meta', { method: 'PUT', body: form });
      setCfg(d);
      setForm((f) => ({ ...f, accessToken: '' }));
      if (d.connected) { setShowSettings(false); loadCampaigns(); }
      else setMsg({ ok: false, text: 'Enter both the access token and ad account id.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  async function toggle(c) {
    const next = c.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setBusy(true); setMsg(null);
    try {
      await api('/meta/campaigns/' + c.id + '/status', { method: 'PATCH', body: { status: next } });
      setCampaigns((list) => list.map((x) => (x.id === c.id ? { ...x, status: next } : x)));
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  if (!cfg) return <p className="muted">Loading…</p>;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Meta Ads</h1>
          <p className="muted" style={{ margin: 0 }}>Connect your Facebook ad account to view campaigns and pause / resume them here.</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {cfg.connected && <button className="btn-ghost" onClick={loadCampaigns}><Icon name="refresh" size={15} /> Refresh</button>}
          <button className="btn-ghost" onClick={() => setShowSettings((s) => !s)}><Icon name="settings" size={15} /> {cfg.connected ? 'Connection' : 'Connect'}</button>
        </div>
      </div>

      {msg && <Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice>}

      {showSettings && (
        <div className="card">
          <h3>{cfg.connected ? 'Connection settings' : 'Connect Meta'}</h3>
          <p className="muted" style={{ marginTop: 0, fontSize: '.86rem' }}>
            Paste a Meta access token with <b>ads_read</b> + <b>ads_management</b> and your ad account id. Get them from Meta Business → Business Settings → System Users (long-lived token) and Ad Accounts.
          </p>
          <div className="two-col">
            <div className="fld"><label>Access token {cfg.accessTokenSet && <span className="ok-text">✓ set</span>}</label>
              <input type="password" placeholder={cfg.accessTokenSet ? '•••• (enter a new token to change)' : 'EAAG…'} value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} autoComplete="off" />
            </div>
            <div className="fld"><label>Ad account id</label>
              <input placeholder="act_1234567890 or 1234567890" value={form.adAccountId} onChange={(e) => setForm({ ...form, adAccountId: e.target.value })} />
            </div>
            <div className="fld"><label>Facebook Page id <span className="muted">(needed to create ads)</span></label>
              <input placeholder="1234567890" value={form.pageId} onChange={(e) => setForm({ ...form, pageId: e.target.value })} />
            </div>
            <div className="fld"><label>Pixel id <span className="muted">(optional — enables purchase optimisation)</span></label>
              <input placeholder="1234567890" value={form.pixelId} onChange={(e) => setForm({ ...form, pixelId: e.target.value })} />
            </div>
            <div className="fld"><label>Taka per 1 {acctCur.currency && acctCur.currency !== 'BDT' ? acctCur.currency : 'USD'} <span className="muted">(only if your ad account is billed in dollars — what your bank charges, e.g. 125)</span></label>
              <input type="number" min="1" step="0.01" placeholder="125" value={form.bdtRate} onChange={(e) => setForm({ ...form, bdtRate: e.target.value })} />
            </div>
          </div>
          <div className="save-bar"><button className="btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save & connect'}</button></div>
        </div>
      )}

      {cfg.connected && acctCur.currency && acctCur.currency !== 'BDT' && !acctCur.bdtRate && (
        <Notice type="err">Your ad account is billed in {acctCur.currency}. Open <b>Connection</b> and set “Taka per 1 {acctCur.currency}” — without it ROAS can’t be worked out and new ads can’t be created (a ৳ budget would otherwise be read as {acctCur.currency}).</Notice>
      )}

      {cfg.connected && (
        loadingC ? <p className="muted">Loading campaigns…</p> :
        campaigns.length === 0 && !msg ? <div className="empty">No campaigns in this ad account.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Campaign</th><th>Status</th><th>Objective</th><th className="num">Daily budget</th><th className="num">Spend (7 days incl. today)</th><th className="num">Impressions</th><th className="num">Clicks</th><th className="num" title="Website purchases as Facebook counts them">Purchases</th><th className="num">Cost / purchase</th><th>Action</th></tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{c.name}</td>
                    <td><Pill color={c.status === 'ACTIVE' ? '#10b981' : '#6b7280'} small>{c.status}</Pill></td>
                    <td className="muted">{(c.objective || '').replace(/^OUTCOME_/, '')}</td>
                    <td className="num">{c.dailyBudget != null ? <>{cur(c.dailyBudget, c.currency)}{c.budgetLevel === 'adset' && <div className="muted" style={{ fontSize: '.72rem' }}>set on ad sets</div>}</> : '—'}</td>
                    <td className="num">{cur(c.spend, c.currency)}{c.currency && c.currency !== 'BDT' && acctCur.bdtRate > 0 && <div className="muted" style={{ fontSize: '.72rem' }}>≈ {money(Math.round(c.spend * acctCur.bdtRate))}</div>}</td>
                    <td className="num">{num(c.impressions)}</td>
                    <td className="num">{num(c.clicks)}</td>
                    <td className="num cell-strong">{num(c.purchases || 0)}</td>
                    <td className="num">{c.costPerPurchase != null ? <>{cur(c.costPerPurchase, c.currency)}{c.currency && c.currency !== 'BDT' && acctCur.bdtRate > 0 && <div className="muted" style={{ fontSize: '.72rem' }}>≈ {money(Math.round(c.costPerPurchase * acctCur.bdtRate))}</div>}</> : '—'}</td>
                    <td>
                      <button className={c.status === 'ACTIVE' ? 'btn-ghost sm danger' : 'btn-primary sm'} disabled={busy} onClick={() => toggle(c)}>
                        {c.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {cfg.connected && <AdCreate cfg={cfg} onConfigure={() => setShowSettings(true)} />}
      {cfg.connected && <AdsReport />}
    </div>
  );
}
