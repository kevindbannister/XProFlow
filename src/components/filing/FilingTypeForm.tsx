import { useEffect, useState } from 'react';
import { Field, SelectInput, TextInput } from '../control-center/SettingsUI';
import { DATE_RULE_LABEL, FLAG_LABEL, STREAM_LABEL, filingApi, filingMessage, type DateRule, type FilingType, type Preview, type Stream } from '../../lib/filingApi';
import { Check, Notice, Primary, Secondary, panel, small } from './ui';

export type TypeDraft = Omit<FilingType, 'id' | 'sort_order'>;
const TOKENS = ['{date}', '{party}', '{type}', '{ref}'];

export const emptyType = (): TypeDraft => ({
  code: '', label: '', category: 'General', allowed_streams: ['client'], date_rule: 'issue_date',
  filename_template: '{date} - {party} - {type} - {ref}', destination_area: '', aliases: [], enabled: true
});

type Props = { initial: TypeDraft; isNew: boolean; onSave: (t: TypeDraft) => Promise<void>; onCancel: () => void };

const FilingTypeForm = ({ initial, isNew, onSave, onCancel }: Props) => {
  const [t, setT] = useState<TypeDraft>(initial);
  const [aliases, setAliases] = useState(initial.aliases.join(', '));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const stream: Stream = t.allowed_streams[0] || 'client';
  const draft = { ...t, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean) };

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const sample = { client: 'Example Client Ltd', issue_date: '2026-04-15', period_start: '2025-04-01', period_end: '2026-03-31', reference: 'Sample ref' };
      const candidate = { ...t, code: t.code || 'preview_type', label: t.label || 'Preview' , destination_area: t.destination_area || 'Area' };
      filingApi.preview(stream, candidate, sample).then((r) => { setPreview(r.preview); setError(null); })
        .catch((e) => { setPreview(null); setError(filingMessage(e)); });
    }, 350);
    return () => window.clearTimeout(handle);
  }, [t, stream]);

  const toggleStream = (s: Stream, on: boolean) =>
    setT({ ...t, allowed_streams: on ? [...new Set([...t.allowed_streams, s])] : t.allowed_streams.filter((x) => x !== s) });

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
    } catch (e) {
      setError(filingMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`${panel} space-y-3`}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" htmlFor="ft-label"><TextInput id="ft-label" value={t.label} maxLength={80} onChange={(e) => setT({ ...t, label: e.target.value })} /></Field>
        <Field label="Code" htmlFor="ft-code" hint="Lowercase letters, numbers and underscores. Fixed once created.">
          <TextInput id="ft-code" value={t.code} disabled={!isNew} onChange={(e) => setT({ ...t, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
        </Field>
        <Field label="Category" htmlFor="ft-cat"><TextInput id="ft-cat" value={t.category} maxLength={60} onChange={(e) => setT({ ...t, category: e.target.value })} /></Field>
        <Field label="Destination area folder" htmlFor="ft-area" hint="An existing folder name, e.g. VAT. Folders are never created.">
          <TextInput id="ft-area" value={t.destination_area} maxLength={60} onChange={(e) => setT({ ...t, destination_area: e.target.value })} />
        </Field>
        <Field label="Date rule" htmlFor="ft-rule" hint="Which date leads the filename. Scan date is only a flagged fallback.">
          <SelectInput id="ft-rule" value={t.date_rule} onChange={(e) => setT({ ...t, date_rule: e.target.value as DateRule })}>
            {Object.entries(DATE_RULE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </SelectInput>
        </Field>
        <Field label="Filename template" htmlFor="ft-tpl" hint={`Must start with {date}. Tokens: ${TOKENS.join(' ')}`}>
          <TextInput id="ft-tpl" value={t.filename_template} maxLength={120} onChange={(e) => setT({ ...t, filename_template: e.target.value })} />
        </Field>
      </div>
      <Field label="Allowed intake streams" htmlFor="ft-stream-client">
        <div className="flex flex-wrap gap-4">
          {(Object.keys(STREAM_LABEL) as Stream[]).map((s) => (
            <Check key={s} id={`ft-stream-${s}`} label={STREAM_LABEL[s]} checked={t.allowed_streams.includes(s)} onChange={(on) => toggleStream(s, on)} />
          ))}
        </div>
      </Field>
      <Field label="Aliases" htmlFor="ft-aliases" hint="Comma separated words or form numbers that identify this type, e.g. CT603.">
        <TextInput id="ft-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </Field>
      <Check id="ft-enabled" label="Enabled" checked={t.enabled} onChange={(on) => setT({ ...t, enabled: on })} />
      <div className="rounded-xl border border-dashed border-border-medium p-3 dark:border-white/15">
        <p className={small}>Preview ({stream} intake, sample data)</p>
        {preview ? (
          <>
            <p className="break-all font-mono text-sm text-content-primary dark:text-[#F3F7FD]">{preview.proposedFilename}</p>
            <p className={small}>Folder: {preview.destinationKey || 'not resolved'}{preview.flags.length ? ` · ${preview.flags.map((f) => FLAG_LABEL[f] || f).join(', ')}` : ''}</p>
          </>
        ) : <p className={small}>Fix the highlighted fields to see a preview.</p>}
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex gap-2">
        <Primary type="button" disabled={saving || !preview} onClick={() => void save()}>{isNew ? 'Add type' : 'Save type'}</Primary>
        <Secondary type="button" onClick={onCancel}>Cancel</Secondary>
      </div>
    </div>
  );
};

export default FilingTypeForm;
