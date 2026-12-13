import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, UtensilsCrossed } from 'lucide-react';
import { api } from '../../lib/api';
import { Alert, Button, Field, Input, Select, Spinner } from '../../components/ui';
import StudentForm, { emptyStudent, studentPayload } from '../../components/StudentForm';
import { LanguageSwitcher, useLanguage } from '../../lib/i18n';

export default function Register() {
  useLanguage();
  const [meta, setMeta] = useState(null);
  const [organizations, setOrganizations] = useState([]);
  const [organizationSlug, setOrganizationSlug] = useState(() => localStorage.getItem('campus-meals-organization') || 'default');
  const [form, setForm] = useState(emptyStudent);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => {
    api.get('/auth/organizations').then(({ rows }) => {
      setOrganizations(rows);
      if (!rows.some((row) => row.slug === organizationSlug)) setOrganizationSlug(rows[0]?.slug || '');
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!organizationSlug) return;
    setMeta(null);
    api.get('/auth/meta', { organization_slug: organizationSlug }).then(setMeta).catch((e) => setError(e.message));
  }, [organizationSlug]);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setErrors({});
    if (password !== confirm) { setErrors({ confirm: 'Passwords do not match' }); return; }
    setBusy(true);
    try {
      const r = await api.post('/auth/register', { ...studentPayload(form, { includeDate: false }), password, organization_slug: organizationSlug });
      localStorage.setItem('campus-meals-organization', organizationSlug);
      localStorage.setItem('campus-meals-organization-name', organizations.find((o) => o.slug === organizationSlug)?.name || '');
      setDone(r.student || r);
      window.scrollTo(0, 0);
    } catch (err) {
      setErrors(err.fields); setError(err.message);
      window.scrollTo(0, 0);
    } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen bg-surface">
      <header className="bg-navy-800 text-white">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2.5 px-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600"><UtensilsCrossed className="h-4 w-4" /></span>
          <span className="font-bold">Campus Meals</span>
          <LanguageSwitcher />
          <Link to="/login" className="ml-auto text-[15px] font-semibold text-slate-200 hover:text-white">Sign in</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        {done ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-card">
            <CheckCircle2 className="mx-auto h-12 w-12 text-ok-600" />
            <h1 className="mt-3 text-2xl font-bold text-navy-900">Registration received</h1>
            <p className="mx-auto mt-2 max-w-md text-slate-600">
              Thanks, {done.full_name?.split(' ')[0] || 'there'}. The dining office will review your details. Once you are approved and your first monthly
              payment is recorded, your meal QR code appears in your student portal.
            </p>
            <Link to="/login" className="mt-6 inline-flex h-10 items-center rounded-lg bg-brand-600 px-5 font-semibold text-white hover:bg-brand-700">Go to sign in</Link>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold text-navy-900 sm:text-[28px]">Register for a meal plan</h1>
            <p className="mt-1 text-slate-600">Fill in your details as they appear on your student card. The dining office approves new registrations.</p>
            {!meta && !error ? <Spinner /> : (
              <form onSubmit={submit} noValidate className="mt-6 space-y-6 rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-7">
                {error && <Alert tone="bad">{error}</Alert>}
                <Field label="Organization" required>
                  <Select value={organizationSlug} onChange={(e) => {
                    setOrganizationSlug(e.target.value);
                    setForm(emptyStudent);
                    setPassword('');
                    setConfirm('');
                  }}>
                    {organizations.map((organization) => <option key={organization.slug} value={organization.slug}>{organization.name}</option>)}
                  </Select>
                </Field>
                <StudentForm mode="register" value={form} onChange={setForm} errors={errors} mealPlans={meta?.meal_plans || []} faculties={meta?.faculties || []} />
                <fieldset className="grid gap-4 sm:grid-cols-2">
                  <legend className="mb-3 text-[15px] font-semibold text-navy-900">Choose a password</legend>
                  <Field label="Password" required error={errors.password} hint="At least 8 characters with letters and a number">
                    <Input name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </Field>
                  <Field label="Confirm password" required error={errors.confirm}>
                    <Input name="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                  </Field>
                </fieldset>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                  <Link to="/login" className="text-[15px] font-semibold text-slate-600 hover:underline">Already registered? Sign in</Link>
                  <Button type="submit" size="lg" loading={busy}>Submit registration</Button>
                </div>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
