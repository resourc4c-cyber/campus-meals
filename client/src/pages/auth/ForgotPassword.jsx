import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { Alert, Button, Field, Input, Select } from '../../components/ui';
import { LanguageSwitcher } from '../../lib/i18n';

export default function ForgotPassword() {
  const [organizations, setOrganizations] = useState([]);
  const [organizationSlug, setOrganizationSlug] = useState(() => localStorage.getItem('campus-meals-organization') || 'default');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/auth/organizations').then(({ rows }) => {
      setOrganizations(rows);
      if (organizationSlug !== 'platform' && !rows.some((row) => row.slug === organizationSlug)) {
        setOrganizationSlug(rows[0]?.slug || '');
      }
    }).catch((e) => setError(e.message));
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setError(''); setBusy(true);
    try {
      const result = await api.post('/auth/forgot-password', { email, organization_slug: organizationSlug });
      setResetToken(result.reset_token || '');
      setDone(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex justify-end"><LanguageSwitcher /></div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-card">
          <h1 className="text-2xl font-bold text-navy-900">Forgot password?</h1>
          {done ? (
            <div className="mt-4 space-y-4">
              <Alert tone="ok">If that account exists, password reset instructions have been sent.</Alert>
              {resetToken && (
                <Link className="block rounded-lg bg-brand-50 px-3 py-2 text-center font-semibold text-brand-700"
                  to={`/reset-password?token=${encodeURIComponent(resetToken)}&organization_slug=${encodeURIComponent(organizationSlug)}`}>
                  Open password reset page
                </Link>
              )}
              <Link to="/login" className="block text-center font-semibold text-slate-600 hover:underline">Back to sign in</Link>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
              {error && <Alert tone="bad">{error}</Alert>}
              <Field label="Organization">
                <Select value={organizationSlug} onChange={(e) => setOrganizationSlug(e.target.value)}>
                  {organizations.map((organization) => <option key={organization.slug} value={organization.slug}>{organization.name}</option>)}
                  <option value="platform">Platform administration</option>
                </Select>
              </Field>
              <Field label="Email"><Input type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
              <Button type="submit" className="w-full" loading={busy}>Request password reset</Button>
              <Link to="/login" className="block text-center text-[15px] font-semibold text-slate-600 hover:underline">Back to sign in</Link>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
