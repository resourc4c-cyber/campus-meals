import { useState } from 'react';
import { useApi } from '../../lib/hooks';
import { date as fmtDate, mealName, time } from '../../lib/format';
import { Badge, Button, Card, ErrorState, PageHeader, Spinner } from '../../components/ui';

export default function MyMeals() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useApi('/me/student/meals', { page });
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const byDay = data.rows.reduce((acc, m) => { (acc[m.meal_date] ||= []).push(m); return acc; }, {});
  return (
    <div>
      <PageHeader title="Meal history" description={`${data.total} meals recorded`} />
      <Card bodyClass="divide-y divide-slate-100">
        {!data.rows.length ? <p className="p-5 text-slate-600">No meals recorded yet.</p> : Object.entries(byDay).map(([d, meals]) => (
          <div key={d} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <p className="font-semibold text-navy-900">{fmtDate(d)}</p>
            <div className="flex gap-2">
              {meals.sort((a, b) => a.meal_type.localeCompare(b.meal_type)).reverse().map((m) => (
                <Badge key={m.id} status={m.meal_type}>{mealName(m.meal_type)} · {time(m.served_at)}</Badge>
              ))}
            </div>
          </div>
        ))}
      </Card>
      {data.total > data.pageSize && (
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
          <Button variant="secondary" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      )}
    </div>
  );
}
