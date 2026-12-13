import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, QrCode, XCircle } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { useApi } from '../../lib/hooks';
import { date as fmtDate, mealName, money, time } from '../../lib/format';
import { Alert, Badge, Button, Card, ErrorState, Progress, Spinner, cx } from '../../components/ui';

function mealState(o, meal) {
  const inPlan = meal === 'LUNCH' ? o.student.includes_lunch : o.student.includes_dinner;
  if (!inPlan) return ['muted', 'Not in your plan'];
  if (o.today_served.includes(meal)) return ['ok', 'Collected today'];
  if (o.current_meal === meal) return ['info', 'Being served now'];
  return ['muted', `${o.meal_windows[meal].start}–${o.meal_windows[meal].end}`];
}

export default function Home() {
  const { user } = useAuth();
  const { data: o, error, reload } = useApi('/me/student/overview');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!o) return <Spinner />;
  const s = o.student;
  const cur = o.current_subscription;
  const canEat = s.status === 'ACTIVE' && cur && (cur.status === 'PAID' || (cur.status === 'PARTIALLY_PAID' && o.allow_partial_payment_meals));

  let banner;
  if (s.status === 'PENDING') banner = <Alert tone="warn" title="Registration under review">The dining office is reviewing your registration. You will get a notification when it is approved.</Alert>;
  else if (s.status === 'APPROVED') banner = <Alert tone="info" title="Approved: pay to activate">Pay your first month at the dining office or by mobile money. Your QR code appears as soon as the payment is recorded.</Alert>;
  else if (['INACTIVE', 'SUSPENDED', 'REJECTED'].includes(s.status)) banner = <Alert tone="bad" title={`Account ${s.status.toLowerCase()}`}>You cannot be served meals right now. Please contact the dining office.</Alert>;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-slate-600">Hello,</p>
        <h1 className="text-2xl font-bold text-navy-900">{user.full_name}</h1>
        <p className="text-slate-600">{s.student_number} · {s.meal_plan_name}</p>
      </div>
      {banner}

      {s.status === 'ACTIVE' && (
        <div className={cx('flex items-center gap-4 rounded-xl p-5 text-white', canEat ? 'bg-ok-600' : cur?.status === 'OVERDUE' ? 'bg-bad-600' : 'bg-warn-600')}>
          {canEat ? <CheckCircle2 className="h-10 w-10 shrink-0" /> : cur?.status === 'OVERDUE' ? <XCircle className="h-10 w-10 shrink-0" /> : <AlertTriangle className="h-10 w-10 shrink-0" />}
          <div className="flex-1">
            <p className="text-xl font-bold">{canEat ? 'You can eat this month' : cur?.status === 'OVERDUE' ? 'Payment overdue' : 'Payment needed'}</p>
            <p className="text-white/90">{canEat ? `Your ${cur.title} meals are paid.` : cur ? `Balance for ${cur.title}: ${money(cur.balance)}.` : 'No bill for this month yet.'}</p>
          </div>
          <Link to="/me/qr" className="hidden sm:block"><Button variant="secondary" icon={QrCode}>My QR code</Button></Link>
        </div>
      )}
      <Link to="/me/qr" className="block sm:hidden"><Button className="w-full" size="lg" icon={QrCode}>Show my QR code</Button></Link>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="Today's meals">
          <ul className="space-y-3">
            {['LUNCH', 'DINNER'].map((m) => {
              const [tone, label] = mealState(o, m);
              return (
                <li key={m} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[15px] font-semibold"><Clock className="h-4 w-4 text-slate-400" />{mealName(m)}</span>
                  <Badge tone={tone}>{label}</Badge>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title={cur ? cur.title : 'This month'}>
          {cur ? (
            <>
              <div className="flex items-baseline justify-between"><span className="text-2xl font-bold tabular-nums">{money(cur.amount_paid)}</span><span className="text-slate-500">of {money(cur.amount_due)}</span></div>
              <div className="my-3"><Progress value={cur.amount_due ? (cur.amount_paid / cur.amount_due) * 100 : 100} /></div>
              <div className="flex items-center justify-between text-[15px]"><Badge status={cur.status} /><span className="text-slate-600">Due {fmtDate(cur.due_date)}</span></div>
            </>
          ) : <p className="text-slate-600">No bill yet.</p>}
        </Card>
      </div>

      <Card title="This month's meals" actions={<Link to="/me/meals" className="text-sm font-semibold text-brand-600 hover:underline">History</Link>}>
        <div className="grid grid-cols-3 text-center">
          <div><p className="text-2xl font-bold tabular-nums">{o.month_meal_stats.total}</p><p className="text-sm text-slate-500">Total</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{o.month_meal_stats.lunches}</p><p className="text-sm text-slate-500">Lunches</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{o.month_meal_stats.dinners}</p><p className="text-sm text-slate-500">Dinners</p></div>
        </div>
        {o.meals[0] && <p className="mt-4 text-sm text-slate-500">Last meal: {mealName(o.meals[0].meal_type)} on {fmtDate(o.meals[0].meal_date)} at {time(o.meals[0].served_at)}</p>}
      </Card>
    </div>
  );
}
