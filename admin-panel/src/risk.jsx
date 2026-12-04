import { Pill } from './components/ui.jsx';

// Fake-order risk + customer area helpers shared by the order list / detail.
export const cap = (s) => String(s || '').split(' ').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ');

/** "Bagerhat, Khulna" from the typed address, else "Dhaka (by IP)". */
export function areaText(o) {
  const d = o?.area?.district;
  if (d) return cap(d) + (o.area.division && o.area.division !== d ? ', ' + cap(o.area.division) : '');
  const parts = [o?.tracking?.geoCity, o?.tracking?.geoRegion].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
  return parts.length ? parts.map(cap).join(', ') + ' (by IP)' : '';
}

export const RISK_COLOR = { high: '#dc2626', medium: '#d97706', low: '#16a34a' };
export const RISK_LABEL = { high: 'High risk', medium: 'Check first', low: 'Low risk' };

/** Shown only for medium/high, so normal orders stay clean. */
export function RiskPill({ risk, always = false }) {
  if (!risk?.level || (risk.level === 'low' && !always)) return null;
  return (
    <Pill color={RISK_COLOR[risk.level]} small title={(risk.reasons || []).join('\n')}>
      {RISK_LABEL[risk.level]} · {risk.score}
    </Pill>
  );
}

// Courier-wide parcel history (SafeCommerce Courier API) for the order's number.
export const COURIER_LEVEL_COLOR = { safe: '#16a34a', medium: '#d97706', high: '#dc2626', new: '#64748b', unknown: '#64748b' };

/** Delivery ratio as a ratio color: ≥80 green, ≥50 amber, else red. */
export function ratioColor(r) {
  if (r == null) return '#64748b';
  return r >= 80 ? '#16a34a' : r >= 50 ? '#d97706' : '#dc2626';
}

/** "📦 85% · 20" — delivered % across couriers and parcel count. Hidden until checked. */
export function CourierPill({ check }) {
  if (!check?.ok) return null;
  if (!check.total) return <Pill color="#64748b" small title="No parcels on record with any courier">📦 New</Pill>;
  return (
    <Pill color={ratioColor(check.ratio)} small title={`${check.delivered} delivered · ${check.cancelled} cancelled of ${check.total} parcels (all couriers)`}>
      📦 {check.ratio ?? '—'}% · {check.total}
    </Pill>
  );
}
