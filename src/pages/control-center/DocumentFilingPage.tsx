import { useCallback, useEffect, useState } from 'react';
import { SettingsCard, SettingsPageShell } from '../../components/control-center/SettingsUI';
import FilingAgentPanel from '../../components/filing/FilingAgentPanel';
import FilingClientAliases from '../../components/filing/FilingClientAliases';
import FilingReviewQueue from '../../components/filing/FilingReviewQueue';
import FilingTypesEditor from '../../components/filing/FilingTypesEditor';
import { Notice, muted } from '../../components/filing/ui';
import { filingApi, filingMessage, type FilingOverview } from '../../lib/filingApi';
import { classNames } from '../../lib/utils';

const TABS = [
  ['review', 'Review'],
  ['types', 'Document types'],
  ['clients', 'Client aliases'],
  ['agent', 'Agent & settings']
] as const;
type Tab = (typeof TABS)[number][0];

const DocumentFilingPage = () => {
  const [tab, setTab] = useState<Tab>('review');
  const [overview, setOverview] = useState<FilingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setOverview(await filingApi.overview());
      setError(null);
    } catch (e) {
      setError(filingMessage(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const clientFolders = overview?.devices.find((d) => d.status === 'active')?.client_folders || [];

  return (
    <SettingsPageShell title="Document Filing" subtitle="Check scanned intake folders on your Mac, review suggestions, then approve each move.">
      <div role="tablist" aria-label="Document filing sections" className="flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={classNames('rounded-full px-4 py-2 text-sm font-medium transition',
              tab === key ? 'bg-content-primary text-white dark:bg-[#3B82F6]' : 'border border-border-medium text-content-secondary hover:bg-surface-hover dark:border-white/15 dark:text-[#C9D6E6] dark:hover:bg-white/5')}>
            {label}{key === 'review' && overview?.counts.needs_review ? ` (${overview.counts.needs_review})` : ''}
          </button>
        ))}
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {!overview && !error ? <SettingsCard><p className={muted}>Loading…</p></SettingsCard> : null}
      {overview && tab === 'review' ? <FilingReviewQueue overview={overview} onRefreshOverview={() => void refresh()} /> : null}
      {overview && tab === 'types' ? <FilingTypesEditor types={overview.types} canEdit={overview.canEdit} onChanged={() => void refresh()} /> : null}
      {overview && tab === 'clients' ? <FilingClientAliases aliases={overview.aliases} clientFolders={clientFolders} canEdit={overview.canEdit} onChanged={() => void refresh()} /> : null}
      {overview && tab === 'agent' ? <FilingAgentPanel overview={overview} onChanged={() => void refresh()} /> : null}
    </SettingsPageShell>
  );
};

export default DocumentFilingPage;
