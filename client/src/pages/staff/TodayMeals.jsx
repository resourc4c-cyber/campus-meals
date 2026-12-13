import { useState } from 'react';
import { useApi, useDebounced } from '../../lib/hooks';
import { date as fmtDate, mealName, time } from '../../lib/format';
import { Badge, Card, ErrorState, FilterBar, Input, PageHeader, Pagination, Select, Stat, Table } from '../../components/ui';

export default function TodayMeals() {
  const [q, setQ] = useState('');
  const [mealType, setMealType] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi('/staff/meals', { q: dq, mealType, page, pageSize: 25 });
  const d = data?.rows?.[0]?.meal_date;

  return (
    <div>
      <PageHeader title="Today's meals" description={d ? `Meals served on ${fmtDate(d)}` : 'Meals served today'} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:max-w-md">
        <Stat label="Lunches" value={data?.counts.lunch ?? '…'} />
        <Stat label="Dinners" value={data?.counts.dinner ?? '…'} />
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <Card bodyClass="">
          <FilterBar>
            <Input className="max-w-xs" placeholder="Search name or student ID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search" />
            <Select className="max-w-[160px]" value={mealType} onChange={(e) => { setMealType(e.target.value); setPage(1); }} aria-label="Meal">
              <option value="">All meals</option><option value="LUNCH">Lunch</option><option value="DINNER">Dinner</option>
            </Select>
          </FilterBar>
          <Table loading={loading} rows={data?.rows} empty="No meals served yet today." columns={[
            { key: 'served_at', label: 'Time', render: (r) => time(r.served_at) },
            { key: 'full_name', label: 'Student', render: (r) => <span className="font-medium">{r.full_name}</span> },
            { key: 'student_number', label: 'Student ID' },
            { key: 'meal_type', label: 'Meal', render: (r) => <Badge status={r.meal_type}>{mealName(r.meal_type)}</Badge> },
            { key: 'location', label: 'Location' },
            { key: 'staff_name', label: 'Served by' },
          ]} />
          <Pagination page={page} pageSize={25} total={data?.total} onPage={setPage} />
        </Card>
      )}
    </div>
  );
}
