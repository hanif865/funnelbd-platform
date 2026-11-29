import { useEffect, useState, useCallback } from 'react';
import { useFunnelApi } from '../funnel.jsx';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

export default function Delivery() {
  const fapi = useFunnelApi();
  const [zones, setZones] = useState([]);
  const [free, setFree] = useState({ enabled: false, threshold: 0, allFree: false, returnNote: true, returnCharge: 150, returnText: '' });
  const [defaultReturnText, setDefaultReturnText] = useState('');
  const [adding, setAdding] = useState({ name: '', charge: '' });
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    const [z, s] = await Promise.all([fapi('/zones'), fapi('/settings')]);
    setZones(z.zones);
    setFree({ returnNote: true, returnCharge: 150, returnText: '', ...(s.freeDelivery || { enabled: false, threshold: 0, allFree: false }) });
    setDefaultReturnText(s.returnNoteDefaultText || '');
  }, [fapi]);
  useEffect(() => { load(); }, [load]);

  async function addZone() {
    if (!adding.name.trim()) return;
    await fapi('/zones', { method: 'POST', body: { name: adding.name, charge: Number(adding.charge) || 0 } });
    setAdding({ name: '', charge: '' });
    load();
  }
  async function updateZone(id, patch) { await fapi('/zones/' + id, { method: 'PUT', body: patch }); load(); }
  async function deleteZone(id) {
    try { await fapi('/zones/' + id, { method: 'DELETE' }); load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  async function saveFree() {
    await fapi('/settings', { method: 'PUT', body: { freeDelivery: free } });
    setMsg({ ok: true, text: 'Free delivery settings saved.' });
  }

  return (
    <div>
      <div className="page-head"><h1>Delivery</h1></div>
      {msg && <Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice>}

      <div className="card">
        <h3>Delivery zones</h3>
        {zones.length === 0 && (
          <p className="err">Customers cannot order from this funnel until it has at least one delivery zone.</p>
        )}
        {zones.map((z) => (
          <div className="zone-edit" key={z._id}>
            <input value={z.name} onChange={(e) => setZones(zones.map((x) => x._id === z._id ? { ...x, name: e.target.value } : x))} onBlur={() => updateZone(z._id, { name: z.name })} />
            <input type="number" value={z.charge} onChange={(e) => setZones(zones.map((x) => x._id === z._id ? { ...x, charge: e.target.value } : x))} onBlur={() => updateZone(z._id, { charge: Number(z.charge) || 0 })} />
            <label className="cbx"><input type="checkbox" checked={z.isDefault} onChange={() => updateZone(z._id, { isDefault: true })} /> Default</label>
            <button className="btn-ghost sm danger" onClick={() => deleteZone(z._id)} title="Delete"><Icon name="trash" size={15} /></button>
          </div>
        ))}
        <div className="zone-edit add">
          <input placeholder="New zone name" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
          <input type="number" placeholder="Charge" value={adding.charge} onChange={(e) => setAdding({ ...adding, charge: e.target.value })} />
          <button className="btn-primary" onClick={addZone}>Add</button>
        </div>
      </div>

      <div className="card">
        <h3>Free delivery</h3>
        <label className="cbx"><input type="checkbox" checked={free.allFree} onChange={(e) => setFree({ ...free, allFree: e.target.checked })} /> Free delivery on all orders</label>
        <label className="cbx" style={{ marginTop: 8 }}><input type="checkbox" checked={free.enabled} onChange={(e) => setFree({ ...free, enabled: e.target.checked })} /> Free above a set amount</label>
        {free.enabled && !free.allFree && (
          <div className="fld" style={{ marginTop: 8 }}><label>Minimum order (৳)</label>
            <input type="number" value={free.threshold} onChange={(e) => setFree({ ...free, threshold: Number(e.target.value) || 0 })} />
          </div>
        )}
        {(free.allFree || free.enabled) && (
          <div className="return-note-box">
            <label className="cbx"><input type="checkbox" checked={free.returnNote !== false} onChange={(e) => setFree({ ...free, returnNote: e.target.checked })} /> Show a return-charge note above the order button when delivery is free</label>
            {free.returnNote !== false && (
              <>
                <div className="fld" style={{ marginTop: 8 }}>
                  <label>Return delivery charge (৳)</label>
                  <input type="number" min="0" value={free.returnCharge ?? 150} onChange={(e) => setFree({ ...free, returnCharge: Number(e.target.value) || 0 })} style={{ maxWidth: 160 }} />
                </div>
                <div className="fld">
                  <label>Note text <span className="muted">(optional — {'{charge}'} is replaced with the amount)</span></label>
                  <textarea rows={2} value={free.returnText || ''} onChange={(e) => setFree({ ...free, returnText: e.target.value })} placeholder={defaultReturnText} />
                </div>
                <p className="muted" style={{ fontSize: '.8rem', margin: '0 0 4px' }}>Customers will see:</p>
                <p className="return-note-preview">ℹ️ {(free.returnText || defaultReturnText).replace(/\{charge\}/g, String(free.returnCharge ?? 150).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]))}</p>
              </>
            )}
          </div>
        )}
        <div className="save-bar"><button className="btn-primary" onClick={saveFree}>Save</button></div>
      </div>
    </div>
  );
}
