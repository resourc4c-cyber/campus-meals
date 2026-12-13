import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useApi, useDebounced } from '../../lib/hooks';
import { dateTime, titleCase } from '../../lib/format';
import { Card, ErrorState, Field, FilterBar, Input, PageHeader, Pagination, Select, Spinner } from '../../components/ui';

function Json({ label, value }) {
  if (!value) return null;
  let v = value;
  try { v = JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value, null, 2); } catch { /* keep raw */ }
  return <div><p className="mb-1 text-sm font-semibold text-slate-600">{label}</p><pre className="overflow-x-auto rounded-lg bg-slate-50 p-3 text-[13px] text-slate-800">{v}</pre></div>;
}

export default function Audit() {
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/admin/audit', { q: dq, action, entityType, from, to, page, pageSize: 30 });
  const r = (fn) => (e) => { fn(e.target.value); setPage(1); };

  return (
    <div>
      <PageHeader title="Audit log" description="Who did what and when: sign-ins, approvals, payments, refunds, scans, and settings changes. Entries cannot be edited." />
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Field label="Search" className="min-w-[200px] flex-1"><Input placeholder="User, reason or details" value={q} onChange={r(setQ)} /></Field>
            <Field label="Action"><Select value={action} onChange={r(setAction)}><option value="">All</option>{(data?.actions || []).map((a) => <option key={a} value={a}>{titleCase(a)}</option>)}</Select></Field>
            <Field label="Record"><Select value={entityType} onChange={r(setEntityType)}><option value="">All</option>{['student', 'payment', 'subscription', 'payment_plan', 'meal_plan', 'user', 'settings', 'notification'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
            <Field label="From"><Input type="date" value={from} onChange={r(setFrom)} /></Field>
            <Field label="To"><Input type="date" value={to} onChange={r(setTo)} /></Field>
          </FilterBar>
          {loading && !data ? <Spinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[15px]">
                <thead><tr className="border-b border-slate-200 bg-slate-50/70 text-sm text-slate-600">
                  <th className="w-8 px-4 py-2.5" /><th className="px-4 py-2.5 font-semibold">When</th><th className="px-4 py-2.5 font-semibold">User</th><th className="px-4 py-2.5 font-semibold">Action</th><th className="px-4 py-2.5 font-semibold">Record</th><th className="px-4 py-2.5 font-semibold">Reason</th><th className="px-4 py-2.5 font-semibold">IP</th>
                </tr></thead>
                <tbody>
                  {!data?.rows.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No entries match.</td></tr>}
                  {data?.rows.map((a) => {
                    const hasDetail = a.old_values || a.new_values;
                    return (
                      <Fragment key={a.id}>
                        <tr className={`border-b border-slate-100 ${hasDetail ? 'cursor-pointer hover:bg-brand-50/50' : ''}`} onClick={() => hasDetail && setOpen(open === a.id ? null : a.id)}>
                          <td className="px-4 py-2.5 text-slate-400">{hasDetail && (open === a.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />)}</td>
                          <td className="whitespace-nowrap px-4 py-2.5">{dateTime(a.created_at)}</td>
                          <td className="px-4 py-2.5">{a.user_label || <span className="text-slate-400">System</span>}</td>
                          <td className="px-4 py-2.5 font-medium">{titleCase(a.action)}</td>
                          <td className="px-4 py-2.5">{a.entity_type ? `${titleCase(a.entity_type)}${a.entity_id ? ` #${a.entity_id}` : ''}` : '—'}</td>
                          <td className="max-w-xs px-4 py-2.5 text-slate-600">{a.reason || '—'}</td>
                          <td className="px-4 py-2.5 font-mono text-sm text-slate-500">{a.ip || '—'}</td>
                        </tr>
                        {open === a.id && <tr className="border-b border-slate-100 bg-white"><td /><td colSpan={6} className="px-4 py-3"><div className="grid gap-3 md:grid-cols-2"><Json label="Before" value={a.old_values} /><Json label="After" value={a.new_values} /></div></td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination page={page} pageSize={30} total={data?.total} onPage={setPage} />
        </Card>
      )}
    </div>
  );
}
