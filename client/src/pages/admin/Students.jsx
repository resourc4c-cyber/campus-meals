import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Copy, UserPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi, useDebounced } from '../../lib/hooks';
import { date as fmtDate, money, monthLabel } from '../../lib/format';
import { Alert, Avatar, Badge, Button, Card, ErrorState, Field, FilterBar, Input, Modal, PageHeader, Pagination, Select, Table, cx, useToast } from '../../components/ui';
import StudentForm, { emptyStudent, studentPayload } from '../../components/StudentForm';

const STATUSES = ['PENDING', 'APPROVED', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'REJECTED'];

export function useMeta() {
  const [meta, setMeta] = useState(null);
  useEffect(() => { api.get('/auth/meta').then(setMeta).catch(() => {}); }, []);
  return meta;
}

function AddStudent({ open, onClose, onCreated, meta }) {
  const [form, setForm] = useState(emptyStudent);
  const [status, setStatus] = useState('APPROVED');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const toast = useToast();

  const close = () => { setForm(emptyStudent); setErrors({}); setError(''); setCreated(null); onClose(); };
  const submit = async () => {
    setBusy(true); setErrors({}); setError('');
    try {
      const r = await api.post('/admin/students', { ...studentPayload(form), status });
      setCreated(r); onCreated();
    } catch (e) { setErrors(e.fields); setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={close} wide title={created ? 'Student added' : 'Add a student'}
      footer={created ? <Button onClick={close}>Done</Button> : <><Button variant="secondary" onClick={close}>Cancel</Button><Button loading={busy} onClick={submit}>Add student</Button></>}>
      {created ? (
        <div className="space-y-4">
          <Alert tone="ok" title={`${created.student.full_name} was added (${created.student.internal_id}).`}>
            {created.student.status === 'APPROVED' ? 'The account is approved. It becomes active, and the QR code is issued, when the first monthly payment is recorded.' : 'The account is pending approval.'}
          </Alert>
          <div className="rounded-lg border border-slate-200 p-4">
            <p className="text-sm font-semibold text-navy-800">Temporary password</p>
            <p className="text-sm text-slate-500">Shown once. Give it to the student; they should change it after signing in.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="rounded bg-slate-100 px-3 py-1.5 font-mono text-[17px]" data-testid="temp-password">{created.temporary_password}</code>
              <Button size="sm" variant="secondary" icon={Copy} onClick={() => { navigator.clipboard?.writeText(created.temporary_password); toast('Copied.'); }}>Copy</Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {error && <Alert tone="bad">{error}</Alert>}
          <StudentForm mode="create" value={form} onChange={setForm} errors={errors} mealPlans={meta?.meal_plans || []} faculties={meta?.faculties || []} />
          <Field label="Initial status" hint="Approved students are billed and become active once they pay.">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-xs">
              <option value="APPROVED">Approved</option><option value="PENDING">Pending review</option>
            </Select>
          </Field>
        </div>
      )}
    </Modal>
  );
}

export default function Students() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const meta = useMeta();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState(sp.get('q') || '');
  const dq = useDebounced(q);
  const f = {
    status: sp.get('status') || '', faculty: sp.get('faculty') || '', paymentStatus: sp.get('paymentStatus') || '', mealPlanId: sp.get('mealPlanId') || '',
    year: sp.get('year') || '', sort: sp.get('sort') || 'name', dir: sp.get('dir') || 'asc', page: Number(sp.get('page') || 1),
  };
  const setF = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setSp(n, { replace: true }); };
  const { data, loading, error, reload } = useApi('/admin/students', { ...f, q: dq, pageSize: 20 });

  return (
    <div>
      <PageHeader title="Students" description="Registered students, their status and this month's payment."
        actions={<Button icon={UserPlus} onClick={() => setAdding(true)}>Add student</Button>} />

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Status">
        {['', ...STATUSES].map((s) => {
          const count = s ? data?.status_counts?.[s] || 0 : Object.values(data?.status_counts || {}).reduce((a, b) => a + b, 0);
          return (
            <button key={s || 'all'} type="button" onClick={() => setF('status', s)} role="tab" aria-selected={f.status === s}
              className={cx('rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1', f.status === s ? 'bg-navy-800 text-white ring-navy-800' : 'bg-white text-slate-700 ring-slate-200 hover:ring-slate-400')}>
              {s ? s[0] + s.slice(1).toLowerCase() : 'All'} <span className="ml-1 tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Field label="Search" className="min-w-[220px] flex-1"><Input placeholder="Name, student ID, email or phone" value={q} onChange={(e) => { setQ(e.target.value); setF('page', ''); }} /></Field>
            <Field label="Faculty"><Select value={f.faculty} onChange={(e) => setF('faculty', e.target.value)}><option value="">All faculties</option>{(data?.faculties || []).map((x) => <option key={x}>{x}</option>)}</Select></Field>
            <Field label={`Payment (${data ? monthLabel(data.month) : '…'})`}>
              <Select value={f.paymentStatus} onChange={(e) => setF('paymentStatus', e.target.value)}>
                <option value="">Any</option><option value="PAID">Paid</option><option value="PARTIALLY_PAID">Partially paid</option><option value="UNPAID">Unpaid</option><option value="OVERDUE">Overdue</option><option value="NO_BILL">No bill</option>
              </Select>
            </Field>
            <Field label="Meal plan"><Select value={f.mealPlanId} onChange={(e) => setF('mealPlanId', e.target.value)}><option value="">All plans</option>{(meta?.meal_plans || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="Year"><Select value={f.year} onChange={(e) => setF('year', e.target.value)}><option value="">All</option>{[1, 2, 3, 4, 5, 6, 7].map((y) => <option key={y} value={y}>Year {y}</option>)}</Select></Field>
            <Field label="Sort by">
              <Select value={`${f.sort}:${f.dir}`} onChange={(e) => { const [s, d] = e.target.value.split(':'); const n = new URLSearchParams(sp); n.set('sort', s); n.set('dir', d); setSp(n, { replace: true }); }}>
                <option value="name:asc">Name A–Z</option><option value="name:desc">Name Z–A</option><option value="student_number:asc">Student ID</option>
                <option value="registered:desc">Newest registered</option><option value="balance:desc">Largest balance</option><option value="faculty:asc">Faculty</option><option value="status:asc">Status</option>
              </Select>
            </Field>
          </FilterBar>
          <Table loading={loading} rows={data?.rows} onRowClick={(r) => nav(`/admin/students/${r.id}`)} empty="No students match these filters." columns={[
            { key: 'full_name', label: 'Student', render: (r) => (
              <span className="flex items-center gap-3"><Avatar name={r.full_name} photo={r.photo_data} size={34} />
                <span className="leading-tight"><span className="block font-semibold text-navy-900">{r.full_name}</span><span className="text-sm text-slate-500">{r.email}</span></span></span>) },
            { key: 'student_number', label: 'Student ID' },
            { key: 'faculty', label: 'Faculty / program', render: (r) => <span className="leading-tight"><span className="block">{r.faculty}</span><span className="text-sm text-slate-500">{r.program} · Year {r.year_of_study}</span></span> },
            { key: 'meal_plan_name', label: 'Plan' },
            { key: 'status', label: 'Account', render: (r) => <Badge status={r.status} /> },
            { key: 'payment_status', label: 'Payment', render: (r) => <Badge status={r.payment_status || 'NO_BILL'} /> },
            { key: 'balance', label: 'Balance', right: true, render: (r) => (r.amount_due == null ? '—' : <span className={r.balance > 0 ? 'font-semibold text-bad-700' : ''}>{money(r.balance)}</span>) },
            { key: 'registration_date', label: 'Registered', render: (r) => fmtDate(r.registration_date) },
          ]} />
          <Pagination page={f.page} pageSize={20} total={data?.total} onPage={(p) => setF('page', String(p))} />
        </Card>
      )}
      <AddStudent open={adding} onClose={() => setAdding(false)} onCreated={reload} meta={meta} />
    </div>
  );
}
