import { DESK_FEED_MODULES, hasAny, type Profile, type Role } from '@visitor/shared';
import { useQuery } from '@tanstack/react-query';
import { ReactNode, useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useApi } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { useModules } from '../auth/RequireModule';
import { LiveSiteProvider, useLiveOptional } from '../desk/LiveSiteContext';
import { popupState, useArrivalAlerts } from '../desk/arrivalAlerts';
import { initials, ROLE_LABEL } from './Page';

interface MenuLinkProps {
  to: string;
  label: string;
  count?: number;
  end?: boolean;
  onPick(): void;
}

function MenuLink({ to, label, count, end, onPick }: MenuLinkProps) {
  return (
    <NavLink to={to} end={end} onClick={onPick} className="menu-link">
      <span>{label}</span>{' '}
      {count !== undefined && <span className="menu-count">{count}</span>}
    </NavLink>
  );
}

const BOTTOM_ICONS: Record<string, ReactNode> = {
  home: <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />,
  gate: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2" />,
  people: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1M16 4.5a3.5 3.5 0 0 1 0 6.5M21 20v-1a5 5 0 0 0-3-4.6" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />,
};

function BottomIcon({ name }: { name: keyof typeof BOTTOM_ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {BOTTOM_ICONS[name]}
    </svg>
  );
}

function BottomLink({ to, label, icon, onPick }: { to: string; label: string; icon: keyof typeof BOTTOM_ICONS; onPick(): void }) {
  return (
    <NavLink to={to} aria-label={label} title={label} onClick={onPick} className="bottom-item">
      <BottomIcon name={icon} />
    </NavLink>
  );
}

/** Sound on or off for new visitors, and the browser's permission for pop-ups. */
function AlertControls({ sound, setSound }: { sound: boolean; setSound(on: boolean): void }) {
  const [popup, setPopup] = useState(popupState);
  return (
    <div className="alert-controls">
      <button type="button" className="link" aria-pressed={sound} onClick={() => setSound(!sound)}>
        {sound ? 'Sound for new visitors: on' : 'Sound for new visitors: off'}
      </button>
      {popup === 'default' && (
        <button
          type="button"
          className="link"
          onClick={() => void Notification.requestPermission().then(() => setPopup(popupState()))}
        >
          Allow pop-up alerts
        </button>
      )}
    </div>
  );
}

function MenuGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="menu-group">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** Profile (business, premises, plan modules). One query for the whole app. */
export function useProfile() {
  const api = useApi();
  return useQuery<Profile>({ queryKey: ['me'], queryFn: () => api.me.get() });
}

/** Is the module in the plan? Without a profile we keep the menu; the server still answers 403. */
export function useFeature() {
  const profile = useProfile();
  const features = profile.data?.features;
  return (feature: string) => !Array.isArray(features) || features.includes(feature);
}

/** With several premises, lists say which one a visitor came to. */
export function useSeveralPremises(): boolean {
  const premises = useProfile().data?.premises;
  return Array.isArray(premises) && premises.length > 1;
}

function PremisesSwitcher({ profile }: { profile: Profile }) {
  const { user, premisesId, switchPremises } = useAuth();
  const list = Array.isArray(profile.premises) ? profile.premises : [];
  // A guard always works from every gate they belong to, so a choice made here can never hide a visitor.
  if (list.length < 2 || user?.role === 'guard') {
    return list[0] ? <span className="muted small premises-name">{list.map((p) => p.name).join(', ')}</span> : null;
  }
  return (
    <div className="stack premises-switch">
      <label htmlFor="premises-switch" className="muted small">
        Premises
      </label>
      <select id="premises-switch" value={premisesId ?? ''} onChange={(e) => switchPremises(e.target.value || null)}>
        <option value="">All premises</option>
        {list.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function Shell() {
  const { user, logout } = useAuth();
  const live = useLiveOptional();
  const profile = useProfile();
  const has = useFeature();
  const { modules } = useModules();
  const can = (m: (typeof modules)[number]) => modules.includes(m);
  // The gate screens share one live feed; the plan's dashboard feature switches it on.
  const gateDesk = has('dashboard') && hasAny(modules, DESK_FEED_MODULES);
  const [open, setOpen] = useState(false);
  const role = user?.role as Role;
  const close = () => setOpen(false);

  // Phones: the open menu is a sheet over the page. The page behind stays put, and Escape closes it.
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const data = live?.query.data;
  const navigate = useNavigate();
  // Whoever runs the gate is told when a visitor goes in.
  const alerts = useArrivalAlerts(can('desk') ? data : undefined, () => navigate('/desk/inside'));
  const businessName = profile.data?.business?.name;

  return (
    <div className="shell">
      <div className="mobile-bar">
        <strong className="brand">{businessName ?? 'Visitor BSM'}</strong>
        <button type="button" aria-expanded={open} aria-controls="side-menu" onClick={() => setOpen(!open)}>
          Menu
        </button>
      </div>

      {open && <div className="menu-backdrop" aria-hidden="true" onClick={close} />}
      <aside id="side-menu" className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand-block">
          <span className="brand-mark" aria-hidden="true">
            {initials(businessName ?? 'Visitor BSM')}
          </span>
          <div>
            <strong className="brand">{businessName ?? 'Visitor BSM'}</strong>
            <span className="muted small">Visitor management</span>
          </div>
        </div>
        {profile.data && <PremisesSwitcher profile={profile.data} />}
        <nav aria-label="Main">
          {gateDesk && (
            <MenuGroup title="Gate desk">
              {can('dashboard') && <MenuLink to="/dashboard" label="Dashboard" onPick={close} />}
              {can('desk') && <MenuLink to="/desk/expected" label="Expected" count={data?.expected.length} onPick={close} />}
              {can('desk') && <MenuLink to="/desk/inside" label="Inside" count={data?.inside.length} onPick={close} />}
              {can('desk') && <MenuLink to="/desk/scan" label="Scan pass" onPick={close} />}
              {can('register') && <MenuLink to="/desk/register" label="Gate register" onPick={close} />}
              {can('desk') && <AlertControls sound={alerts.sound} setSound={alerts.setSound} />}
            </MenuGroup>
          )}
          {can('visitors') && (
            <MenuGroup title="My visitors">
              <MenuLink to="/my" end label="Visitor list" onPick={close} />
              {has('invites') && <MenuLink to="/my/invite" label="New invite" onPick={close} />}
            </MenuGroup>
          )}
          {(can('users') || can('premises') || can('departments') || can('parties') || can('devices')) && (
            <MenuGroup title="Admin">
              {can('users') && <MenuLink to="/admin/users" label="Users" onPick={close} />}
              {can('users') && <MenuLink to="/admin/access" label="Access" onPick={close} />}
              {can('parties') && <MenuLink to="/admin/parties" label="Parties" onPick={close} />}
              {can('premises') && <MenuLink to="/admin/premises" label="Premises & gates" onPick={close} />}
              {can('departments') && <MenuLink to="/admin/departments" label="Departments" onPick={close} />}
              {can('departments') && <MenuLink to="/admin/designations" label="Designations" onPick={close} />}
              {can('devices') && <MenuLink to="/admin/devices" label="Devices" onPick={close} />}
            </MenuGroup>
          )}
        </nav>
        <div className="sidebar-user">
          <span className="avatar" aria-hidden="true">
            {initials(user?.name)}
          </span>
          <div className="sidebar-user-name">
            <span>{user?.name}</span>
            <span className="muted small">{ROLE_LABEL[role] ?? role}</span>
          </div>
          <div className="sidebar-user-links">
            <NavLink to="/account/password" onClick={close} className="link">
              Password
            </NavLink>
            <button type="button" className="link" onClick={() => void logout()}>
              Log out
            </button>
          </div>
        </div>
      </aside>

      <main className="content">
        <Outlet />
      </main>

      {/* Phones: the main pages one tap away, in a round bar at the bottom. */}
      <nav aria-label="Quick menu" className="bottom-bar">
        {gateDesk && can('dashboard') && <BottomLink to="/dashboard" label="Home" icon="home" onPick={close} />}
        {gateDesk && hasAny(modules, ['desk', 'register']) && (
          <BottomLink to="/desk" label="Gate desk" icon="gate" onPick={close} />
        )}
        {can('visitors') && <BottomLink to="/my" label="My visitors" icon="people" onPick={close} />}
        <button
          type="button"
          className="bottom-item"
          aria-label="More"
          aria-expanded={open}
          aria-controls="side-menu"
          onClick={() => setOpen(!open)}
        >
          <BottomIcon name="more" />
        </button>
      </nav>
    </div>
  );
}

export function Layout() {
  const { user, premisesId } = useAuth();
  const { modules } = useModules();
  // A premises change also needs a new live connection.
  const has = useFeature();
  return (
    <LiveSiteProvider key={premisesId ?? 'all'} enabled={!!user && has('dashboard') && hasAny(modules, DESK_FEED_MODULES)}>
      <Shell />
    </LiveSiteProvider>
  );
}
