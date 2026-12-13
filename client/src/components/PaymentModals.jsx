import { useEffect, useMemo, useState } from 'react';
import { api, newIdempotencyKey } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { METHODS, money, monthLabel, thisMonth, today } from '../lib/format';
import { Alert, Badge, Button, Field, Input, Modal, Select, Textarea, useToast } from './ui';

/** Record a payment. If `student` is given the picker is skipped. */
export function RecordPaymentModal({ open, onClose, onSaved, student: fixedStudent, month: fixedMonth }) {
  const toast = useToast();
  const [student, setStudent] = useState(fixedStudent || null);
  const [search, setSearch] = useState('');
  const dsearch = useDebounced(search, 250);
  const [matches, setMatches] = useState([]);
  const [plans, setPlans] = useState([]);
  const [subs, setSubs] = useState([]);
  const [f, setF] = useState({ month: fixedMonth || thisMonth(), amount: '', method: 'MOBILE_MONEY', reference: '', paid_on: today(), notes: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // One key per modal session: double-clicks and network retries can't create two payments.
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (!open) return;
    setStudent(fixedStudent || null); setSearch(''); setErrors({}); setError(''); setKey(newIdempotencyKey());
    setF({ month: fixedMonth || thisMonth(), amount: '', method: 'MOBILE_MONEY', reference: '', paid_on: today(), notes: '' });
    api.get('/admin/payment-plans').then((d) => setPlans(d.rows)).catch(() => {});
  }, [open, fixedStudent, fixedMonth]);

  useEffect(() => {
    if (!open || student || dsearch.trim().length < 2) { setMatches([]); return; }
    api.get('/admin/students', { q: dsearch, pageSize: 8 }).then((d) => setMatches(d.rows)).catch(() => {});
  }, [dsearch, student, open]);

  useEffect(() => {
    if (!student) { setSubs([]); return; }
    api.get(`/admin/students/${student.id}`).then((d) => setSubs(d.subscriptions)).catch(() => {});
  }, [student]);

  const sub = useMemo(() => subs.find((s) => s.month === f.month), [subs, f.month]);
  useEffect(() => { if (sub && !f.amount) setF((x) => ({ ...x, amount: sub.balance > 0 ? String(sub.balance) : '' })); }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!student) { setErrors({ student_id: 'Choose a student' }); return; }
    setBusy(true); setErrors({}); setError('');
    try {
      const r = await api.post('/admin/payments', { student_id: student.id, month: f.month, amount: Number(f.amount), method: f.method,
        reference: f.reference || undefined, paid_on: f.paid_on, notes: f.notes || null }, { headers: { 'Idempotency-Key': key } });
      toast(r.replayed ? 'This payment was already recorded.' : `Payment of ${money(r.payment.amount)} recorded for ${student.full_name}.`);
      onSaved?.(r.payment);
      onClose();
    } catch (e) { setErrors(e.fields); setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Record a payment"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={submit} disabled={!student}>Record payment</Button></>}>
      <div className="space-y-4">
        {error && <Alert tone="bad">{error}</Alert>}
        {fixedStudent ? (
          <p className="text-[15px]"><span className="text-slate-500">Student:</span> <span className="font-semibold">{fixedStudent.full_name}</span> ({fixedStudent.student_number})</p>
        ) : student ? (
          <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2">
            <span><span className="font-semibold">{student.full_name}</span> <span className="text-slate-600">({student.student_number})</span></span>
            <button type="button" className="text-sm font-semibold text-brand-700 hover:underline" onClick={() => setStudent(null)}>Change</button>
          </div>
        ) : (
          <Field label="Student" required error={errors.student_id}>
            <Input autoFocus placeholder="Type a name or student ID" value={search} onChange={(e) => setSearch(e.target.value)} />
            {matches.length > 0 && (
              <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
                {matches.map((m) => (
                  <li key={m.id}><button type="button" onClick={() => setStudent(m)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-brand-50">
                    <span><span className="font-medium">{m.full_name}</span> <span className="text-sm text-slate-500">{m.student_number}</span></span><Badge status={m.status} />
                  </button></li>
                ))}
              </ul>
            )}
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Month" required error={errors.month}>
            <Select value={f.month} onChange={(e) => setF({ ...f, month: e.target.value, amount: '' })}>
              {plans.map((p) => <option key={p.id} value={p.month}>{p.title}</option>)}
              {!plans.some((p) => p.month === f.month) && <option value={f.month}>{monthLabel(f.month)}</option>}
            </Select>
          </Field>
          <Field label="Amount (RWF)" required error={errors.amount}>
            <Input type="number" inputMode="numeric" min="1" step="1" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
        </div>
        {student && (sub ? (
          <p className="rounded-lg bg-surface px-3 py-2 text-sm text-slate-700">
            {monthLabel(f.month)}: due {money(sub.amount_due)}, paid {money(sub.amount_paid)}, balance <span className="font-semibold">{money(sub.balance)}</span> · <Badge status={sub.status} />
          </p>
        ) : subs.length > 0 || student ? <p className="text-sm text-warn-700">This student has no bill for {monthLabel(f.month)}.</p> : null)}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Method" required error={errors.method}>
            <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          <Field label="Payment date" required error={errors.paid_on}><Input type="date" max={today()} value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Field>
        </div>
        <Field label={`Transaction reference${f.method === 'CASH' ? ' (optional for cash)' : ''}`} error={errors.reference} hint="Mobile money / bank reference. The same reference cannot be recorded twice.">
          <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="e.g. MP240915XYZ" />
        </Field>
        <Field label="Notes" error={errors.notes}><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function RefundModal({ payment, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(''); setError(''); }, [payment]);
  const submit = async () => {
    setBusy(true); setError('');
    try { await api.post(`/admin/payments/${payment.id}/refund`, { reason }); toast('Payment refunded.'); onDone?.(); onClose(); }
    catch (e) { setError(e.fields?.reason || e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!payment} onClose={onClose} title="Refund payment"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} onClick={submit}>Refund {payment && money(payment.amount)}</Button></>}>
      {payment && (
        <div className="space-y-4">
          <p className="text-[15px]">Refund <span className="font-semibold">{money(payment.amount)}</span> ({payment.reference}) for {payment.full_name || 'this student'}? The month's balance goes back up, and the student may lose meal access.</p>
          <Field label="Reason" required error={error}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this being refunded?" /></Field>
        </div>
      )}
    </Modal>
  );
}

export function AdjustModal({ sub, onClose, onDone }) {
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (sub) { setAmount(String(sub.amount_due)); setReason(''); setErrors({}); setError(''); } }, [sub]);
  const submit = async () => {
    setBusy(true); setErrors({}); setError('');
    try { await api.patch(`/admin/subscriptions/${sub.id}`, { amount_due: Number(amount), reason }); toast('Amount due updated.'); onDone?.(); onClose(); }
    catch (e) { setErrors(e.fields); setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!sub} onClose={onClose} title="Adjust amount due"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={submit}>Save</Button></>}>
      {sub && (
        <div className="space-y-4">
          {error && !Object.keys(errors).length && <Alert tone="bad">{error}</Alert>}
          <p className="text-[15px]">{sub.title || sub.plan_title}: currently {money(sub.amount_due)} due, {money(sub.amount_paid)} paid. Use this for bursaries, discounts or corrections.</p>
          <Field label="New amount due (RWF)" required error={errors.amount_due}><Input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Reason" required error={errors.reason} hint="Recorded in the audit log"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  );
}
