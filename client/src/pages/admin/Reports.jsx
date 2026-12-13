import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { api, exportUrl } from '../../lib/api';
import { addDays, money, thisMonth, today } from '../../lib/format';
import { useLanguage } from '../../lib/i18n';
import { Alert, Badge, Card, Field, FilterBar, Input, PageHeader, Select, Spinner, Table, cx } from '../../components/ui';

const TYPES = {
  monthly: { label: 'Monthly summary', desc: 'Registrations, revenue, unpaid balances, meals and attendance for a month.' },
  payments: { label: 'Payments', desc: 'Every student bill for a month with amounts, balances and status.' },
  meals: { label: 'Meals', desc: 'Each meal served in a date range.' },
  attendance: { label: 'Attendance', desc: 'Per-student attendance over a date range.' },
};
const MONEY_KEYS = ['amount_due', 'amount_paid', 'balance', 'amount'];
const STATUS_KEYS = ['status', 'payment_status'];

function cell(key, v, row) {
  if (row?._money && key === 'value') return money(v);
  if (MONEY_KEYS.includes(key)) return money(v);
  if (STATUS_KEYS.includes(key) && typeof v === 'string') return <Badge status={v} />;
  if (key === 'meal_type') return v === 'LUNCH' ? 'Lunch' : v === 'DINNER' ? 'Dinner' : v;
  if (key === 'percent' || key === 'percent_paid') return `${v}%`;
  return v ?? '—';
}

export default function Reports() {
  const { language } = useLanguage();
  const [type, setType] = useState('monthly');
  const [month, setMonth] = useState(thisMonth());
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState('');
  const [mealType, setMealType] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const params = type === 'monthly' ? { month } : type === 'payments' ? { month, status } : type === 'meals' ? { from, to, mealType } : { from, to };
  const key = JSON.stringify([type, params]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    api.get(`/admin/reports/${type}`, params).then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) { setError(e.message); setData(null); } }).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <PageHeader title="Reports" description="Preview a report, then download it as PDF or CSV (opens in Excel)." />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(TYPES).map(([k, t]) => (
          <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k}
            className={cx('rounded-xl border bg-white p-4 text-left shadow-card transition', type === k ? 'border-brand-600 ring-2 ring-brand-100' : 'border-slate-200 hover:border-slate-300')}>
            <p className="font-semibold text-navy-900">{t.label}</p>
            <p className="mt-0.5 text-sm text-slate-600">{t.desc}</p>
          </button>
        ))}
      </div>
      <Card bodyClass="">
        <FilterBar>
          {(type === 'monthly' || type === 'payments') && <Field label="Month"><Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>}
          {type === 'payments' && <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="PAID">Paid</option><option value="PARTIALLY_PAID">Partially paid</option><option value="UNPAID">Unpaid</option><option value="OVERDUE">Overdue</option><option value="REFUNDED">Refunded</option></Select></Field>}
          {(type === 'meals' || type === 'attendance') && <>
            <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
          </>}
          {type === 'meals' && <Field label="Meal"><Select value={mealType} onChange={(e) => setMealType(e.target.value)}><option value="">All</option><option value="LUNCH">Lunch</option><option value="DINNER">Dinner</option></Select></Field>}
          <div className="ml-auto flex gap-2">
            <a href={exportUrl(`/admin/reports/${type}`, { ...params, format: 'pdf', language, organization_slug: localStorage.getItem('campus-meals-organization') || undefined })} download
              className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 text-[15px] font-semibold text-navy-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1">
              <FileText className="h-4 w-4" />PDF
            </a>
            <a href={exportUrl(`/admin/reports/${type}`, { ...params, format: 'csv', language, organization_slug: localStorage.getItem('campus-meals-organization') || undefined })} download
              className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 text-[15px] font-semibold text-navy-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1">
              <FileSpreadsheet className="h-4 w-4" />CSV
            </a>
          </div>
        </FilterBar>
        {error ? <div className="p-4"><Alert tone="bad">{error}</Alert></div> : !data || loading ? <Spinner /> : (
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4">
              <h2 className="text-lg font-semibold text-navy-900">{data.title}</h2>
              <span className="flex items-center gap-1 text-sm text-slate-500"><Download className="h-4 w-4" />{data.rows.length} rows</span>
            </div>
            {data.summary?.length > 0 && (
              <div className="flex flex-wrap gap-x-8 gap-y-2 px-4 pt-3">
                {data.summary.map(([k, v, isMoney]) => (
                  <div key={k}><p className="text-sm text-slate-500">{k}</p><p className="font-semibold tabular-nums">{isMoney ? money(v) : v}</p></div>
                ))}
              </div>
            )}
            <div className="mt-3">
              <Table rows={data.rows} rowKey="__i" empty="No data for this selection." columns={data.columns.map((c) => ({ key: c.key, label: c.label, right: MONEY_KEYS.includes(c.key), render: (r) => cell(c.key, r[c.key], r) }))} />
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
