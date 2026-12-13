import { Bell, CheckCheck } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { dateTime } from '../../lib/format';
import { Button, Card, ErrorState, PageHeader, Spinner, cx, useToast } from '../../components/ui';

export default function Inbox() {
  const { data, loading, error, reload } = useApi('/me/notifications');
  const toast = useToast();

  const markAll = async () => { await api.post('/me/notifications/read-all'); toast('All notifications marked as read.'); reload(); };
  const markOne = async (n) => { if (!n.read_at) { await api.post(`/me/notifications/${n.id}/read`); reload(); } };

  return (
    <div className="max-w-3xl">
      <PageHeader title="Notifications" description={data ? `${data.unread} unread` : undefined}
        actions={data?.unread > 0 && <Button variant="secondary" icon={CheckCheck} onClick={markAll}>Mark all as read</Button>} />
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : (
        <Card bodyClass="">
          {!data.rows.length ? (
            <div className="px-5 py-14 text-center text-slate-500"><Bell className="mx-auto mb-2 h-6 w-6" />You have no notifications.</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.rows.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => markOne(n)} className={cx('flex w-full gap-3 px-5 py-4 text-left hover:bg-slate-50', !n.read_at && 'bg-brand-50/60')}>
                    <span className={cx('mt-2 h-2 w-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-brand-600')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className={cx('text-[15px] text-navy-900', !n.read_at && 'font-semibold')}>{n.title}</span>
                        <span className="text-sm text-slate-500">{dateTime(n.created_at)}</span>
                      </span>
                      <span className="mt-0.5 block text-[15px] text-slate-600">{n.message}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
