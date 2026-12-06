import { useState } from 'react';
import { Field, SelectInput, SettingsCard, TextInput } from '../control-center/SettingsUI';
import { filingApi, filingMessage, type ClientAlias } from '../../lib/filingApi';
import { Notice, Primary, heading, linkButton, muted, small } from './ui';

type Props = { aliases: ClientAlias[]; clientFolders: string[]; canEdit: boolean; onChanged: () => void };

const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

const FilingClientAliases = ({ aliases, clientFolders, canEdit, onChanged }: Props) => {
  const [folder, setFolder] = useState('');
  const [names, setNames] = useState('');
  const [editing, setEditing] = useState<Record<string, string>>({});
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

  const unused = clientFolders.filter((f) => !aliases.some((a) => a.folder_name === f));

  return (
    <SettingsCard className="space-y-4">
      <div>
        <h2 className={heading}>Client aliases</h2>
        <p className={muted}>
          Destinations are the client folder names the Mac agent finds in the Clients root. Add other names a client is known by (trading names, HMRC references) to improve matching.
        </p>
        {!clientFolders.length ? <p className={small}>No client folders reported yet. Set the Clients destination on the Mac agent.</p> : null}
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {canEdit ? (
        <div className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
          <Field label="Client folder" htmlFor="fa-folder">
            {unused.length ? (
              <SelectInput id="fa-folder" value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">Choose a folder</option>
                {unused.map((f) => <option key={f} value={f}>{f}</option>)}
              </SelectInput>
            ) : <TextInput id="fa-folder" value={folder} placeholder="Folder name exactly as on disk" onChange={(e) => setFolder(e.target.value)} />}
          </Field>
          <Field label="Also known as" htmlFor="fa-names"><TextInput id="fa-names" value={names} placeholder="Comma separated" onChange={(e) => setNames(e.target.value)} /></Field>
          <Primary type="button" disabled={!folder} onClick={() => void run(async () => {
            await filingApi.createAlias({ folder_name: folder, aliases: split(names), enabled: true });
            setFolder('');
            setNames('');
          })}>Add</Primary>
        </div>
      ) : null}
      <ul className="divide-y divide-border-medium dark:divide-white/10">
        {aliases.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-content-primary dark:text-[#F3F7FD]">
                {a.folder_name}
                {clientFolders.length && !clientFolders.includes(a.folder_name) ? <span className="ml-2 text-xs text-amber-600 dark:text-amber-300">folder not found on Mac</span> : null}
              </p>
              {editing[a.id] !== undefined ? (
                <TextInput aria-label={`Aliases for ${a.folder_name}`} value={editing[a.id]} onChange={(e) => setEditing({ ...editing, [a.id]: e.target.value })} />
              ) : <p className={small}>{a.aliases.length ? a.aliases.join(', ') : 'No aliases'}</p>}
            </div>
            {canEdit ? (
              <div className="flex gap-3">
                {editing[a.id] !== undefined ? (
                  <button type="button" className={linkButton} onClick={() => void run(async () => {
                    await filingApi.updateAlias(a.id, { folder_name: a.folder_name, aliases: split(editing[a.id]), enabled: a.enabled });
                    setEditing(({ [a.id]: _done, ...rest }) => rest);
                  })}>Save</button>
                ) : <button type="button" className={linkButton} onClick={() => setEditing({ ...editing, [a.id]: a.aliases.join(', ') })}>Edit</button>}
                <button type="button" className={linkButton} onClick={() => void run(() => filingApi.updateAlias(a.id, { folder_name: a.folder_name, aliases: a.aliases, enabled: !a.enabled }))}>{a.enabled ? 'Disable' : 'Enable'}</button>
                <button type="button" className={linkButton} onClick={() => void run(() => filingApi.deleteAlias(a.id))}>Delete</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
};

export default FilingClientAliases;
