import { useEffect, useState } from 'react';
import { Plus, Trash2, DatabaseBackup, Download } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { Alert, Button, Card, Checkbox, ErrorState, Field, Input, PageHeader, Spinner, useToast } from '../../components/ui';

export default function SettingsPage() {
  const toast = useToast();
  const { data, error, reload } = useApi('/admin/settings');
  const backupsApi = useApi('/admin/backups');
  const [s, setS] = useState(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  useEffect(() => { if (data) setS(structuredClone(data)); }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!s) return <Spinner />;

  const set = (k, v) => setS({ ...s, [k]: v });
  const setWin = (meal, k, v) => setS({ ...s, meal_windows: { ...s.meal_windows, [meal]: { ...s.meal_windows[meal], [k]: v } } });
  const err = (k) => errors[k] || Object.entries(errors).find(([key]) => key.startsWith(`${k}.`))?.[1];

  const save = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try {
      const body = { ...s, default_due_day: Number(s.default_due_day), default_grace_days: Number(s.default_grace_days), overdue_reminder_interval_days: Number(s.overdue_reminder_interval_days),
        qr_token_valid_days: Number(s.qr_token_valid_days), reminder_days_before_due: String(s.reminder_days_before_due).split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x) && String(x) !== ''),
        scanner_locations: s.scanner_locations.map((x) => x.trim()).filter(Boolean), reason: reason || undefined };
      const r = await api.patch('/admin/settings', body);
      setS(structuredClone(r)); setReason(''); toast('Settings saved.');
    } catch (e) { setErrors(e.fields); setMsg(e.message); window.scrollTo(0, 0); } finally { setBusy(false); }
  };
  const createBackup = async () => {
    setBackupBusy(true);
    try {
      await api.post('/admin/backups');
      backupsApi.reload();
      toast('Database backup created.');
    } catch (e) { toast(e.message, 'bad'); } finally { setBackupBusy(false); }
  };

  return (
    <div className="max-w-3xl">
      <PageHeader title="Settings" description="Changes take effect immediately and are recorded in the audit log." />
      {msg && <Alert tone="bad" className="mb-5">{msg}</Alert>}
      <div className="space-y-5">
        <Card title="Institution">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" error={err('institution_name')}><Input value={s.institution_name} onChange={(e) => set('institution_name', e.target.value)} /></Field>
            <Field label="Academic year" error={err('academic_year')}><Input value={s.academic_year} onChange={(e) => set('academic_year', e.target.value)} /></Field>
            <Field label="Currency" hint="Display only"><Input value={s.currency} disabled /></Field>
            <Field label="Time zone" hint="Meal times and dates use this zone"><Input value={s.timezone} disabled /></Field>
          </div>
        </Card>

        <Card title="Meal times" subtitle="Scans outside these windows are refused. Switch a meal off to stop serving it (e.g. holidays).">
          <div className="space-y-4">
            {['LUNCH', 'DINNER'].map((m) => (
              <div key={m} className="grid items-end gap-4 sm:grid-cols-[120px_1fr_1fr_auto]">
                <p className="pb-2 font-semibold text-navy-900">{m === 'LUNCH' ? 'Lunch' : 'Dinner'}</p>
                <Field label="Starts"><Input type="time" value={s.meal_windows[m].start} onChange={(e) => setWin(m, 'start', e.target.value)} aria-label={`${m} start`} /></Field>
                <Field label="Ends"><Input type="time" value={s.meal_windows[m].end} onChange={(e) => setWin(m, 'end', e.target.value)} aria-label={`${m} end`} /></Field>
                <div className="pb-2"><Checkbox label="Serving" checked={s.meal_windows[m].enabled} onChange={(v) => setWin(m, 'enabled', v)} /></div>
              </div>
            ))}
            {err('meal_windows') && <p className="text-sm text-bad-600">{err('meal_windows')}</p>}
          </div>
        </Card>

        <Card title="Payments">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default due day of month" error={err('default_due_day')}><Input type="number" min="1" max="28" value={s.default_due_day} onChange={(e) => set('default_due_day', e.target.value)} /></Field>
            <Field label="Default grace period (days)" error={err('default_grace_days')}><Input type="number" min="0" max="31" value={s.default_grace_days} onChange={(e) => set('default_grace_days', e.target.value)} /></Field>
          </div>
          <div className="mt-4"><Checkbox label="Allow meals when a month is only partially paid" checked={s.allow_partial_payment_meals} onChange={(v) => set('allow_partial_payment_meals', v)} /></div>
        </Card>

        <Card title="Reminders and notifications">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Remind before due date (days, comma-separated)" error={err('reminder_days_before_due')}><Input value={Array.isArray(s.reminder_days_before_due) ? s.reminder_days_before_due.join(', ') : s.reminder_days_before_due} onChange={(e) => set('reminder_days_before_due', e.target.value)} /></Field>
            <Field label="Repeat overdue reminders every (days)" error={err('overdue_reminder_interval_days')}><Input type="number" min="1" max="30" value={s.overdue_reminder_interval_days} onChange={(e) => set('overdue_reminder_interval_days', e.target.value)} /></Field>
          </div>
          <div className="mt-4"><Checkbox label="Notify students in the app when a meal is recorded" checked={s.meal_confirmation_notifications} onChange={(v) => set('meal_confirmation_notifications', v)} /></div>
        </Card>

        <Card title="QR codes and scanners">
          <Field label="New QR codes are valid for (days)" error={err('qr_token_valid_days')} className="max-w-xs"><Input type="number" min="1" max="1825" value={s.qr_token_valid_days} onChange={(e) => set('qr_token_valid_days', e.target.value)} /></Field>
          <p className="mb-2 mt-5 text-sm font-semibold text-navy-800">Scanner locations</p>
          <div className="space-y-2">
            {s.scanner_locations.map((l, i) => (
              <div key={i} className="flex gap-2">
                <Input value={l} onChange={(e) => set('scanner_locations', s.scanner_locations.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Location ${i + 1}`} />
                <Button variant="ghost" icon={Trash2} aria-label="Remove location" disabled={s.scanner_locations.length <= 1} onClick={() => set('scanner_locations', s.scanner_locations.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => set('scanner_locations', [...s.scanner_locations, ''])}>Add location</Button>
            {err('scanner_locations') && <p className="text-sm text-bad-600">{err('scanner_locations')}</p>}
          </div>
        </Card>

        <Card title="Database backup" subtitle="Create a snapshot of this organization and download it safely.">
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={DatabaseBackup} loading={backupBusy} onClick={createBackup}>Create backup</Button>
          </div>
          {backupsApi.data?.rows?.length > 0 && (
            <div className="mt-4 divide-y divide-slate-100">
              {backupsApi.data.rows.map((backup) => (
                <div key={backup.filename} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="break-all font-semibold">{backup.filename}</p>
                    <p className="text-sm text-slate-500">{Math.ceil(backup.bytes / 1024)} KB</p>
                  </div>
                  <a href={`/api/admin/backups/${encodeURIComponent(backup.filename)}`} download>
                    <Button size="sm" variant="secondary" icon={Download}>Download</Button>
                  </a>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Reason for change (optional, saved in audit log)" className="min-w-[240px] flex-1"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="secondary" onClick={() => { setS(structuredClone(data)); setErrors({}); setMsg(''); }}>Discard</Button>
            <Button loading={busy} onClick={save}>Save settings</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
