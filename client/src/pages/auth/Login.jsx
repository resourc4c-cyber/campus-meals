import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ScanLine, ShieldCheck, UtensilsCrossed } from 'lucide-react';
import { homeFor, useAuth } from '../../lib/auth';
import { api } from '../../lib/api';
import { Alert, Button, Field, Input, Select } from '../../components/ui';
import { LanguageSwitcher, useLanguage } from '../../lib/i18n';

export default function Login() {
  useLanguage();
  const { user, login, verifyTwoFactor } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [organizations, setOrganizations] = useState([]);
  const [loadingOrganizations, setLoadingOrganizations] = useState(true);
  const [organizationError, setOrganizationError] = useState('');
  const [organizationSlug, setOrganizationSlug] = useState(() => localStorage.getItem('campus-meals-organization') || 'default');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');

  useEffect(() => {
    api.get('/auth/organizations').then(({ rows }) => {
      setOrganizations(rows);
      if (organizationSlug !== 'platform' && !rows.some((row) => row.slug === organizationSlug)) {
        setOrganizationSlug(rows[0]?.slug || '');
      }
    }).catch((e) => setOrganizationError(e.message)).finally(() => setLoadingOrganizations(false));
  }, []);

  if (user) return <Navigate to={homeFor(user)} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      const result = await login(email, password, organizationSlug);
      if (result?.twoFactorRequired) {
        setChallenge(result.challenge);
        setBusy(false);
        return;
      }
      const u = result;
      localStorage.setItem('campus-meals-organization', organizationSlug);
      localStorage.setItem('campus-meals-organization-name',
        organizationSlug === 'platform' ? 'Platform administration' : organizations.find((o) => o.slug === organizationSlug)?.name || '');
      const from = loc.state?.from;
      nav(from && from !== '/login' ? from : homeFor(u), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  };

  const verify = async (e) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      const u = await verifyTwoFactor(challenge, twoFactorCode);
      localStorage.setItem('campus-meals-organization', organizationSlug);
      nav(homeFor(u), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(440px,560px)]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-navy-800 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600"><UtensilsCrossed className="h-6 w-6" /></span>
          <span className="text-xl font-bold">Campus Meals</span>
        </div>
        <div className="max-w-lg">
          <h1 className="text-[40px] font-bold leading-tight">Payments, meal passes and attendance for the university dining hall.</h1>
          <p className="mt-4 text-lg text-slate-300">Students pay monthly, carry one QR pass on their phone, and staff verify each lunch and dinner in about a second.</p>
          <dl className="mt-10 grid grid-cols-2 gap-6 text-[15px]">
            <div className="flex gap-3"><ScanLine className="h-5 w-5 shrink-0 text-brand-200" /><div><dt className="font-semibold">One scan, one meal</dt><dd className="text-slate-400">Duplicate lunches and dinners are refused.</dd></div></div>
            <div className="flex gap-3"><ShieldCheck className="h-5 w-5 shrink-0 text-brand-200" /><div><dt className="font-semibold">Checked on the server</dt><dd className="text-slate-400">Payment, status and meal time are verified on every scan.</dd></div></div>
          </dl>
        </div>
        <p className="text-sm text-slate-400">University Dining Services · Academic year 2026/2027</p>
      </div>

      <div className="flex items-center justify-center bg-white px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-4 flex justify-end"><LanguageSwitcher /></div>
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white"><UtensilsCrossed className="h-5 w-5" /></span>
            <span className="text-lg font-bold text-navy-800">Campus Meals</span>
          </div>
          <h2 className="text-2xl font-bold text-navy-900">{challenge ? 'Two-factor verification' : 'Sign in'}</h2>
          <p className="mt-1 text-slate-600">{challenge ? 'Enter the 6-digit code from your authenticator app or a recovery code.' : 'Use the email address registered with the dining office.'}</p>
          {challenge ? (
            <form onSubmit={verify} className="mt-6 space-y-4" noValidate>
              {(error || organizationError) && <Alert tone="bad">{error || organizationError}</Alert>}
              <Field label="Authentication code">
                <Input name="two_factor_code" inputMode="text" autoComplete="one-time-code" value={twoFactorCode}
                  onChange={(e) => setTwoFactorCode(e.target.value.toUpperCase())} maxLength={8} required />
              </Field>
              <Button type="submit" className="w-full" size="lg" loading={busy} disabled={twoFactorCode.length < 6}>Verify</Button>
              <button type="button" className="w-full text-[15px] font-semibold text-slate-600 hover:underline"
                onClick={() => { setChallenge(''); setTwoFactorCode(''); setError(''); }}>Back to sign in</button>
            </form>
          ) : (
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {(error || organizationError) && <Alert tone="bad">{error || organizationError}</Alert>}
            <Field label="Organization">
              <Select value={organizationSlug} onChange={(e) => setOrganizationSlug(e.target.value)} disabled={loadingOrganizations}>
                {organizations.map((organization) => <option key={organization.slug} value={organization.slug}>{organization.name}</option>)}
                <option value="platform">Platform administration</option>
              </Select>
            </Field>
            <Field label="Email"><Input type="email" name="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Password"><Input type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            <Button type="submit" className="w-full" size="lg" loading={busy} disabled={loadingOrganizations || !organizationSlug}>Sign in</Button>
            <Link to="/forgot-password" className="block text-center text-[15px] font-semibold text-brand-600 hover:underline">Forgot password?</Link>
          </form>
          )}
          {organizationSlug !== 'platform' && <p className="mt-5 text-[15px] text-slate-600">New student? <Link to="/register" className="font-semibold text-brand-600 hover:underline">Register for a meal plan</Link></p>}

        </div>
      </div>
    </div>
  );
}
