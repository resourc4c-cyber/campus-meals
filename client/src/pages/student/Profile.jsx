import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { GENDERS, date as fmtDate } from '../../lib/format';
import { resizeImage } from '../../lib/image';
import { Alert, Avatar, Badge, Button, Card, ErrorState, Field, Input, PageHeader, Spinner, useToast } from '../../components/ui';

export default function Profile() {
  const toast = useToast();
  const { data, error, reload } = useApi('/me/student/overview');
  const [f, setF] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setF({ phone: data.student.phone, emergency_name: data.student.emergency_name || '', emergency_phone: data.student.emergency_phone || '', photo_data: data.student.photo_data });
  }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !f) return <Spinner />;
  const s = data.student;

  const save = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try { await api.patch('/me/student/profile', f); toast('Profile saved.'); reload(); }
    catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };
  const photo = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try { setF({ ...f, photo_data: await resizeImage(file) }); } catch (err) { setErrors({ photo_data: err.message }); }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="My profile" />
      <Card title="Registration details" subtitle="Contact the dining office to change these.">
        <dl className="grid gap-3 text-[15px] sm:grid-cols-2">
          {[['Name', s.full_name], ['Student ID', s.student_number], ['Email', s.email], ['Gender', GENDERS[s.gender]], ['Faculty', s.faculty], ['Program', `${s.program}, year ${s.year_of_study}`],
            ['Meal plan', s.meal_plan_name], ['Registered', fmtDate(s.registration_date)]].map(([k, v]) => (
            <div key={k}><dt className="text-sm text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>
          ))}
          <div><dt className="text-sm text-slate-500">Account</dt><dd><Badge status={s.status} /></dd></div>
        </dl>
      </Card>
      <Card title="Contact and photo">
        <div className="space-y-4">
          {msg && <Alert tone="bad">{msg}</Alert>}
          <div className="flex items-center gap-4">
            <Avatar name={s.full_name} photo={f.photo_data} size={64} />
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-50">
              <Camera className="h-4 w-4" />Change photo<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={photo} />
            </label>
          </div>
          {errors.photo_data && <p className="text-sm text-bad-600">{errors.photo_data}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" error={errors.phone}><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <div />
            <Field label="Emergency contact name" error={errors.emergency_name}><Input value={f.emergency_name} onChange={(e) => setF({ ...f, emergency_name: e.target.value })} /></Field>
            <Field label="Emergency contact phone" error={errors.emergency_phone}><Input type="tel" value={f.emergency_phone} onChange={(e) => setF({ ...f, emergency_phone: e.target.value })} /></Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link to="/me/account" className="text-[15px] font-semibold text-brand-600 hover:underline">Change password</Link>
            <Button loading={busy} onClick={save}>Save</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
