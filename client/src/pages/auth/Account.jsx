import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Alert, Badge, Button, Card, Field, Input, PageHeader, useToast } from '../../components/ui';

export default function Account() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ current_password: '', new_password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [twoFactor, setTwoFactor] = useState({ enabled: false, enabled_at: null });
  const [twoFactorSetup, setTwoFactorSetup] = useState(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);

  useEffect(() => {
    api.get('/auth/2fa/status').then(setTwoFactor).catch(() => {});
  }, []);

  const setupTwoFactor = async () => {
    setTwoFactorBusy(true); setError('');
    try { setTwoFactorSetup(await api.post('/auth/2fa/setup')); }
    catch (e) { setError(e.message); }
    finally { setTwoFactorBusy(false); }
  };
  const enableTwoFactor = async () => {
    setTwoFactorBusy(true); setError('');
    try {
      const r = await api.post('/auth/2fa/enable', { code: twoFactorCode });
      setRecoveryCodes(r.recovery_codes || []);
      setTwoFactorSetup(null); setTwoFactorCode('');
      setTwoFactor({ enabled: true, enabled_at: new Date().toISOString() });
      toast('Two-factor authentication enabled.');
    } catch (e) { setError(e.message); }
    finally { setTwoFactorBusy(false); }
  };
  const disableTwoFactor = async () => {
    setTwoFactorBusy(true); setError('');
    try {
      await api.post('/auth/2fa/disable', { code: twoFactorCode });
      setTwoFactor({ enabled: false, enabled_at: null }); setTwoFactorCode('');
      toast('Two-factor authentication disabled.');
    } catch (e) { setError(e.message); }
    finally { setTwoFactorBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setErrors({}); setError('');
    if (f.new_password !== f.confirm) { setErrors({ confirm: 'Passwords do not match' }); return; }
    setBusy(true);
    try {
      await api.post('/auth/change-password', { current_password: f.current_password, new_password: f.new_password });
      setF({ current_password: '', new_password: '', confirm: '' });
      toast('Password changed. Other devices have been signed out.');
    } catch (err) { setErrors(err.fields); setError(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-2xl">
      <PageHeader title="My account" />
      <Card title="Profile" className="mb-5">
        <dl className="grid gap-3 text-[15px] sm:grid-cols-2">
          <div><dt className="text-sm text-slate-500">Name</dt><dd className="font-semibold">{user.full_name}</dd></div>
          <div><dt className="text-sm text-slate-500">Email</dt><dd className="font-semibold">{user.email}</dd></div>
          <div><dt className="text-sm text-slate-500">Role</dt><dd><Badge status={user.role} /></dd></div>
          {user.staff_location && <div><dt className="text-sm text-slate-500">Default location</dt><dd className="font-semibold">{user.staff_location}</dd></div>}
        </dl>
      </Card>
      <Card title="Change password">
        <form onSubmit={submit} noValidate className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <Field label="Current password" error={errors.current_password}><Input type="password" autoComplete="current-password" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} /></Field>
          <Field label="New password" error={errors.new_password} hint="At least 8 characters with letters and a number"><Input type="password" autoComplete="new-password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} /></Field>
          <Field label="Confirm new password" error={errors.confirm}><Input type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
          <Button type="submit" loading={busy}>Change password</Button>
        </form>
      </Card>
      {user.role !== 'STUDENT' && (
        <Card title="Two-factor authentication" className="mt-5">
          {twoFactor.enabled ? (
            <div className="space-y-4">
              <Alert tone="ok">Two-factor authentication is enabled for this account.</Alert>
              <Field label="Authenticator code">
                <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={twoFactorCode}
                  onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Button variant="danger" loading={twoFactorBusy} disabled={twoFactorCode.length !== 6} onClick={disableTwoFactor}>Disable 2FA</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-[15px] text-slate-600">Use an authenticator app for an extra sign-in security step.</p>
              {!twoFactorSetup ? (
                <Button loading={twoFactorBusy} onClick={setupTwoFactor}>Set up 2FA</Button>
              ) : (
                <>
                  <div className="flex flex-col items-center gap-3 rounded-lg bg-slate-50 p-4 sm:flex-row sm:items-start">
                    <img src={twoFactorSetup.qr} alt="Two-factor setup QR code" className="h-48 w-48 rounded-lg bg-white" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-navy-800">Manual setup key</p>
                      <code className="mt-1 block break-all rounded bg-white px-2 py-1 text-sm">{twoFactorSetup.secret}</code>
                    </div>
                  </div>
                  <Field label="Authenticator code">
                    <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={twoFactorCode}
                      onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, ''))} />
                  </Field>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => { setTwoFactorSetup(null); setTwoFactorCode(''); }}>Cancel</Button>
                    <Button loading={twoFactorBusy} disabled={twoFactorCode.length !== 6} onClick={enableTwoFactor}>Enable 2FA</Button>
                  </div>
                </>
              )}
              {recoveryCodes.length > 0 && (
                <Alert tone="warn" title="Save your recovery codes">
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-sm">
                    {recoveryCodes.map((code) => <code key={code}>{code}</code>)}
                  </div>
                </Alert>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
