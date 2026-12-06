import { useCallback, useEffect, useState } from 'react';
import { SelectInput, SettingsCard } from '../control-center/SettingsUI';
import { filingApi, filingMessage, type FilingItem, type FilingOverview } from '../../lib/filingApi';
import FilingReviewItem from './FilingReviewItem';
import { Notice, Primary, Secondary, formatWhen, heading, muted, small } from './ui';

const FILTERS = [
  ['open', 'Open (review, approved, failed)'],
  ['needs_review', 'Needs review'],
  ['moved', 'Moved'],
  ['skipped', 'Skipped'],
  ['all', 'All recent']
] as const;

type Props = { overview: FilingOverview; onRefreshOverview: () => void };

const FilingReviewQueue = ({ overview, onRefreshOverview }: Props) => {
  const [filter, setFilter] = useState<string>('open');
  const [items, setItems] = useState<FilingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ tone: 'info' | 'bad'; text: string } | null>(null);
  const device = overview.devices.find((d) => d.status === 'active' && d.online) || overview.devices.find((d) => d.status === 'active');
  const clientFolders = device?.client_folders || [];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems((await filingApi.items(filter)).items);
    } catch (e) {
      setMessage({ tone: 'bad', text: filingMessage(e) });
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const check = async () => {
    setMessage(null);
    try {
      await filingApi.checkFolders();
      setMessage({ tone: 'info', text: 'Check requested. The Mac agent reads the intake folders locally; refresh in a moment to see results.' });
      onRefreshOverview();
    } catch (e) {
      setMessage({ tone: 'bad', text: filingMessage(e) });
    }
  };

  const job = overview.lastJob;
  return (
    <SettingsCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={heading}>Review queue</h2>
          <p className={muted}>Nothing moves until someone approves it. Scans and OCR text stay on the Mac.</p>
          <p className={small}>
            Agent: {device ? `${device.name} (${device.online ? 'online' : 'offline'})` : 'not paired'}
            {job ? ` · Last check ${formatWhen(job.created_at)}: ${job.status}${job.found_count !== null ? `, ${job.found_count} new` : ''}${job.error_code ? ` (${job.error_code})` : ''}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="filing-filter" className="sr-only">Filter</label>
          <SelectInput id="filing-filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="!w-auto">
            {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectInput>
          <Secondary type="button" onClick={() => { void load(); onRefreshOverview(); }}>Refresh</Secondary>
          <Primary type="button" onClick={() => void check()} disabled={!device}>Check folders</Primary>
        </div>
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {loading ? <p className={muted}>Loading…</p> : null}
      {!loading && !items.length ? <p className={muted}>No documents here. Put scans in an intake folder on the Mac, then choose Check folders.</p> : null}
      <div className="space-y-3">
        {items.map((item) => (
          <FilingReviewItem key={item.id} item={item} types={overview.types} clientFolders={clientFolders}
            onChange={(next) => setItems((list) => list.map((x) => (x.id === next.id ? next : x)))} />
        ))}
      </div>
    </SettingsCard>
  );
};

export default FilingReviewQueue;
