import { useState } from 'react';
import { Copy, UserPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useApi, useDebounced } from '../../lib/hooks';
import { dateTime, num } from '../../lib/format';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, FilterBar, Input, Modal, PageHeader, Select, Table, useToast } from '../../components/ui';

const blank = { full_name: '', email: '', phone: '', role: 'STAFF', position: '', location: '', staff_number: '', password: '', custom_role_id: '' };

export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/users', { q: dq, role, active });
  const locations = useApi('/admin/settings').data?.scanner_locations || [];
  const rolesApi = useApi('/admin/roles');
  const customRoles = rolesApi.data?.rows || [];
  const availablePermissions = rolesApi.data?.permissions || [];
  const [edit, setEdit] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [pwd, setPwd] = useState(null);
  const [roleForm, setRoleForm] = useState({ name: '', permissions: [] });
  const [roleBusy, setRoleBusy] = useState(false);
  const isNew = edit && !edit.id;

  const save = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try {
      if (isNew) {
        const r = await api.post('/admin/users', { ...edit, location: edit.location || undefined, position: edit.position || undefined,
          custom_role_id: edit.custom_role_id ? Number(edit.custom_role_id) : null });
        setEdit(null); reload();
        if (r.temporary_password) setPwd({ name: r.user.full_name, password: r.temporary_password }); else toast('Account created.');
      } else {
        await api.patch(`/admin/users/${edit.id}`, { full_name: edit.full_name, email: edit.email, phone: edit.phone || '', role: edit.role,
          position: edit.position || '', location: edit.location || null, is_active: !!edit.is_active,
          custom_role_id: edit.custom_role_id ? Number(edit.custom_role_id) : null, reason: edit.reason || undefined });
        toast('Account updated.'); setEdit(null); reload();
      }
    } catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };
  const reset = async (u) => {
    if (!window.confirm(`Reset the password for ${u.full_name}? They will be signed out everywhere.`)) return;
    try { const r = await api.post(`/admin/users/${u.id}/reset-password`); setPwd({ name: u.full_name, password: r.temporary_password }); } catch (e) { toast(e.message, 'bad'); }
  };
  const saveRole = async () => {
    if (!roleForm.name.trim() || !roleForm.permissions.length) return;
    setRoleBusy(true);
    try {
      await api.post('/admin/roles', roleForm);
      setRoleForm({ name: '', permissions: [] });
      rolesApi.reload();
      toast('Custom role created.');
    } catch (e) { toast(e.message, 'bad'); } finally { setRoleBusy(false); }
  };

  return (
    <div>
      <PageHeader title="Users & staff" description="Administrator and cafeteria staff accounts. Student accounts are managed under Students."
        actions={<Button icon={UserPlus} onClick={() => { setErrors({}); setMsg(''); setEdit({ ...blank, location: locations[0] || '' }); }}>Add user</Button>} />
      {pwd && (
        <Alert tone="ok" className="mb-5" title={`Temporary password for ${pwd.name}`}>
          <span className="flex flex-wrap items-center gap-2"><code className="rounded bg-white px-2 py-0.5 font-mono">{pwd.password}</code>
            <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold underline" onClick={() => { navigator.clipboard?.writeText(pwd.password); toast('Copied.'); }}><Copy className="h-3.5 w-3.5" />Copy</button>
            <span className="text-sm">Shown once. Ask them to change it after signing in.</span></span>
        </Alert>
      )}
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
            <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All</option><option value="ADMIN">Admin</option><option value="STAFF">Staff</option></Select></Field>
            <Field label="Status"><Select value={active} onChange={(e) => setActive(e.target.value)}><option value="">All</option><option value="true">Active</option><option value="false">Deactivated</option></Select></Field>
          </FilterBar>
          <Table loading={loading} rows={data?.rows} columns={[
            { key: 'full_name', label: 'Name', render: (u) => <span className="leading-tight"><span className="block font-semibold">{u.full_name}{u.id === me.id && <span className="ml-1 text-sm font-normal text-slate-500">(you)</span>}</span><span className="text-sm text-slate-500">{u.email}</span></span> },
            { key: 'role', label: 'Role', render: (u) => <Badge status={u.role} /> },
            { key: 'staff_number', label: 'Staff no.' },
            { key: 'position', label: 'Position' },
            { key: 'location', label: 'Location' },
            { key: 'meals_served', label: 'Meals served', right: true, render: (u) => num(u.meals_served) },
            { key: 'last_login_at', label: 'Last sign-in', render: (u) => dateTime(u.last_login_at) },
            { key: 'is_active', label: 'Status', render: (u) => <Badge tone={u.is_active ? 'ok' : 'muted'}>{u.is_active ? 'Active' : 'Deactivated'}</Badge> },
            { key: 'a', label: '', render: (u) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => { setErrors({}); setMsg(''); setEdit({ ...u, phone: u.phone || '', position: u.position || '', location: u.location || '' }); }}>Edit</Button><Button size="sm" variant="ghost" onClick={() => reset(u)}>Reset password</Button></div> },
          ]} />
        </Card>
      )}
      <Card title="Custom roles" subtitle="Named permissions for staff and organization users." className="mt-5">
        <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
          <Field label="Role name"><Input value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} placeholder="e.g. Scanner supervisor" /></Field>
          <div>
            <p className="mb-2 text-sm font-semibold text-navy-800">Permissions</p>
            <div className="flex flex-wrap gap-3">
              {availablePermissions.map((permission) => (
                <Checkbox key={permission} label={permission.toLowerCase().replaceAll('_', ' ')}
                  checked={roleForm.permissions.includes(permission)}
                  onChange={(checked) => setRoleForm({
                    ...roleForm,
                    permissions: checked ? [...roleForm.permissions, permission] : roleForm.permissions.filter((item) => item !== permission),
                  })} />
              ))}
            </div>
            <Button className="mt-4" size="sm" loading={roleBusy} disabled={!roleForm.name.trim() || !roleForm.permissions.length} onClick={saveRole}>Create role</Button>
          </div>
        </div>
        {customRoles.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {customRoles.map((customRole) => (
              <span key={customRole.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="font-semibold">{customRole.name}</span>
                <span className="ml-2 text-slate-500">{customRole.permissions.length} permissions</span>
              </span>
            ))}
          </div>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={isNew ? 'Add user' : `Edit ${edit?.full_name}`}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>{isNew ? 'Create account' : 'Save'}</Button></>}>
        {edit && (
          <div className="space-y-4">
            {msg && <Alert tone="bad">{msg}</Alert>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" required error={errors.full_name}><Input value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></Field>
              <Field label="Email" required error={errors.email}><Input type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
              <Field label="Phone" error={errors.phone}><Input type="tel" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
              <Field label="Role" required error={errors.role}><Select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })} disabled={edit.id === me.id}><option value="STAFF">Cafeteria staff</option><option value="ADMIN">Administrator</option></Select></Field>
              <Field label="Custom role" error={errors.custom_role_id}>
                <Select value={edit.custom_role_id || ''} onChange={(e) => setEdit({ ...edit, custom_role_id: e.target.value })}>
                  <option value="">Default role permissions</option>
                  {customRoles.map((customRole) => <option key={customRole.id} value={customRole.id}>{customRole.name}</option>)}
                </Select>
              </Field>
              <Field label="Position" error={errors.position}><Input value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value })} placeholder="e.g. Scanner" /></Field>
              <Field label="Default location" error={errors.location}><Select value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })}><option value="">—</option>{locations.map((l) => <option key={l}>{l}</option>)}</Select></Field>
              {isNew && <Field label="Staff number" error={errors.staff_number} hint="Leave empty to generate"><Input value={edit.staff_number} onChange={(e) => setEdit({ ...edit, staff_number: e.target.value })} /></Field>}
              {isNew && <Field label="Password" error={errors.password} hint="Leave empty to generate a temporary one"><Input type="password" autoComplete="new-password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>}
            </div>
            {!isNew && edit.id !== me.id && <Checkbox label="Account is active (unticking signs them out immediately)" checked={!!edit.is_active} onChange={(v) => setEdit({ ...edit, is_active: v })} />}
            {!isNew && <Field label="Reason for change (optional)"><Input value={edit.reason || ''} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field>}
          </div>
        )}
      </Modal>
    </div>
  );
}
