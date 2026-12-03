import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useFunnel } from '../funnel.jsx';
import { getImpersonate, setImpersonate } from '../api.js';
import { useSystemHealth, SystemBanner } from './SystemHealth.jsx';
import Icon from './Icon.jsx';

// Sidebar navigation, grouped. adminOnly items are hidden for staff
// (staff = order management only).
const NAV = [
  {
    section: 'Sales',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
      { to: '/orders', label: 'Orders', icon: 'orders' },
      { to: '/incomplete', label: 'Incomplete orders', icon: 'clock' },
    ],
  },
  {
    section: 'Store',
    items: [
      { to: '/funnels', label: 'Funnels', icon: 'funnel', adminOnly: true },
      { to: '/offers', label: 'Offers', icon: 'tag', adminOnly: true },
      { to: '/form-builder', label: 'Checkout form', icon: 'form', adminOnly: true },
      { to: '/delivery', label: 'Delivery', icon: 'truck', adminOnly: true },
      { to: '/order-call', label: 'Confirmation call', icon: 'phone', adminOnly: true },
      { to: '/page-editor', label: 'Landing page', icon: 'layout', adminOnly: true },
      { to: '/page-builder', label: 'Page builder', icon: 'sparkles', adminOnly: true },
      { to: '/builder', label: 'AI HTML builder', icon: 'megaphone', adminOnly: true },
      { to: '/media', label: 'Media library', icon: 'image', adminOnly: true },
      { to: '/domains', label: 'Domains', icon: 'globe', adminOnly: true },
    ],
  },
  {
    section: 'System',
    items: [
      { to: '/meta-ads', label: 'Meta Ads', icon: 'megaphone', adminOnly: true },
      { to: '/tracking', label: 'Tracking', icon: 'chart', adminOnly: true },
      { to: '/settings', label: 'Settings', icon: 'settings', adminOnly: true },
      { to: '/notifications', label: 'Notifications', icon: 'bell' },
      { to: '/system', label: 'System status', icon: 'pulse', badge: 'errors' },
    ],
  },
];

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

function FunnelSwitcher() {
  const { funnels, funnelId, setFunnelId, isAdmin } = useFunnel();
  if (!isAdmin || funnels.length === 0) return null;
  return (
    <label className="funnel-switch" title="Which funnel the Store, Tracking and Settings pages edit">
      <Icon name="funnel" size={15} />
      <span className="funnel-switch-label">Editing</span>
      <select value={funnelId} onChange={(e) => setFunnelId(e.target.value)}>
        {funnels.map((f) => (
          <option key={f._id} value={f._id}>
            {f.name || f.slug}{f.active ? '' : ' (off)'}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function Layout() {
  const { admin, logout } = useAuth();
  const sys = useSystemHealth();
  const dbDown = sys.unreachable || (sys.health && sys.health.db?.state !== 'connected');
  const badgeCount = sys.unseen.length + (dbDown ? 1 : 0);
  const isSuperadmin = admin?.role === 'superadmin';
  const isAdmin = admin?.role === 'admin' || isSuperadmin; // superadmin can do admin things
  const impersonating = isSuperadmin && getImpersonate();
  const impName = impersonating ? (localStorage.getItem('fbd_admin_impersonate_name') || 'a client account') : '';

  function exitImpersonation() {
    setImpersonate('');
    localStorage.removeItem('fbd_admin_impersonate_name');
    window.location.href = '/admin/accounts';
  }

  // Phone layout: the sidebar becomes a slide-in drawer + a bottom tab bar.
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  useEffect(() => { setDrawer(false); }, [loc.pathname]);
  useEffect(() => {
    document.body.classList.toggle('no-scroll', drawer);
    if (!drawer) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const nav = isSuperadmin
    ? [{ section: 'Platform', items: [{ to: '/accounts', label: 'Accounts', icon: 'users' }, { to: '/platform-ai', label: 'AI settings', icon: 'sparkles' }] }, ...NAV]
    : NAV;

  return (
    <div className={'shell' + (drawer ? ' drawer-open' : '')}>
      <div className="drawer-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
      <aside className="sidebar" aria-label="Main menu">
        <div className="brand">
          <img className="logo-img" src="/admin/icon-192.png" alt="" />
          <span className="brand-name">Safe<b>Commerce</b></span>
          <button className="drawer-close" onClick={() => setDrawer(false)} aria-label="Close menu"><Icon name="x" size={18} /></button>
        </div>
        <nav>
          {nav.map((group) => {
            const items = group.items.filter((item) => !item.adminOnly || isAdmin);
            if (!items.length) return null;
            return (
              <div key={group.section}>
                <div className="nav-section">{group.section}</div>
                {items.map((item) => (
                  <NavLink key={item.to} to={item.to} className="nav-item" title={item.label}>
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                    {item.badge === 'errors' && badgeCount > 0 && <span className="nav-badge">{badgeCount}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="drawer-user">
            <div className="avatar">{initials(admin?.name)}</div>
            <div><div className="user-name">{admin?.name}</div><div className="user-role">{admin?.role}</div></div>
          </div>
          <button className="btn-ghost sm drawer-logout" onClick={logout}><Icon name="logout" size={16} /> Log out</button>
          <span className="sidebar-foot-text">SafeCommerce</span>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="menu-btn" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icon name="menu" size={20} />
            {badgeCount > 0 && <span className="menu-dot" />}
          </button>
          <div className="topbar-title"><span className="topbar-brand"><img className="logo-img sm" src="/admin/icon-192.png" alt="SafeCommerce" /></span><span className="topbar-text">Admin panel</span></div>
          <FunnelSwitcher />
          <div className="user">
            <div className="avatar">{initials(admin?.name)}</div>
            <div className="user-meta">
              <div className="user-name">{admin?.name}</div>
              <div className="user-role">{admin?.role}</div>
            </div>
            <button className="btn-ghost sm" onClick={logout} title="Log out">
              <Icon name="logout" size={16} /> Log out
            </button>
          </div>
        </header>
        {impersonating && (
          <div className="impersonation-bar">
            <span><Icon name="users" size={14} /> Managing <b>{impName}</b> as super-admin</span>
            <button className="btn-ghost sm" onClick={exitImpersonation}>Exit to Accounts</button>
          </div>
        )}
        <SystemBanner {...sys} />
        <main className="content">
          <Outlet />
        </main>
      </div>

      {/* Phone bottom tab bar — the four places used most, plus the full menu. */}
      <nav className="tabbar" aria-label="Quick menu">
        <NavLink to="/orders" className="tb-item"><Icon name="orders" size={20} /><span>Orders</span></NavLink>
        <NavLink to="/incomplete" className="tb-item"><Icon name="clock" size={20} /><span>Incomplete</span></NavLink>
        <NavLink to="/dashboard" className="tb-item"><Icon name="dashboard" size={20} /><span>Dashboard</span></NavLink>
        <NavLink to="/notifications" className="tb-item"><Icon name="bell" size={20} /><span>Alerts</span></NavLink>
        <button className="tb-item" onClick={() => setDrawer(true)}><Icon name="menu" size={20} /><span>Menu</span>{badgeCount > 0 && <span className="tb-dot" />}</button>
      </nav>
    </div>
  );
}
