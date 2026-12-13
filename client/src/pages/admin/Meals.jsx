import { useState } from 'react';
import { useApi, useDebounced } from '../../lib/hooks';
import { addDays, date as fmtDate, dateTime, mealName, time, today } from '../../lib/format';
import { Badge, Card, ErrorState, Field, FilterBar, Input, PageHeader, Pagination, Select, Stat, Table, cx, scanBadge } from '../../components/ui';

const RESULTS = ['APPROVED', 'ALREADY_SERVED', 'PAYMENT_NOT_VALID', 'PAYMENT_OVERDUE', 'ACCOUNT_INACTIVE', 'INVALID_QR', 'QR_EXPIRED', 'OUTSIDE_MEAL_TIME', 'MEAL_NOT_AVAILABLE', 'NOT_IN_PLAN'];

function Records() {
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [q, setQ] = useState('');
  const [mealType, setMealType] = useState('');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/staff/meals', { from, to, q: dq, mealType, sort, page, pageSize: 25 });
  const reset = (fn) => (e) => { fn(e.target.value); setPage(1); };

  return (
    <>
      <div className="mb-5 grid grid-cols-3 gap-3 sm:max-w-xl">
        <Stat label="Lunches" value={data?.counts.lunch ?? '…'} sub="in range" />
        <Stat label="Dinners" value={data?.counts.dinner ?? '…'} sub="in range" />
        <Stat label="Total meals" value={data ? data.counts.lunch + data.counts.dinner : '…'} sub="in range" />
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Field label="From"><Input type="date" value={from} max={to} onChange={reset(setFrom)} /></Field>
            <Field label="To"><Input type="date" value={to} min={from} onChange={reset(setTo)} /></Field>
            <Field label="Meal"><Select value={mealType} onChange={reset(setMealType)}><option value="">All</option><option value="LUNCH">Lunch</option><option value="DINNER">Dinner</option></Select></Field>
            <Field label="Sort"><Select value={sort} onChange={reset(setSort)}><option value="recent">Newest first</option><option value="oldest">Oldest first</option><option value="name">Student name</option></Select></Field>
            <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="Name or student ID" value={q} onChange={reset(setQ)} /></Field>
          </FilterBar>
          <Table loading={loading} rows={data?.rows} empty="No meals in this range." columns={[
            { key: 'meal_date', label: 'Date', render: (r) => fmtDate(r.meal_date) },
            { key: 'served_at', label: 'Time', render: (r) => time(r.served_at) },
            { key: 'full_name', label: 'Student', render: (r) => <span className="font-medium">{r.full_name}</span> },
            { key: 'student_number', label: 'Student ID' },
            { key: 'faculty', label: 'Faculty' },
            { key: 'meal_type', label: 'Meal', render: (r) => <Badge status={r.meal_type}>{mealName(r.meal_type)}</Badge> },
            { key: 'location', label: 'Location' },
            { key: 'staff_name', label: 'Served by' },
          ]} />
          <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
        </Card>
      )}
    </>
  );
}

function ScanLog() {
  const [date, setDate] = useState('');
  const [result, setResult] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useApi('/admin/scans', { date, result, page, pageSize: 25 });
  return error ? <ErrorState error={error} onRetry={reload} /> : (
    <Card bodyClass="">
      <FilterBar>
        <Field label="Date"><Input type="date" value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} /></Field>
        <Field label="Result"><Select value={result} onChange={(e) => { setResult(e.target.value); setPage(1); }}>
          <option value="">All results</option>{RESULTS.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</option>)}
        </Select></Field>
      </FilterBar>
      <Table loading={loading} rows={data?.rows} empty="No scan attempts match." columns={[
        { key: 'scanned_at', label: 'When', render: (r) => dateTime(r.scanned_at) },
        { key: 'result', label: 'Result', render: (r) => scanBadge(r.result) },
        { key: 'full_name', label: 'Student', render: (r) => r.full_name || <span className="text-slate-400">Unknown code</span> },
        { key: 'meal_type', label: 'Meal', render: (r) => mealName(r.meal_type) },
        { key: 'message', label: 'Message', className: 'max-w-md text-sm text-slate-600' },
        { key: 'staff_name', label: 'Staff' },
        { key: 'location', label: 'Location' },
      ]} />
      <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
    </Card>
  );
}

export default function Meals() {
  const [tab, setTab] = useState('records');
  return (
    <div>
      <PageHeader title="Meals" description="Meals served, and every scan attempt including refusals." />
      <div className="mb-5 inline-flex rounded-lg bg-white p-1 ring-1 ring-slate-200" role="tablist">
        {[['records', 'Meals served'], ['scans', 'Scan log']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('rounded-md px-4 py-1.5 text-[15px] font-semibold', tab === k ? 'bg-brand-600 text-white' : 'text-slate-600 hover:text-navy-900')}>{l}</button>
        ))}
      </div>
      {tab === 'records' ? <Records /> : <ScanLog />}
    </div>
  );
}
