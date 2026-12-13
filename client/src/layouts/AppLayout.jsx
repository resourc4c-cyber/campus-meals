import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, BarChart3, Building2, CalendarCheck, ClipboardList, CreditCard, KeyRound, LayoutDashboard, LogOut, Menu,
  ScanLine, Settings, ShieldCheck, UserCog, Users, UtensilsCrossed, X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { Avatar, cx } from '../components/ui';
import { LanguageSwitcher, useLanguage } from '../lib/i18n';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/students', label: 'Students', icon: Users },
  { to: '/admin/payments', label: 'Payments', icon: CreditCard },
  { to: '/scanner', label: 'Meal scanner', icon: ScanLine },
  { to: '/admin/meals', label: 'Meals', icon: UtensilsCrossed },
  { to: '/admin/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/admin/reports', label: 'Reports', icon: BarChart3 },
  { to: '/admin/notifications', label: 'Notifications', icon: Bell },
  { to: '/admin/users', label: 'Users & staff', icon: UserCog },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
  { to: '/admin/audit', label: 'Audit log', icon: ShieldCheck },
];
const STAFF_NAV = [
  { to: '/scanner', label: 'Meal scanner', icon: ScanLine },
  { to: '/meals-today', label: "Today's meals", icon: ClipboardList },
  { to: '/inbox', label: 'Notifications', icon: Bell },
  { to: '/account', label: 'My account', icon: KeyRound },
];
const PLATFORM_NAV = [
  { to: '/platform', label: 'Organizations', icon: Building2, end: true },
  { to: '/platform/audit', label: 'Platform audit', icon: ShieldCheck },
  { to: '/account', label: 'My account', icon: KeyRound },
];

function useUnread() {
  const [unread, setUnread] = useState(0);
  const loc = useLocation();
  useEffect(() => {
    let alive = true;
    api.get('/me/notifications', { unread: 'true' }).then((d) => alive && setUnread(d.unread)).catch(() => {});
    return () => { alive = false; };
  }, [loc.pathname]);
  return unread;
}

export default function AppLayout() {
  useLanguage();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const unread = useUnread();
  const selectedOrganization = localStorage.getItem('campus-meals-organization');
  const organizationName = localStorage.getItem('campus-meals-organization-name');
  const items = user.role === 'SUPER_ADMIN'
    ? (selectedOrganization && selectedOrganization !== 'platform'
      ? [...PLATFORM_NAV, ...ADMIN_NAV] : PLATFORM_NAV)
    : user.role === 'ADMIN' ? ADMIN_NAV : STAFF_NAV;
  useEffect(() => setOpen(false), [loc.pathname]);

  const doLogout = async () => { await logout(); nav('/login', { replace: true }); };

  const sidebar = (
    <nav className="flex h-full flex-col bg-navy-800 text-slate-200" aria-label="Main">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white"><UtensilsCrossed className="h-5 w-5" /></span>
        <div className="leading-tight">
          <p className="font-bold text-white">Campus Meals</p>
          <p className="text-[13px] text-slate-400">{user.role === 'SUPER_ADMIN'
            ? selectedOrganization && selectedOrganization !== 'platform' ? `Managing ${organizationName || selectedOrganization}` : 'Platform administration'
            : user.role === 'ADMIN' ? `Administration${organizationName ? ` · ${organizationName}` : ''}` : 'Cafeteria staff'}</p>
        </div>
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
        {items.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink to={to} end={end} className={({ isActive }) => cx('flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium transition-colors',
              isActive ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-navy-700 hover:text-white')}>
              <Icon className="h-[18px] w-[18px]" />{label}
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="border-t border-navy-700 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <Avatar name={user.full_name} size={34} />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold text-white">{user.full_name}</p>
            <p className="truncate text-[13px] text-slate-400">{user.email}</p>
          </div>
        </div>
        <button type="button" onClick={doLogout} className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[15px] text-slate-300 hover:bg-navy-700 hover:text-white">
          <LogOut className="h-[18px] w-[18px]" />Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-surface">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-navy-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-xl">{sidebar}
            <button type="button" className="absolute right-3 top-5 rounded-md p-1 text-slate-300" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
          </aside>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
          <button type="button" className="rounded-md p-1.5 text-navy-800 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <p className="font-semibold text-navy-800 lg:hidden">Campus Meals</p>
          <div className="ml-auto flex items-center gap-1">
            <LanguageSwitcher />
            {user.role !== 'SUPER_ADMIN' && <NavLink to="/inbox" className="relative rounded-lg p-2 text-navy-700 hover:bg-slate-100" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-bad-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span>}
            </NavLink>}
            <NavLink to="/account" className="rounded-lg p-2 text-navy-700 hover:bg-slate-100" aria-label="My account"><KeyRound className="h-5 w-5" /></NavLink>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8"><Outlet /></main>
      </div>
    </div>
  );
}

