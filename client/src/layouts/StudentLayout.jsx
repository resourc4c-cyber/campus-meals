import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Bell, CreditCard, Home, LogOut, QrCode, User, UtensilsCrossed } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { cx } from '../components/ui';
import { LanguageSwitcher, useLanguage } from '../lib/i18n';

const NAV = [
  { to: '/me', label: 'Home', icon: Home, end: true },
  { to: '/me/qr', label: 'My QR', icon: QrCode },
  { to: '/me/payments', label: 'Payments', icon: CreditCard },
  { to: '/me/meals', label: 'Meals', icon: UtensilsCrossed },
  { to: '/me/profile', label: 'Profile', icon: User },
];

export default function StudentLayout() {
  useLanguage();
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [unread, setUnread] = useState(0);
  const loc = useLocation();
  useEffect(() => { api.get('/me/notifications', { unread: 'true' }).then((d) => setUnread(d.unread)).catch(() => {}); }, [loc.pathname]);

  return (
    <div className="min-h-screen bg-surface pb-20 md:pb-0">
      <header className="sticky top-0 z-20 bg-navy-800 text-white">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600"><UtensilsCrossed className="h-4 w-4" /></span>
          <p className="font-bold">Campus Meals</p>
          <nav className="ml-6 hidden gap-1 md:flex" aria-label="Student">
            {NAV.map(({ to, label, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => cx('rounded-md px-3 py-1.5 text-[15px] font-medium', isActive ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-navy-700')}>{label}</NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <LanguageSwitcher />
            <NavLink to="/me/notifications" className="relative rounded-lg p-2 hover:bg-navy-700" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute right-0.5 top-0.5 min-w-[18px] rounded-full bg-bad-600 px-1 text-center text-[11px] font-bold leading-[18px]">{unread}</span>}
            </NavLink>
            <button type="button" onClick={async () => { await logout(); nav('/login', { replace: true }); }} className="rounded-lg p-2 hover:bg-navy-700" aria-label="Sign out" title={`Sign out ${user.full_name}`}>
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-5"><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white md:hidden" aria-label="Student">
        <ul className="grid grid-cols-5">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink to={to} end={end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[12px] font-semibold', isActive ? 'text-brand-600' : 'text-slate-500')}>
                <Icon className="h-5 w-5" />{label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
