import { useState } from 'react';
import { Field, SelectInput, TextInput } from '../control-center/SettingsUI';
import { FLAG_LABEL, STREAM_LABEL, filingApi, filingMessage, type FilingItem, type FilingType } from '../../lib/filingApi';
import { Badge, Check, Notice, Primary, Secondary, linkButton, panel, small } from './ui';

const DATE_SOURCE: Record<string, string> = {
  issue_date: 'Issue date on document', period: 'Period on document', period_end: 'Period end on document',
  received_date: 'Received date', due_date: 'Due date', payment_date: 'Payment date', scan_date: 'Scan date used',
  user: 'Set by reviewer', none: 'No date found'
};
const STATUS: Record<FilingItem['status'], { label: string; tone: 'neutral' | 'good' | 'warn' | 'bad' | 'info' }> = {
  needs_review: { label: 'Needs review', tone: 'warn' },
  approved: { label: 'Approved, waiting for Mac', tone: 'info' },
  moved: { label: 'Moved locally, sync not confirmed', tone: 'good' },
  synced: { label: 'Synced', tone: 'good' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  failed: { label: 'Move failed', tone: 'bad' }
};

type Props = { item: FilingItem; types: FilingType[]; clientFolders: string[]; onChange: (item: FilingItem) => void };

const FilingReviewItem = ({ item, types, clientFolders, onChange }: Props) => {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // One approval id per review decision, so a repeated click or network retry is idempotent.
  const [approvalId, setApprovalId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState({
    document_type_code: item.document_type_code || '', client_folder: item.client_folder || '', doc_date: item.doc_date || '',
    doc_date_end: item.doc_date_end || '', reference: item.reference || '', final_filename: item.final_filename || ''
  });
  const reviewable = item.status === 'needs_review' || item.status === 'failed';
  const lowConfidence = item.flags.includes('low_confidence');
  const streamTypes = types.filter((t) => t.enabled && t.allowed_streams.includes(item.stream));
  const typeLabel = types.find((t) => t.code === item.document_type_code)?.label || 'Unclassified';
  const id = (k: string) => `fi-${item.id}-${k}`;

  const act = async (fn: () => Promise<{ item: FilingItem } | unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const res = (await fn()) as { item?: FilingItem };
      if (res && res.item) onChange(res.item);
      return true;
    } catch (e) {
      setError(filingMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const edit: Record<string, string | null> = {};
    if (draft.document_type_code !== (item.document_type_code || '')) edit.document_type_code = draft.document_type_code;
    if (draft.client_folder !== (item.client_folder || '')) edit.client_folder = draft.client_folder || null;
    if (draft.doc_date !== (item.doc_date || '') || draft.doc_date_end !== (item.doc_date_end || '')) {
      edit.doc_date = draft.doc_date || null;
      edit.doc_date_end = draft.doc_date_end || null;
    }
    if (draft.reference !== (item.reference || '')) edit.reference = draft.reference;
    if (draft.final_filename !== (item.final_filename || '')) edit.final_filename = draft.final_filename;
    if (await act(() => filingApi.editItem(item.id, edit))) setEditing(false);
  };

  const dateText = item.doc_date ? (item.doc_date_end && item.doc_date_end !== item.doc_date ? `${item.doc_date} to ${item.doc_date_end}` : item.doc_date) : 'No date';

  return (
    <article className={panel} aria-label={`Scanned document ${item.source_name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
        <Badge>{STREAM_LABEL[item.stream]} intake</Badge>
        <Badge tone={lowConfidence ? 'warn' : 'neutral'}>{Math.round(item.confidence * 100)}% confidence</Badge>
        {item.flags.filter((f) => f !== 'low_confidence').map((f) => <Badge key={f} tone="warn">{FLAG_LABEL[f] || f}</Badge>)}
      </div>
      <p className="mt-3 break-all font-mono text-sm text-content-primary dark:text-[#F3F7FD]">{item.final_filename || item.proposed_filename || item.source_name}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {[
          ['Source file', item.source_name],
          ['Client', item.stream === 'client' ? item.client_folder || 'Not matched' : item.linked_client ? `${item.linked_client} (linked only)` : 'n/a'],
          ['Document type', typeLabel],
          ['Date', `${dateText} (${DATE_SOURCE[item.date_source || 'none'] || item.date_source})`],
          ['Destination', item.destination_key || 'Not resolved'],
          ['Outcome', item.outcome_code || (item.moved_at ? 'Moved' : 'Pending')]
        ].map(([k, val]) => (
          <div key={k} className="flex gap-2"><dt className="w-28 shrink-0 text-content-secondary dark:text-[#8EA0B8]">{k}</dt><dd className="break-words text-content-primary dark:text-[#E6EDF7]">{val}</dd></div>
        ))}
      </dl>

      {editing ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <Field label="Document type" htmlFor={id('type')}>
            <SelectInput id={id('type')} value={draft.document_type_code} onChange={(e) => setDraft({ ...draft, document_type_code: e.target.value })}>
              {streamTypes.map((t) => <option key={t.code} value={t.code}>{t.category}: {t.label}</option>)}
            </SelectInput>
          </Field>
          {item.stream === 'client' ? (
            <Field label="Client folder" htmlFor={id('client')} hint="Folders found in the Mac's Clients root.">
              <SelectInput id={id('client')} value={draft.client_folder} onChange={(e) => setDraft({ ...draft, client_folder: e.target.value })}>
                <option value="">Choose a client folder</option>
                {clientFolders.map((c) => <option key={c} value={c}>{c}</option>)}
              </SelectInput>
            </Field>
          ) : null}
          <Field label="Date" htmlFor={id('date')}><TextInput id={id('date')} type="date" value={draft.doc_date} onChange={(e) => setDraft({ ...draft, doc_date: e.target.value })} /></Field>
          <Field label="Period end (optional)" htmlFor={id('end')}><TextInput id={id('end')} type="date" value={draft.doc_date_end} onChange={(e) => setDraft({ ...draft, doc_date_end: e.target.value })} /></Field>
          <Field label="Period or reference" htmlFor={id('ref')}><TextInput id={id('ref')} value={draft.reference} maxLength={60} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} /></Field>
          <Field label="Filename override" htmlFor={id('name')} hint="Must start with YYYY-MM-DD. Leave as is to use the rule."><TextInput id={id('name')} value={draft.final_filename} onChange={(e) => setDraft({ ...draft, final_filename: e.target.value })} /></Field>
          <div className="flex gap-2 md:col-span-2">
            <Primary type="button" disabled={busy} onClick={() => void save()}>Save changes</Primary>
            <Secondary type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</Secondary>
          </div>
        </div>
      ) : null}

      {error ? <div className="mt-3"><Notice tone="bad">{error}</Notice></div> : null}

      {reviewable && !editing ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {lowConfidence ? <Check id={id('confirm')} label="I have checked this" checked={confirmed} onChange={setConfirmed} /> : null}
          <Primary type="button" disabled={busy || (lowConfidence && !confirmed)} onClick={() => void act(() => filingApi.approve(item.id, approvalId, confirmed))}>Approve and file</Primary>
          <Secondary type="button" disabled={busy} onClick={() => setEditing(true)}>Edit</Secondary>
          <button type="button" className={linkButton} disabled={busy} onClick={() => void act(() => filingApi.openSource(item.id))}>Open source on Mac</button>
          <button type="button" className={linkButton} disabled={busy} onClick={() => void act(() => filingApi.retry(item.id)).then((ok) => ok && setApprovalId(crypto.randomUUID()))}>Retry</button>
          <button type="button" className={linkButton} disabled={busy} onClick={() => void act(() => filingApi.skip(item.id))}>Skip</button>
        </div>
      ) : null}
      {item.status === 'approved' ? <p className={`${small} mt-3`}>Approved. The Mac agent moves it on its next poll.</p> : null}
    </article>
  );
};

export default FilingReviewItem;
