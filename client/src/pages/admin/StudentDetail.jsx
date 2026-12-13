import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, CreditCard, Download, KeyRound, Pencil, Printer, RefreshCw, UserCheck, UserX } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { GENDERS, METHODS, date as fmtDate, dateTime, mealName, money, time } from '../../lib/format';
import { Alert, Avatar, Badge, Button, Card, ErrorState, Field, Modal, Progress, Spinner, Table, Textarea, useToast } from '../../components/ui';
import StudentForm, { studentPayload } from '../../components/StudentForm';
import { AdjustModal, RecordPaymentModal, RefundModal } from '../../components/PaymentModals';
import { useMeta } from './Students';
import { printQrCard } from '../student/MyQr';

const ACTIONS = {
  PENDING: [['APPROVED', 'Approve', UserCheck, 'success'], ['REJECTED', 'Reject', UserX, 'danger']],
  APPROVED: [['ACTIVE', 'Activate', CheckCircle2, 'success'], ['SUSPENDED', 'Suspend', Ban, 'danger'], ['INACTIVE', 'Deactivate', UserX, 'secondary']],
  ACTIVE: [['SUSPENDED', 'Suspend', Ban, 'danger'], ['INACTIVE', 'Deactivate', UserX, 'secondary']],
  INACTIVE: [['ACTIVE', 'Reactivate', CheckCircle2, 'success']],
  SUSPENDED: [['ACTIVE', 'Lift suspension', CheckCircle2, 'success'], ['INACTIVE', 'Deactivate', UserX, 'secondary']],
  REJECTED: [['APPROVED', 'Approve after all', UserCheck, 'success']],
};
const NEEDS_REASON = ['INACTIVE', 'SUSPENDED', 'REJECTED'];

function Info({ label, children }) {
  return <div><dt className="text-sm text-slate-500">{label}</dt><dd className="text-[15px] font-medium text-slate-900">{children || '—'}</dd></div>;
}

function QrPanel({ student, onChanged }) {
  const toast = useToast();
  const [qr, setQr] = useState(null);
  const [err, setErr] = useState('');
  const [regen, setRegen] = useState(false);
  const [reason, setReason] = useState('');
  const [rErr, setRErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setErr('');
    if (student.status !== 'ACTIVE') { setQr(null); setErr('The QR code is issued when the account becomes active (after the first full monthly payment).'); return; }
    api.get(`/admin/students/${student.id}/qr`).then(setQr).catch((e) => { setQr(null); setErr(e.message); });
  }, [student.id, student.status]);
  useEffect(() => { load(); }, [load]);

  const doRegen = async () => {
    setBusy(true); setRErr('');
    try { setQr(await api.post(`/admin/students/${student.id}/qr`, { reason })); setRegen(false); setReason(''); toast('New QR code issued. The old one no longer works.'); onChanged(); }
    catch (e) { setRErr(e.fields?.reason || e.message); } finally { setBusy(false); }
  };

  return (
    <Card title="Meal QR code">
      {qr ? (
        <div className="flex flex-col items-center text-center">
          <img src={qr.image} alt={`Meal QR code for ${student.full_name}`} className="h-52 w-52 rounded-lg ring-1 ring-slate-200" />
          <p className="mt-2 text-sm text-slate-500">Code ending …{qr.token_hint} · issued {fmtDate(qr.issued_at)} · valid until {fmtDate(qr.expires_at)}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <a href={qr.image} download={`meal-qr-${student.student_number}.png`}><Button size="sm" variant="secondary" icon={Download}>Download</Button></a>
            <Button size="sm" variant="secondary" icon={Printer} onClick={() => printQrCard({ ...qr, full_name: student.full_name, student_number: student.student_number })}>Print</Button>
            <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setRegen(true)}>Regenerate</Button>
          </div>
        </div>
      ) : <p className="text-[15px] text-slate-600">{err || 'Loading…'}</p>}
      <Modal open={regen} onClose={() => setRegen(false)} title="Regenerate QR code"
        footer={<><Button variant="secondary" onClick={() => setRegen(false)}>Cancel</Button><Button loading={busy} onClick={doRegen}>Issue new code</Button></>}>
        <p className="mb-4 text-[15px]">Use this if the student lost their phone or the code may have been shared. The current code stops working immediately.</p>
        <Field label="Reason" required error={rErr}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Phone stolen" /></Field>
      </Modal>
    </Card>
  );
}

export default function StudentDetail() {
  const { id } = useParams();
  const toast = useToast();
  const meta = useMeta();
  const { data, error, loading, reload } = useApi(`/admin/students/${id}`);
  const [statusAction, setStatusAction] = useState(null);
  const [reason, setReason] = useState('');
  const [actErr, setActErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(null);
  const [formErr, setFormErr] = useState({});
  const [formMsg, setFormMsg] = useState('');
  const [paying, setPaying] = useState(false);
  const [refund, setRefund] = useState(null);
  const [adjust, setAdjust] = useState(null);
  const [tempPwd, setTempPwd] = useState(null);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || (loading && !data)) return <Spinner />;
  const s = data.student;
  const cur = data.current_subscription;

  const changeStatus = async () => {
    setBusy(true); setActErr('');
    try {
      await api.post(`/admin/students/${s.id}/status`, { status: statusAction[0], reason: reason || undefined });
      toast(`${s.full_name} is now ${statusAction[0].toLowerCase()}.`);
      setStatusAction(null); setReason(''); reload();
    } catch (e) { setActErr(e.fields?.reason || e.message); } finally { setBusy(false); }
  };
  const openEdit = () => { setForm({ ...s, year_of_study: String(s.year_of_study), meal_plan_id: String(s.meal_plan_id), emergency_name: s.emergency_name || '', emergency_phone: s.emergency_phone || '' }); setFormErr({}); setFormMsg(''); setEditing(true); };
  const saveEdit = async () => {
    setBusy(true); setFormErr({}); setFormMsg('');
    try { await api.patch(`/admin/students/${s.id}`, studentPayload(form)); toast('Student details saved.'); setEditing(false); reload(); }
    catch (e) { setFormErr(e.fields); setFormMsg(e.message); } finally { setBusy(false); }
  };
  const resetPwd = async () => {
    if (!window.confirm(`Reset ${s.full_name}'s password? Their current password stops working.`)) return;
    try { const r = await api.post(`/admin/students/${s.id}/reset-password`); setTempPwd(r.temporary_password); } catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <div>
      <Link to="/admin/students" className="mb-4 inline-flex items-center gap-1 text-[15px] font-semibold text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" />All students</Link>

      <div className="mb-6 flex flex-wrap items-start gap-4">
        <Avatar name={s.full_name} photo={s.photo_data} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-navy-900 sm:text-[28px]">{s.full_name}</h1>
          <p className="text-slate-600">{s.student_number} · {s.faculty} · {s.program}, year {s.year_of_study}</p>
          <div className="mt-2 flex flex-wrap gap-2"><Badge status={s.status} />{cur && <Badge status={cur.status} />}<Badge tone="muted">{s.meal_plan_name}</Badge></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(ACTIONS[s.status] || []).map(([to, label, Icon, variant]) => (
            <Button key={to} variant={variant} icon={Icon} onClick={() => { setStatusAction([to, label]); setReason(''); setActErr(''); }}>{label}</Button>
          ))}
          <Button variant="secondary" icon={Pencil} onClick={openEdit}>Edit</Button>
          <Button variant="secondary" icon={KeyRound} onClick={resetPwd}>Reset password</Button>
        </div>
      </div>

      {s.status === 'APPROVED' && <Alert tone="info" className="mb-5" title="Approved, waiting for payment">The account becomes active and the QR code is issued automatically when this month is fully paid.</Alert>}
      {tempPwd && <Alert tone="ok" className="mb-5" title="Password reset">New temporary password: <code className="rounded bg-white px-2 py-0.5 font-mono">{tempPwd}</code> (shown once).</Alert>}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <Card title="This month" actions={<Button size="sm" icon={CreditCard} onClick={() => setPaying(true)}>Record payment</Button>}>
            {cur ? (
              <div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Info label="Month">{cur.title}</Info><Info label="Amount due">{money(cur.amount_due)}</Info>
                  <Info label="Paid">{money(cur.amount_paid)}</Info><Info label="Balance"><span className={cur.balance > 0 ? 'text-bad-700' : 'text-ok-700'}>{money(cur.balance)}</span></Info>
                </div>
                <div className="mt-4"><Progress value={cur.amount_due ? (cur.amount_paid / cur.amount_due) * 100 : 100} /></div>
                <p className="mt-2 text-sm text-slate-500">Due {fmtDate(cur.due_date)} (+{cur.grace_days} days grace) · meals this month: {data.month_meal_stats.lunches} lunches, {data.month_meal_stats.dinners} dinners</p>
              </div>
            ) : <p className="text-slate-600">No bill for the current month. Students are billed once approved and a monthly plan exists.</p>}
          </Card>

          <Card title="Monthly bills" bodyClass="">
            <Table rows={data.subscriptions} empty="No bills yet." columns={[
              { key: 'title', label: 'Month' },
              { key: 'amount_due', label: 'Due', right: true, render: (r) => money(r.amount_due) },
              { key: 'amount_paid', label: 'Paid', right: true, render: (r) => money(r.amount_paid) },
              { key: 'balance', label: 'Balance', right: true, render: (r) => money(r.balance) },
              { key: 'status', label: 'Status', render: (r) => <Badge status={r.status} /> },
              { key: 'x', label: '', render: (r) => <Button size="sm" variant="ghost" onClick={() => setAdjust(r)}>Adjust</Button> },
            ]} />
          </Card>

          <Card title="Payment history" bodyClass="">
            <Table rows={data.payments} empty="No payments recorded." columns={[
              { key: 'paid_on', label: 'Date', render: (r) => fmtDate(r.paid_on) },
              { key: 'month', label: 'For', render: (r) => r.month },
              { key: 'amount', label: 'Amount', right: true, render: (r) => money(r.amount) },
              { key: 'method', label: 'Method', render: (r) => METHODS[r.method] },
              { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-sm">{r.reference}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge status={r.status} /> },
              { key: 'recorded_by_name', label: 'Recorded by' },
              { key: 'x', label: '', render: (r) => r.status === 'COMPLETED' && <Button size="sm" variant="ghost" onClick={() => setRefund({ ...r, full_name: s.full_name })}>Refund</Button> },
            ]} />
          </Card>

          <Card title="Recent meals" subtitle="Last 60 days" bodyClass="">
            <Table rows={data.meals.slice(0, 30)} empty="No meals yet." columns={[
              { key: 'meal_date', label: 'Date', render: (r) => fmtDate(r.meal_date) },
              { key: 'meal_type', label: 'Meal', render: (r) => mealName(r.meal_type) },
              { key: 'served_at', label: 'Time', render: (r) => time(r.served_at) },
              { key: 'location', label: 'Location' },
              { key: 'staff_name', label: 'Served by' },
            ]} />
          </Card>
        </div>

        <div className="space-y-5">
          <QrPanel student={s} onChanged={reload} />
          <Card title="Details">
            <dl className="grid gap-3">
              <Info label="Internal ID"><span className="font-mono">{s.internal_id}</span></Info>
              <Info label="Email">{s.email}</Info><Info label="Phone">{s.phone}</Info>
              <Info label="Gender">{GENDERS[s.gender]}</Info><Info label="Registered">{fmtDate(s.registration_date)}</Info>
              <Info label="Approved">{s.approved_at ? `${dateTime(s.approved_at)} by ${s.approved_by_name}` : '—'}</Info>
              <Info label="Emergency contact">{s.emergency_name ? `${s.emergency_name}, ${s.emergency_phone || ''}` : '—'}</Info>
              <Info label="Last sign-in">{dateTime(s.last_login_at)}</Info>
            </dl>
          </Card>
        </div>
      </div>

      <Modal open={!!statusAction} onClose={() => setStatusAction(null)} title={statusAction ? `${statusAction[1]} ${s.full_name}` : ''}
        footer={<><Button variant="secondary" onClick={() => setStatusAction(null)}>Cancel</Button>
          <Button variant={statusAction && NEEDS_REASON.includes(statusAction[0]) ? 'danger' : 'primary'} loading={busy} onClick={changeStatus}>{statusAction?.[1]}</Button></>}>
        {statusAction && (
          <div className="space-y-4">
            <p className="text-[15px]">
              {statusAction[0] === 'APPROVED' && 'The student will be billed for the current and upcoming months. They become active after paying.'}
              {statusAction[0] === 'ACTIVE' && 'The student can eat once their month is paid. A QR code is issued if they do not have one.'}
              {statusAction[0] === 'INACTIVE' && 'The QR code is revoked and the student can no longer be served.'}
              {statusAction[0] === 'SUSPENDED' && 'The QR code is revoked and every scan will be refused until the suspension is lifted.'}
              {statusAction[0] === 'REJECTED' && 'The registration is declined and the student cannot sign in.'}
            </p>
            <Field label={`Reason${NEEDS_REASON.includes(statusAction[0]) ? '' : ' (optional)'}`} required={NEEDS_REASON.includes(statusAction[0])} error={actErr}>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        )}
      </Modal>

      <Modal open={editing} onClose={() => setEditing(false)} wide title="Edit student"
        footer={<><Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button><Button loading={busy} onClick={saveEdit}>Save changes</Button></>}>
        {form && <div className="space-y-4">{formMsg && <Alert tone="bad">{formMsg}</Alert>}<StudentForm mode="edit" value={form} onChange={setForm} errors={formErr} mealPlans={meta?.meal_plans || []} faculties={meta?.faculties || []} /></div>}
      </Modal>

      <RecordPaymentModal open={paying} onClose={() => setPaying(false)} onSaved={reload} student={s} month={cur?.month} />
      <RefundModal payment={refund} onClose={() => setRefund(null)} onDone={reload} />
      <AdjustModal sub={adjust} onClose={() => setAdjust(null)} onDone={reload} />
    </div>
  );
}
