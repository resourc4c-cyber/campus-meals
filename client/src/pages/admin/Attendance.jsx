import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useDebounced } from '../../lib/hooks';
import { addDays, date as fmtDate, time, today } from '../../lib/format';
import { Badge, Card, ErrorState, Field, FilterBar, Input, PageHeader, Progress, Select, Stat, Table, cx } from '../../components/ui';

const tick = (v) => (v ? <span className="font-semibold text-ok-700">Yes</span> : <span className="text-slate-400">No</span>);

function Daily() {
  const [date, setDate] = useState(today());
  const [presence, setPresence] = useState('');
  const [faculty, setFaculty] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/attendance', { date, presence, faculty, q: dq });
  const faculties = useApi('/auth/meta').data?.faculties || [];
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <div className="mb-4 grid grid-cols-3 gap-3 sm:max-w-xl">
        <Stat label="Present" value={data?.present ?? '…'} tone="ok" />
        <Stat label="Absent" value={data?.absent ?? '…'} />
        <Stat label="Attendance" value={data ? `${data.percent}%` : '…'} tone="brand" />
      </div>
      <Card bodyClass="">
        <FilterBar>
          <Field label="Date"><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Show"><Select value={presence} onChange={(e) => setPresence(e.target.value)}><option value="">Everyone</option><option value="PRESENT">Present</option><option value="ABSENT">Absent</option></Select></Field>
          <Field label="Faculty"><Select value={faculty} onChange={(e) => setFaculty(e.target.value)}><option value="">All</option>{faculties.map((f) => <option key={f}>{f}</option>)}</Select></Field>
          <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name or student ID" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        </FilterBar>
        <p className="px-4 pt-3 text-sm text-slate-500">Active students on {fmtDate(date)}. A student is present if they collected at least one meal.</p>
        <Table loading={loading} rows={data?.rows} empty="No students match." columns={[
          { key: 'full_name', label: 'Student', render: (r) => <Link to={`/admin/students/${r.id}`} className="font-semibold text-brand-700 hover:underline">{r.full_name}</Link> },
          { key: 'student_number', label: 'Student ID' },
          { key: 'faculty', label: 'Faculty' },
          { key: 'meal_plan_name', label: 'Plan' },
          { key: 'lunch_served', label: 'Lunch', render: (r) => tick(r.lunch_served) },
          { key: 'dinner_served', label: 'Dinner', render: (r) => tick(r.dinner_served) },
          { key: 'first_seen_at', label: 'First seen', render: (r) => time(r.first_seen_at) },
          { key: 'presence', label: 'Status', render: (r) => <Badge status={r.presence} /> },
        ]} />
      </Card>
    </>
  );
}

function Summary() {
  const [from, setFrom] = useState(addDays(today(), -13));
  const [to, setTo] = useState(today());
  const [faculty, setFaculty] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/attendance/summary', { from, to, faculty, q: dq });
  const faculties = useApi('/auth/meta').data?.faculties || [];
  return (
    <Card bodyClass="">
      <FilterBar>
        <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Faculty"><Select value={faculty} onChange={(e) => setFaculty(e.target.value)}><option value="">All</option>{faculties.map((f) => <option key={f}>{f}</option>)}</Select></Field>
        <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name or student ID" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      </FilterBar>
      {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : (
        <>
          {data && <p className="px-4 pt-3 text-sm text-slate-600">{data.days} days · average attendance {data.average_percent}%</p>}
          <Table loading={loading} rows={data?.rows} empty="No students match." columns={[
            { key: 'full_name', label: 'Student', render: (r) => <Link to={`/admin/students/${r.id}`} className="font-semibold text-brand-700 hover:underline">{r.full_name}</Link> },
            { key: 'student_number', label: 'Student ID' },
            { key: 'faculty', label: 'Faculty' },
            { key: 'status', label: 'Account', render: (r) => <Badge status={r.status} /> },
            { key: 'days_present', label: 'Days present', right: true },
            { key: 'days_absent', label: 'Days absent', right: true },
            { key: 'lunches', label: 'Lunches', right: true },
            { key: 'dinners', label: 'Dinners', right: true },
            { key: 'percent', label: 'Rate', className: 'w-40', render: (r) => <div className="flex items-center gap-2"><Progress value={r.percent} tone={r.percent >= 75 ? 'bg-ok-600' : r.percent >= 40 ? 'bg-warn-600' : 'bg-bad-600'} /><span className="w-12 text-right text-sm tabular-nums">{r.percent}%</span></div> },
          ]} />
        </>
      )}
    </Card>
  );
}

export default function Attendance() {
  const [tab, setTab] = useState('daily');
  return (
    <div>
      <PageHeader title="Attendance" description="Attendance is recorded automatically each time a meal is approved at the scanner." />
      <div className="mb-5 inline-flex rounded-lg bg-white p-1 ring-1 ring-slate-200" role="tablist">
        {[['daily', 'By day'], ['summary', 'Over a period']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('rounded-md px-4 py-1.5 text-[15px] font-semibold', tab === k ? 'bg-brand-600 text-white' : 'text-slate-600 hover:text-navy-900')}>{l}</button>
        ))}
      </div>
      {tab === 'daily' ? <Daily /> : <Summary />}
    </div>
  );
}
