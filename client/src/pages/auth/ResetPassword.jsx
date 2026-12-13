import { useState } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { Alert, Button, Field, Input } from '../../components/ui';
import { LanguageSwitcher } from '../../lib/i18n';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = params.get('token') || '';
  const organizationSlug = params.get('organization_slug') || '';

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (password !== confirm) { setError('Passwords do not match'); return; }
    setBusy(true);
    try {
      await api.post('/auth/reset-password', { token, new_password: password, organization_slug: organizationSlug });
      setDone(true);
      window.setTimeout(() => nav('/login', { replace: true }), 1200);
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
          <h1 className="text-2xl font-bold text-navy-900">Reset password</h1>
          {done ? <Alert tone="ok" className="mt-4">Password reset successfully. Redirecting to sign in…</Alert> : (
            <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
              {error && <Alert tone="bad">{error}</Alert>}
              {!token && <Alert tone="bad">The password reset link is missing or invalid.</Alert>}
              <Field label="New password" hint="At least 8 characters with letters and a number">
                <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!token} />
              </Field>
              <Field label="Confirm new password">
                <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={!token} />
              </Field>
              <Button type="submit" className="w-full" loading={busy} disabled={!token}>Reset password</Button>
              <Link to="/login" className="block text-center text-[15px] font-semibold text-slate-600 hover:underline">Back to sign in</Link>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
