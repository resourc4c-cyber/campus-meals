import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi, useDebounced } from '../../lib/hooks';
import { METHODS, addDays, date as fmtDate, money, monthLabel, thisMonth } from '../../lib/format';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, FilterBar, Input, Modal, PageHeader, Pagination, Progress, Select, Table, cx, useToast } from '../../components/ui';
import { AdjustModal, RecordPaymentModal, RefundModal } from '../../components/PaymentModals';

function Balances({ plans, onPay }) {
  const [month, setMonth] = useState(thisMonth());
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const [adjust, setAdjust] = useState(null);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/subscriptions', { month, status, q: dq, sort, page, pageSize: 25 });
  const r = (fn) => (e) => { fn(e.target.value); setPage(1); };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      {data && (
        <div className="mb-4 grid grid-cols-3 gap-3 sm:max-w-2xl">
          <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200"><p className="text-sm text-slate-500">Total due</p><p className="text-xl font-bold tabular-nums">{money(data.totals.due)}</p></div>
          <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200"><p className="text-sm text-slate-500">Collected</p><p className="text-xl font-bold tabular-nums text-ok-700">{money(data.totals.paid)}</p></div>
          <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200"><p className="text-sm text-slate-500">Outstanding</p><p className="text-xl font-bold tabular-nums text-bad-700">{money(data.totals.balance)}</p></div>
        </div>
      )}
      <Card bodyClass="">
        <FilterBar>
          <Field label="Month"><Select value={month} onChange={r(setMonth)}><option value="">All months</option>{plans.map((p) => <option key={p.id} value={p.month}>{p.title}</option>)}</Select></Field>
          <Field label="Status"><Select value={status} onChange={r(setStatus)}>
            <option value="">All</option><option value="PAID">Paid</option><option value="PARTIALLY_PAID">Partially paid</option><option value="UNPAID">Unpaid</option><option value="OVERDUE">Overdue</option><option value="REFUNDED">Refunded</option>
          </Select></Field>
          <Field label="Sort"><Select value={sort} onChange={r(setSort)}><option value="name">Name</option><option value="balance">Largest balance</option><option value="status">Status</option><option value="month">Month</option></Select></Field>
          <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name or student ID" value={q} onChange={r(setQ)} /></Field>
        </FilterBar>
        <Table loading={loading} rows={data?.rows} empty="No bills match." columns={[
          { key: 'full_name', label: 'Student', render: (x) => <Link to={`/admin/students/${x.student_id}`} className="font-semibold text-brand-700 hover:underline">{x.full_name}</Link> },
          { key: 'student_number', label: 'Student ID' },
          { key: 'plan_title', label: 'Month' },
          { key: 'amount_due', label: 'Due', right: true, render: (x) => money(x.amount_due) },
          { key: 'amount_paid', label: 'Paid', right: true, render: (x) => money(x.amount_paid) },
          { key: 'balance', label: 'Balance', right: true, render: (x) => <span className={x.balance > 0 ? 'font-semibold text-bad-700' : ''}>{money(x.balance)}</span> },
          { key: 'percent_paid', label: 'Paid %', className: 'w-32', render: (x) => <div className="flex items-center gap-2"><Progress value={x.percent_paid} /><span className="w-10 text-right text-sm tabular-nums">{x.percent_paid}%</span></div> },
          { key: 'status', label: 'Status', render: (x) => <Badge status={x.status} /> },
          { key: 'actions', label: '', render: (x) => (
            <div className="flex justify-end gap-1">
              {x.balance > 0 && <Button size="sm" variant="secondary" onClick={() => onPay({ id: x.student_id, full_name: x.full_name, student_number: x.student_number }, x.month, reload)}>Pay</Button>}
              <Button size="sm" variant="ghost" onClick={() => setAdjust(x)}>Adjust</Button>
            </div>) },
        ]} />
        <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
      </Card>
      <AdjustModal sub={adjust} onClose={() => setAdjust(null)} onDone={reload} />
    </>
  );
}

function Transactions({ reloadKey }) {
  const [q, setQ] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const [refund, setRefund] = useState(null);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/payments', { q: dq, method, status, from, to, sort, page, pageSize: 25, _k: reloadKey });
  const r = (fn) => (e) => { fn(e.target.value); setPage(1); };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <Card bodyClass="">
      <FilterBar>
        <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name, student ID or reference" value={q} onChange={r(setQ)} /></Field>
        <Field label="Method"><Select value={method} onChange={r(setMethod)}><option value="">All</option>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Status"><Select value={status} onChange={r(setStatus)}><option value="">All</option><option value="COMPLETED">Completed</option><option value="REFUNDED">Refunded</option></Select></Field>
        <Field label="Paid from"><Input type="date" value={from} onChange={r(setFrom)} /></Field>
        <Field label="Paid to"><Input type="date" value={to} onChange={r(setTo)} /></Field>
        <Field label="Sort"><Select value={sort} onChange={r(setSort)}><option value="recent">Newest</option><option value="amount">Largest</option><option value="name">Student</option></Select></Field>
      </FilterBar>
      {data && <p className="px-4 pt-3 text-sm text-slate-600">{data.total} payments · {money(data.total_amount)} in completed payments shown by these filters</p>}
      <Table loading={loading} rows={data?.rows} empty="No payments match." columns={[
        { key: 'paid_on', label: 'Paid on', render: (x) => fmtDate(x.paid_on) },
        { key: 'full_name', label: 'Student', render: (x) => <Link to={`/admin/students/${x.student_id}`} className="font-semibold text-brand-700 hover:underline">{x.full_name}</Link> },
        { key: 'month', label: 'For', render: (x) => monthLabel(x.month) },
        { key: 'amount', label: 'Amount', right: true, render: (x) => money(x.amount) },
        { key: 'method', label: 'Method', render: (x) => METHODS[x.method] },
        { key: 'reference', label: 'Reference', render: (x) => <span className="font-mono text-sm">{x.reference}</span> },
        { key: 'month_balance', label: 'Month balance', right: true, render: (x) => money(x.month_balance) },
        { key: 'status', label: 'Status', render: (x) => <Badge status={x.status} /> },
        { key: 'recorded_by_name', label: 'Recorded by' },
        { key: 'a', label: '', render: (x) => x.status === 'COMPLETED' && <Button size="sm" variant="ghost" onClick={() => setRefund(x)}>Refund</Button> },
      ]} />
      <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
      <RefundModal payment={refund} onClose={() => setRefund(null)} onDone={reload} />
    </Card>
  );
}

function nextMonth() {
  const [y, m] = thisMonth().split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function Plans({ plans, reload }) {
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ month: nextMonth(), due_date: `${nextMonth()}-05`, grace_days: 5 });
  const [editing, setEditing] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try { const p = await api.post('/admin/payment-plans', { ...f, grace_days: Number(f.grace_days) }); toast(`${p.title} created and ${p.students_billed} students billed.`); setCreating(false); reload(); }
    catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setErrors({}); setMsg('');
    try { await api.patch(`/admin/payment-plans/${editing.id}`, { title: editing.title, due_date: editing.due_date, grace_days: Number(editing.grace_days), is_active: !!editing.is_active, reason: editing.reason || undefined }); toast('Plan updated.'); setEditing(null); reload(); }
    catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };

  return (
    <>
      <Card title="Monthly payment plans" subtitle="Each month's bill. Creating a plan bills every approved and active student at their meal plan's fee."
        actions={<Button size="sm" icon={CalendarPlus} onClick={() => { setErrors({}); setMsg(''); setCreating(true); }}>New month</Button>} bodyClass="">
        <Table rows={plans} empty="No monthly plans yet." columns={[
          { key: 'title', label: 'Month', render: (x) => <span className="font-semibold">{x.title}</span> },
          { key: 'due_date', label: 'Due', render: (x) => `${fmtDate(x.due_date)} +${x.grace_days}d` },
          { key: 'students', label: 'Billed', right: true },
          { key: 'paid_count', label: 'Paid', right: true },
          { key: 'partial_count', label: 'Partial', right: true },
          { key: 'unpaid_count', label: 'Unpaid', right: true },
          { key: 'overdue_count', label: 'Overdue', right: true, render: (x) => <span className={x.overdue_count ? 'font-semibold text-bad-700' : ''}>{x.overdue_count}</span> },
          { key: 'total_paid', label: 'Collected', right: true, render: (x) => `${money(x.total_paid)} / ${money(x.total_due)}` },
          { key: 'is_active', label: 'State', render: (x) => <Badge tone={x.is_active ? 'ok' : 'muted'}>{x.is_active ? 'Open' : 'Closed'}</Badge> },
          { key: 'e', label: '', render: (x) => <Button size="sm" variant="ghost" onClick={() => { setErrors({}); setMsg(''); setEditing({ ...x }); }}>Edit</Button> },
        ]} />
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="New monthly payment plan"
        footer={<><Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button loading={busy} onClick={create}>Create and bill students</Button></>}>
        <div className="space-y-4">
          {msg && <Alert tone="bad">{msg}</Alert>}
          <Field label="Month" required error={errors.month}><Input type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value, due_date: `${e.target.value}-05` })} /></Field>
          <Field label="Due date" required error={errors.due_date} hint="Must fall inside the month"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
          <Field label="Grace period (days)" required error={errors.grace_days} hint="After due date + grace, unpaid bills become overdue and meals are refused"><Input type="number" min="0" max="31" value={f.grace_days} onChange={(e) => setF({ ...f, grace_days: e.target.value })} /></Field>
          <p className="text-sm text-slate-500">Overdue from {f.due_date ? fmtDate(addDays(f.due_date, Number(f.grace_days || 0) + 1)) : '—'}.</p>
        </div>
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.title || ''}`}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        {editing && (
          <div className="space-y-4">
            {msg && <Alert tone="bad">{msg}</Alert>}
            <Field label="Title" error={errors.title}><Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></Field>
            <Field label="Due date" error={errors.due_date}><Input type="date" value={editing.due_date} onChange={(e) => setEditing({ ...editing, due_date: e.target.value })} /></Field>
            <Field label="Grace period (days)" error={errors.grace_days}><Input type="number" min="0" max="31" value={editing.grace_days} onChange={(e) => setEditing({ ...editing, grace_days: e.target.value })} /></Field>
            <Checkbox label="Plan is open (meals can be served against it)" checked={!!editing.is_active} onChange={(v) => setEditing({ ...editing, is_active: v })} />
            <Field label="Reason for change (optional)"><Input value={editing.reason || ''} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
    </>
  );
}

function MealPlanTypes() {
  const toast = useToast();
  const { data, reload } = useApi('/admin/meal-plans');
  const [edit, setEdit] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = edit && !edit.id;
  const save = async () => {
    setBusy(true); setErrors({}); setMsg('');
    const body = { name: edit.name, includes_lunch: !!edit.includes_lunch, includes_dinner: !!edit.includes_dinner, monthly_fee: Number(edit.monthly_fee) };
    try {
      if (isNew) await api.post('/admin/meal-plans', { ...body, code: edit.code });
      else await api.patch(`/admin/meal-plans/${edit.id}`, { ...body, is_active: !!edit.is_active });
      toast('Meal plan saved. New fees apply to months created from now on.'); setEdit(null); reload();
    } catch (e) { setErrors(e.fields); setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <Card title="Meal plan types" subtitle="What students can sign up for, and the monthly fee."
      actions={<Button size="sm" icon={Plus} onClick={() => { setErrors({}); setMsg(''); setEdit({ code: '', name: '', includes_lunch: true, includes_dinner: true, monthly_fee: '' }); }}>New plan type</Button>} bodyClass="">
      <Table rows={data?.rows} columns={[
        { key: 'name', label: 'Plan', render: (x) => <span className="font-semibold">{x.name}</span> },
        { key: 'code', label: 'Code', render: (x) => <span className="font-mono text-sm">{x.code}</span> },
        { key: 'meals', label: 'Meals', render: (x) => [x.includes_lunch && 'Lunch', x.includes_dinner && 'Dinner'].filter(Boolean).join(' + ') },
        { key: 'monthly_fee', label: 'Monthly fee', right: true, render: (x) => money(x.monthly_fee) },
        { key: 'student_count', label: 'Students', right: true },
        { key: 'is_active', label: 'State', render: (x) => <Badge tone={x.is_active ? 'ok' : 'muted'}>{x.is_active ? 'Available' : 'Retired'}</Badge> },
        { key: 'e', label: '', render: (x) => <Button size="sm" variant="ghost" onClick={() => { setErrors({}); setMsg(''); setEdit({ ...x }); }}>Edit</Button> },
      ]} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={isNew ? 'New meal plan type' : `Edit ${edit?.name}`}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        {edit && (
          <div className="space-y-4">
            {msg && <Alert tone="bad">{msg}</Alert>}
            {isNew && <Field label="Code" required error={errors.code} hint="Short uppercase code, e.g. WEEKDAY"><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} /></Field>}
            <Field label="Name" required error={errors.name}><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Monthly fee (RWF)" required error={errors.monthly_fee}><Input type="number" min="0" value={edit.monthly_fee} onChange={(e) => setEdit({ ...edit, monthly_fee: e.target.value })} /></Field>
            <div className="flex gap-6"><Checkbox label="Includes lunch" checked={edit.includes_lunch} onChange={(v) => setEdit({ ...edit, includes_lunch: v })} /><Checkbox label="Includes dinner" checked={edit.includes_dinner} onChange={(v) => setEdit({ ...edit, includes_dinner: v })} /></div>
            {!isNew && <Checkbox label="Available for new registrations" checked={!!edit.is_active} onChange={(v) => setEdit({ ...edit, is_active: v })} />}
          </div>
        )}
      </Modal>
    </Card>
  );
}

export default function Payments() {
  const [tab, setTab] = useState('balances');
  const plans = useApi('/admin/payment-plans');
  const [pay, setPay] = useState(null);
  const [k, setK] = useState(0);
  const openPay = (student, month, after) => setPay({ student, month, after });
  return (
    <div>
      <PageHeader title="Payments" description="Monthly bills, balances and recorded payments."
        actions={<Button icon={Plus} onClick={() => setPay({})}>Record payment</Button>} />
      <div className="mb-5 flex flex-wrap gap-1 rounded-lg bg-white p-1 ring-1 ring-slate-200 sm:inline-flex" role="tablist">
        {[['balances', 'Balances'], ['transactions', 'Transactions'], ['plans', 'Monthly plans'], ['types', 'Meal plan types']].map(([key, l]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cx('rounded-md px-4 py-1.5 text-[15px] font-semibold', tab === key ? 'bg-brand-600 text-white' : 'text-slate-600 hover:text-navy-900')}>{l}</button>
        ))}
      </div>
      {tab === 'balances' && <Balances key={k} plans={plans.data?.rows || []} onPay={openPay} />}
      {tab === 'transactions' && <Transactions reloadKey={k} />}
      {tab === 'plans' && <Plans plans={plans.data?.rows || []} reload={plans.reload} />}
      {tab === 'types' && <MealPlanTypes />}
      <RecordPaymentModal open={!!pay} onClose={() => setPay(null)} student={pay?.student} month={pay?.month}
        onSaved={() => { pay?.after?.(); setK((x) => x + 1); plans.reload(); }} />
    </div>
  );
}
