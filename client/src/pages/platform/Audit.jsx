import { useApi } from '../../lib/hooks';
import { dateTime } from '../../lib/format';
import { Card, ErrorState, PageHeader, Table } from '../../components/ui';

export default function PlatformAudit() {
  const { data, loading, error, reload } = useApi('/platform/audit');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div>
      <PageHeader title="Platform audit" description="Organization creation, status changes, and destructive reset actions." />
      <Card bodyClass="">
        <Table loading={loading} rows={data?.rows} empty="No platform actions have been recorded." columns={[
          { key: 'created_at', label: 'When', render: (r) => dateTime(r.created_at) },
          { key: 'user_label', label: 'Administrator' },
          { key: 'action', label: 'Action' },
          { key: 'org_id', label: 'Organization' },
          { key: 'details', label: 'Details', render: (r) => <span className="break-all text-xs text-slate-600">{r.details}</span> },
          { key: 'ip', label: 'IP address' },
        ]} />
      </Card>
    </div>
  );
}
