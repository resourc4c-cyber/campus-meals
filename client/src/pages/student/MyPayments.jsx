import { useApi } from '../../lib/hooks';
import { METHODS, date as fmtDate, money } from '../../lib/format';
import { Badge, Card, ErrorState, PageHeader, Progress, Spinner } from '../../components/ui';

export default function MyPayments() {
  const { data, error, reload } = useApi('/me/student/overview');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="space-y-5">
      <PageHeader title="Payments" description="Your monthly bills and every payment recorded by the dining office." />
      <Card title="Monthly bills" bodyClass="divide-y divide-slate-100">
        {!data.subscriptions.length ? <p className="p-5 text-slate-600">No bills yet.</p> : data.subscriptions.map((s) => (
          <div key={s.id} className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-navy-900">{s.title}</p><Badge status={s.status} />
            </div>
            <div className="my-2"><Progress value={s.amount_due ? (s.amount_paid / s.amount_due) * 100 : 100} /></div>
            <p className="text-[15px] text-slate-600">Paid {money(s.amount_paid)} of {money(s.amount_due)} · balance <span className={s.balance > 0 ? 'font-semibold text-bad-700' : ''}>{money(s.balance)}</span> · due {fmtDate(s.due_date)}</p>
          </div>
        ))}
      </Card>
      <Card title="Payment history" bodyClass="divide-y divide-slate-100">
        {!data.payments.length ? <p className="p-5 text-slate-600">No payments yet.</p> : data.payments.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
            <div>
              <p className="font-semibold tabular-nums">{money(p.amount)} <span className="font-normal text-slate-500">for {p.month}</span></p>
              <p className="text-sm text-slate-500">{fmtDate(p.paid_on)} · {METHODS[p.method]} · <span className="font-mono">{p.reference}</span></p>
            </div>
            <Badge status={p.status} />
          </div>
        ))}
      </Card>
    </div>
  );
}
