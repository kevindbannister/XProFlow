import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { SettingsCard } from '../control-center/SettingsUI';
import { DATE_RULE_LABEL, STREAM_LABEL, filingApi, filingMessage, type FilingType } from '../../lib/filingApi';
import FilingTypeForm, { emptyType, type TypeDraft } from './FilingTypeForm';
import { Badge, Notice, Primary, heading, linkButton, muted, small } from './ui';

type Props = { types: FilingType[]; canEdit: boolean; onChanged: () => void };

const FilingTypesEditor = ({ types, canEdit, onChanged }: Props) => {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(filingMessage(e));
    }
  };

  const move = (index: number, delta: number) => {
    const ids = types.map((t) => t.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + delta, 0, id);
    void run(() => filingApi.reorderTypes(ids));
  };

  const save = (id: string | null) => async (draft: TypeDraft) => {
    if (id) await filingApi.updateType(id, draft);
    else await filingApi.createType(draft);
    setEditing(null);
    onChanged();
  };

  return (
    <SettingsCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={heading}>Document types</h2>
          <p className={muted}>Order sets priority. Routing follows the intake stream first; a type only applies to the streams it allows.</p>
        </div>
        {canEdit ? <Primary type="button" onClick={() => setEditing('new')}>Add type</Primary> : null}
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {editing === 'new' ? <FilingTypeForm initial={emptyType()} isNew onSave={save(null)} onCancel={() => setEditing(null)} /> : null}
      <ul className="divide-y divide-border-medium dark:divide-white/10">
        {types.map((t, i) => (
          <li key={t.id} className="py-3">
            {editing === t.id ? (
              <FilingTypeForm initial={t} isNew={false} onSave={save(t.id)} onCancel={() => setEditing(null)} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-content-primary dark:text-[#F3F7FD]">
                    {t.label} <span className={small}>· {t.category}</span>
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {t.allowed_streams.map((s) => <Badge key={s}>{STREAM_LABEL[s]}</Badge>)}
                    <Badge tone="info">{DATE_RULE_LABEL[t.date_rule]}</Badge>
                    <Badge>Folder: {t.destination_area}</Badge>
                    {!t.enabled ? <Badge tone="warn">Disabled</Badge> : null}
                  </div>
                </div>
                {canEdit ? (
                  <div className="flex items-center gap-3">
                    <button type="button" aria-label={`Move ${t.label} up`} disabled={i === 0} onClick={() => move(i, -1)} className="text-content-secondary disabled:opacity-30 dark:text-[#A9B7C9]"><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" aria-label={`Move ${t.label} down`} disabled={i === types.length - 1} onClick={() => move(i, 1)} className="text-content-secondary disabled:opacity-30 dark:text-[#A9B7C9]"><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" className={linkButton} onClick={() => void run(() => filingApi.updateType(t.id, { enabled: !t.enabled }))}>{t.enabled ? 'Disable' : 'Enable'}</button>
                    <button type="button" className={linkButton} onClick={() => setEditing(t.id)}>Edit</button>
                    <button type="button" className={linkButton} onClick={() => { if (window.confirm(`Delete "${t.label}"?`)) void run(() => filingApi.deleteType(t.id)); }}>Delete</button>
                  </div>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
};

export default FilingTypesEditor;
