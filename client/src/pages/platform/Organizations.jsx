import { useState } from 'react';
import { Copy, Plus, Download, DatabaseBackup } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { date, num } from '../../lib/format';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Modal, PageHeader, Table, useToast } from '../../components/ui';

const blank = { name: '', slug: '', admin_full_name: '', admin_email: '', admin_phone: '', admin_password: '' };

export default function Organizations() {
  const toast = useToast();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useApi('/platform/organizations');
  const backupsApi = useApi('/platform/backups');
  const [form, setForm] = useState(null);
  const [resetOrg, setResetOrg] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [credentials, setCredentials] = useState(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true); setErrors({}); setMessage('');
    try {
      const result = await api.post('/platform/organizations', form);
      setCredentials({ name: result.admin.full_name, email: result.admin.email, password: result.admin.temporary_password });
      setForm(null);
      reload();
    } catch (e) { setErrors(e.fields); setMessage(e.message); } finally { setBusy(false); }
  };

  const setFormField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const toggle = async (organization) => {
    const active = !organization.is_active;
    if (!window.confirm(`${active ? 'Activate' : 'Deactivate'} ${organization.name}?`)) return;
    try {
      await api.patch(`/platform/organizations/${organization.id}`, { is_active: active });
      toast(`Organization ${active ? 'activated' : 'deactivated'}.`);
      reload();
    } catch (e) { toast(e.message, 'bad'); }
  };

  const reset = async () => {
    setBusy(true); setErrors({}); setMessage('');
    try {
      await api.post(`/platform/organizations/${resetOrg.id}/reset`, { confirmation, reason });
      setResetOrg(null); setConfirmation(''); setReason('');
      toast('Organization data reset. The action is recorded in the platform audit log.');
      reload();
    } catch (e) { setErrors(e.fields); setMessage(e.message); } finally { setBusy(false); }
  };

  const openConsole = (organization) => {
    localStorage.setItem('campus-meals-organization', organization.slug);
    localStorage.setItem('campus-meals-organization-name', organization.name);
    navigate('/admin');
  };
  const backup = async (organization) => {
    setBusy(true);
    try {
      const result = await api.post(`/platform/organizations/${organization.id}/backup`);
      backupsApi.reload();
      toast(`Backup created: ${result.filename}`);
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="Organizations" description="Create organizations, manage their availability, and securely administer each tenant."
        actions={<Button icon={Plus} onClick={() => { setErrors({}); setMessage(''); setForm({ ...blank }); }}>Add organization</Button>} />
      {credentials && (
        <Alert tone="ok" className="mb-5" title={`Initial administrator for ${credentials.name}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span>{credentials.email}</span>
            {credentials.password && <code className="rounded bg-white px-2 py-0.5 font-mono">{credentials.password}</code>}
            {credentials.password && <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold underline" onClick={() => { navigator.clipboard?.writeText(credentials.password); toast('Copied.'); }}><Copy className="h-3.5 w-3.5" />Copy</button>}
            <span className="text-sm">Share these credentials securely. The password is shown only once.</span>
            <Button size="sm" variant="ghost" onClick={() => setCredentials(null)}>Dismiss</Button>
          </div>
        </Alert>
      )}
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <Table loading={loading} rows={data?.rows} empty="No organizations have been created." columns={[
            { key: 'name', label: 'Organization', render: (o) => <span><span className="block font-semibold">{o.name}</span><span className="text-sm text-slate-500">{o.slug}</span></span> },
            { key: 'is_active', label: 'Status', render: (o) => <Badge tone={o.is_active ? 'ok' : 'muted'}>{o.is_active ? 'Active' : 'Inactive'}</Badge> },
            { key: 'students', label: 'Students', right: true, render: (o) => num(o.students) },
            { key: 'admins', label: 'Admins', right: true, render: (o) => num(o.admins) },
            { key: 'staff', label: 'Staff', right: true, render: (o) => num(o.staff) },
            { key: 'created_at', label: 'Created', render: (o) => date(o.created_at) },
            { key: 'actions', label: '', render: (o) => <div className="flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="secondary" onClick={() => openConsole(o)} disabled={!o.is_active}>Manage</Button>
              <Button size="sm" variant="ghost" icon={DatabaseBackup} loading={busy} onClick={() => backup(o)}>Backup</Button>
              <Button size="sm" variant="ghost" onClick={() => toggle(o)} disabled={o.id === 'default'}>{o.is_active ? 'Deactivate' : 'Activate'}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setErrors({}); setMessage(''); setResetOrg(o); }}>Reset data</Button>
            </div> },
          ]} />
        </Card>
      )}
      <Card title="Database backups" className="mt-5">
        {backupsApi.data?.rows?.length ? (
          <div className="divide-y divide-slate-100">
            {backupsApi.data.rows.map((backupFile) => (
              <div key={backupFile.filename} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="break-all font-semibold">{backupFile.filename}</p>
                  <p className="text-sm text-slate-500">{num(Math.ceil(backupFile.bytes / 1024))} KB · {date(backupFile.created_at)}</p>
                </div>
                <a href={`/api/platform/backups/${encodeURIComponent(backupFile.filename)}`} download>
                  <Button size="sm" variant="secondary" icon={Download}>Download</Button>
                </a>
              </div>
            ))}
          </div>
        ) : <p className="text-slate-500">No backups have been created.</p>}
      </Card>

      <Modal open={!!form} onClose={() => setForm(null)} title="Create organization"
        footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button loading={busy} onClick={create}>Create organization</Button></>}>
        {form && <div className="space-y-4">
          {message && <Alert tone="bad">{message}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Organization name" required error={errors.name}>
              <Input name="organization_name" autoComplete="organization" value={form.name} onChange={(e) => setFormField('name', e.target.value)} />
            </Field>
            <Field label="Organization slug" required error={errors.slug} hint="Used to identify the organization at sign-in">
              <Input name="organization_slug" autoComplete="off" placeholder="e.g. north-campus" value={form.slug}
                onChange={(e) => setFormField('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            </Field>
            <Field label="First administrator name" required error={errors.admin_full_name}>
              <Input name="admin_full_name" autoComplete="name" value={form.admin_full_name} onChange={(e) => setFormField('admin_full_name', e.target.value)} />
            </Field>
            <Field label="First administrator email" required error={errors.admin_email}>
              <Input name="admin_email" type="email" autoComplete="email" value={form.admin_email} onChange={(e) => setFormField('admin_email', e.target.value)} />
            </Field>
            <Field label="Administrator phone" error={errors.admin_phone}>
              <Input name="admin_phone" type="tel" autoComplete="tel" value={form.admin_phone} onChange={(e) => setFormField('admin_phone', e.target.value)} />
            </Field>
            <Field label="Initial password" error={errors.admin_password} hint="Leave empty to generate a temporary password">
              <Input name="admin_password" type="password" autoComplete="new-password" value={form.admin_password} onChange={(e) => setFormField('admin_password', e.target.value)} />
            </Field>
          </div>
        </div>}
      </Modal>

      <Modal open={!!resetOrg} onClose={() => { setResetOrg(null); setConfirmation(''); setReason(''); }} title={`Reset ${resetOrg?.name}`}
        footer={<><Button variant="secondary" onClick={() => setResetOrg(null)}>Cancel</Button><Button variant="danger" loading={busy} disabled={confirmation !== resetOrg?.slug || !reason.trim()} onClick={reset}>Permanently clear tenant data</Button></>}>
        {resetOrg && <div className="space-y-4">
          {message && <Alert tone="bad">{message}</Alert>}
          <Alert tone="warn" title="This cannot be undone">
            Students, payments, meals, attendance, QR tokens, notifications and this organization’s audit history will be deleted. Organization administrators, staff, plans and settings will remain. A platform audit record will be retained.
          </Alert>
          <Field label={`Type "${resetOrg.slug}" to confirm`} required error={errors.confirmation}><Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></Field>
          <Field label="Reason (saved in the platform audit log)" required error={errors.reason}><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
