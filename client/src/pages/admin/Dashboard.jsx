import { Link } from 'react-router-dom';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { AlertTriangle, CalendarCheck, CreditCard, UserPlus, Users, UtensilsCrossed } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { C, axes } from '../../lib/charts';
import { date as fmtDate, dateTime, mealName, money, num } from '../../lib/format';
import { Alert, Button, Card, ErrorState, PageHeader, Progress, Spinner, Stat, Table, scanBadge } from '../../components/ui';
import { translateText, useLanguage } from '../../lib/i18n';

const shortDay = (d, language) => new Date(`${d}T12:00:00Z`).toLocaleDateString(language === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function Dashboard() {
  const { language } = useLanguage();
  const { data: d, error, reload } = useApi('/admin/dashboard');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!d) return <Spinner />;
  const p = d.payments;
  const ch = d.charts;

  return (
    <div>
      <PageHeader title="Dashboard" description={`${d.month_label} · today is ${fmtDate(d.today)}`}
        actions={<><Link to="/admin/payments"><Button variant="secondary" icon={CreditCard}>Record payment</Button></Link><Link to="/scanner"><Button icon={UtensilsCrossed}>Open scanner</Button></Link></>} />

      {!d.has_plan && <Alert tone="warn" className="mb-5" title={`No payment plan for ${d.month_label}`}>Create it under Payments → Monthly plans so students can be billed and served.</Alert>}
      {d.students.pending > 0 && (
        <Alert tone="info" className="mb-5" title={`${d.students.pending} registration${d.students.pending > 1 ? 's' : ''} waiting for approval`}>
          <Link to="/admin/students?status=PENDING" className="font-semibold underline">Review registrations</Link>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Registered students" value={num(d.students.total)} sub={`${d.students.new_30d} new in 30 days`} icon={Users} />
        <Stat label="Active students" value={num(d.students.active)} sub={`${d.students.inactive} inactive or suspended`} tone="brand" icon={Users} />
        <Stat label={`Paid (${d.month_label.split(' ')[0]})`} value={num(p.paid)} sub={`of ${p.billed} billed`} tone="ok" icon={CreditCard} />
        <Stat label="Unpaid or partial" value={num(p.unpaid + p.partial)} sub={`${p.partial} partial`} tone="warn" icon={CreditCard} />
        <Stat label="Overdue" value={num(p.overdue)} sub="past due date + grace" tone="bad" icon={AlertTriangle} />
        <Stat label="Pending approval" value={num(d.students.pending)} sub={`${d.students.awaiting_payment} awaiting first payment`} icon={UserPlus} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Collected this month" value={money(p.collected)} sub={`${p.percent_collected}% of ${money(p.due)}`} tone="ok" />
        <Stat label="Outstanding this month" value={money(p.outstanding)} tone={p.outstanding ? 'bad' : 'default'} />
        <Stat label="Lunches today" value={num(d.meals.lunch_today)} icon={UtensilsCrossed} />
        <Stat label="Dinners today" value={num(d.meals.dinner_today)} icon={UtensilsCrossed} />
        <Stat label="Meals this week" value={num(d.meals.week)} sub={`${num(d.meals.month)} this month`} />
        <Stat label="Attendance today" value={`${d.attendance.percent}%`} sub={`${d.attendance.present_today} of ${d.attendance.eligible_today} eligible`} icon={CalendarCheck} />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card title="Meals served, last 14 days" className="xl:col-span-2">
          <div className="h-72">
            <Bar data={{ labels: ch.meals_by_day.map((x) => shortDay(x.date, language)), datasets: [
              { label: translateText('Lunch', language), data: ch.meals_by_day.map((x) => x.lunch), backgroundColor: C.brand, borderRadius: 4, stack: 's' },
              { label: translateText('Dinner', language), data: ch.meals_by_day.map((x) => x.dinner), backgroundColor: C.brandLight, borderRadius: 4, stack: 's' },
            ] }} options={{ scales: { ...axes(), x: { stacked: true, grid: { display: false } }, y: { ...axes().y, stacked: true } } }} />
          </div>
        </Card>
        <Card title={`Payment status, ${d.month_label}`}>
          <div className="h-72">
            <Doughnut data={{ labels: ['Paid', 'Partially paid', 'Unpaid', 'Overdue'].map((label) => translateText(label, language)), datasets: [{
              data: [ch.payment_status.PAID, ch.payment_status.PARTIALLY_PAID, ch.payment_status.UNPAID, ch.payment_status.OVERDUE],
              backgroundColor: [C.ok, C.warn, C.muted, C.bad], borderWidth: 2, borderColor: '#fff' }] }}
              options={{ cutout: '62%', plugins: { legend: { position: 'bottom' } } }} />
          </div>
        </Card>
        <Card title="Attendance rate, last 14 days" className="xl:col-span-2">
          <div className="h-64">
            <Line data={{ labels: ch.attendance_by_day.map((x) => shortDay(x.date)), datasets: [{
              label: translateText('Attendance %', language), data: ch.attendance_by_day.map((x) => x.percent), borderColor: C.brand, backgroundColor: 'rgba(29,95,209,.08)', fill: true, tension: 0.3, pointRadius: 3 }] }}
              options={{ plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { min: 0, max: 100, grid: { color: C.grid }, ticks: { callback: (v) => `${v}%` } } } }} />
          </div>
        </Card>
        <Card title="Revenue by month">
          <div className="h-64">
            <Bar data={{ labels: ch.revenue_by_month.map((x) => translateText(x.label.split(' ')[0], language).slice(0, 3)), datasets: [
              { label: translateText('Collected', language), data: ch.revenue_by_month.map((x) => x.collected), backgroundColor: C.ok, borderRadius: 4 },
              { label: translateText('Billed', language), data: ch.revenue_by_month.map((x) => x.due), backgroundColor: '#CBD5E1', borderRadius: 4 },
            ] }} options={{ scales: axes(true), plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${money(c.raw)}` } } } }} />
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card title="Eligible but not yet eaten today" subtitle={`${d.attendance.not_collected_count} students`} bodyClass="">
          <Table compact rows={d.attendance.not_collected} empty="Everyone eligible has eaten today." columns={[
            { key: 'full_name', label: 'Student', render: (r) => <Link className="font-medium text-brand-700 hover:underline" to={`/admin/students/${r.id}`}>{r.full_name}</Link> },
            { key: 'student_number', label: 'Student ID' },
            { key: 'meal_plan_name', label: 'Plan' },
          ]} />
        </Card>
        <Card title="Latest scans" actions={<Link to="/admin/meals" className="text-sm font-semibold text-brand-600 hover:underline">View all</Link>} bodyClass="">
          <Table compact rows={d.recent_scans} empty="No scans yet." columns={[
            { key: 'scanned_at', label: 'When', render: (r) => dateTime(r.scanned_at) },
            { key: 'full_name', label: 'Student', render: (r) => r.full_name || <span className="text-slate-400">Unknown code</span> },
            { key: 'meal_type', label: 'Meal', render: (r) => mealName(r.meal_type) },
            { key: 'result', label: 'Result', render: (r) => scanBadge(r.result) },
          ]} />
        </Card>
      </div>

      <Card title="Students by faculty" className="mt-5">
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {ch.faculties.map((f) => (
            <div key={f.faculty}>
              <div className="mb-1 flex justify-between text-[15px]"><span>{f.faculty}</span><span className="font-semibold tabular-nums">{f.c}</span></div>
              <Progress value={(f.c / Math.max(...ch.faculties.map((x) => x.c))) * 100} tone="bg-brand-600" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
