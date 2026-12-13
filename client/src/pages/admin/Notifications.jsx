import { useState } from 'react';
import { BellRing, Send } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi, useDebounced } from '../../lib/hooks';
import { dateTime, thisMonth, titleCase } from '../../lib/format';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, FilterBar, Input, Modal, PageHeader, Pagination, Select, Table, Textarea, useToast } from '../../components/ui';

function Broadcast({ open, onClose, onSent }) {
  const toast = useToast();
  const [f, setF] = useState({ target: 'UNPAID', month: thisMonth(), student_id: '', title: '', message: '', channels: ['IN_APP'] });
  const [search, setSearch] = useState('');
  const dsearch = useDebounced(search, 250);
  const matches = useApi('/admin/students', { q: dsearch, pageSize: 6 }, { skip: f.target !== 'STUDENT' || dsearch.length < 2 });
  const [picked, setPicked] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (c) => setF({ ...f, channels: f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c] });
  const send = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try {
      const body = { target: f.target, title: f.title, message: f.message, channels: f.channels };
      if (f.target === 'UNPAID') body.month = f.month;
      if (f.target === 'STUDENT') body.student_id = picked?.id;
      const r = await api.post('/admin/notifications/broadcast', body);
      toast(`Sent to ${r.recipients} recipient${r.recipients === 1 ? '' : 's'}.`); onSent(); onClose();
      setF({ ...f, title: '', message: '' }); setPicked(null);
    } catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Send a notification"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Send} loading={busy} onClick={send}>Send</Button></>}>
      <div className="space-y-4">
        {msg && <Alert tone="bad">{msg}</Alert>}
        <Field label="Send to" required>
          <Select value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })}>
            <option value="UNPAID">Students who have not fully paid a month</option>
            <option value="ALL_ACTIVE">All active students</option>
            <option value="STUDENT">One student</option>
            <option value="STAFF">All staff</option>
          </Select>
        </Field>
        {f.target === 'UNPAID' && <Field label="Month" error={errors.month}><Input type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></Field>}
        {f.target === 'STUDENT' && (
          <Field label="Student" error={errors.student_id}>
            {picked ? <p className="flex justify-between rounded-lg bg-brand-50 px-3 py-2"><span className="font-semibold">{picked.full_name}</span><button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setPicked(null)}>Change</button></p> : (
              <>
                <Input placeholder="Type a name or student ID" value={search} onChange={(e) => setSearch(e.target.value)} />
                {matches.data?.rows?.length > 0 && dsearch.length >= 2 && (
                  <ul className="mt-1 rounded-lg border border-slate-200">{matches.data.rows.map((m) => <li key={m.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-brand-50" onClick={() => setPicked(m)}>{m.full_name} <span className="text-sm text-slate-500">{m.student_number}</span></button></li>)}</ul>
                )}
              </>
            )}
          </Field>
        )}
        <Field label="Title" required error={errors.title}><Input value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Message" required error={errors.message}><Textarea value={f.message} maxLength={500} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
        <Field label="Channels" error={errors.channels} hint="SMS and email are simulated (logged) until provider credentials are configured.">
          <div className="flex flex-wrap gap-5 pt-1">
            <Checkbox label="In the app" checked={f.channels.includes('IN_APP')} onChange={() => toggle('IN_APP')} />
            <Checkbox label="SMS" checked={f.channels.includes('SMS')} onChange={() => toggle('SMS')} />
            <Checkbox label="Email" checked={f.channels.includes('EMAIL')} onChange={() => toggle('EMAIL')} />
          </div>
        </Field>
      </div>
    </Modal>
  );
}

export default function Notifications() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [channel, setChannel] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/notifications', { q: dq, channel, type, page, pageSize: 25 });
  const run = async () => {
    setRunning(true);
    try { const r = await api.post('/admin/notifications/run-reminders'); toast(`Reminders checked: ${r.due} due-soon, ${r.overdue} overdue, ${r.expiring} expiring. Students already reminded are skipped.`); reload(); }
    catch (e) { toast(e.message, 'bad'); } finally { setRunning(false); }
  };
  return (
    <div>
      <PageHeader title="Notifications" description="Payment reminders, overdue notices, approvals and messages sent to students and staff."
        actions={<><Button variant="secondary" icon={BellRing} loading={running} onClick={run}>Run reminders now</Button><Button icon={Send} onClick={() => setOpen(true)}>Send notification</Button></>} />
      <Alert tone="info" className="mb-5">Reminders run automatically every hour: before the due date, when a payment becomes overdue (then every few days), and near month end when next month is not yet paid. SMS and email are in mock mode until credentials are set in <code>.env</code>.</Alert>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Recipient, title or message" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></Field>
            <Field label="Channel"><Select value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }}><option value="">All</option><option value="IN_APP">In app</option><option value="SMS">SMS</option><option value="EMAIL">Email</option></Select></Field>
            <Field label="Type"><Select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
              <option value="">All</option>{['PAYMENT_DUE', 'PAYMENT_OVERDUE', 'PAYMENT_RECORDED', 'PAYMENT_REFUNDED', 'ACCOUNT_STATUS', 'REGISTRATION_PENDING', 'SUBSCRIPTION_EXPIRING', 'MEAL_RECORDED', 'ANNOUNCEMENT'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select></Field>
          </FilterBar>
          <Table loading={loading} rows={data?.rows} empty="No notifications match." columns={[
            { key: 'created_at', label: 'When', render: (r) => dateTime(r.created_at) },
            { key: 'full_name', label: 'Recipient', render: (r) => <span className="leading-tight"><span className="block font-medium">{r.full_name}</span><span className="text-sm text-slate-500">{r.email}</span></span> },
            { key: 'type', label: 'Type', render: (r) => titleCase(r.type) },
            { key: 'title', label: 'Message', className: 'max-w-md', render: (r) => <span className="leading-tight"><span className="block font-medium">{r.title}</span><span className="text-sm text-slate-600">{r.message}</span></span> },
            { key: 'channel', label: 'Channel', render: (r) => (r.channel === 'IN_APP' ? 'In app' : r.channel === 'SMS' ? 'SMS' : 'Email') },
            { key: 'delivery_status', label: 'Delivery', render: (r) => (r.channel === 'IN_APP' ? <Badge tone={r.read_at ? 'muted' : 'info'}>{r.read_at ? 'Read' : 'Unread'}</Badge> : <Badge status={r.delivery_status} />) },
          ]} />
          <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
        </Card>
      )}
      <Broadcast open={open} onClose={() => setOpen(false)} onSent={reload} />
    </div>
  );
}
