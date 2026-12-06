import { useState } from 'react';
import { Field, SettingsCard, TextInput } from '../control-center/SettingsUI';
import { filingApi, filingMessage, type FilingOverview } from '../../lib/filingApi';
import { Badge, Notice, Primary, Secondary, formatWhen, heading, muted, panel, small } from './ui';

type Props = { overview: FilingOverview; onChanged: () => void };

const FilingAgentPanel = ({ overview, onChanged }: Props) => {
  const [pairing, setPairing] = useState<{ code: string; expires_at: string } | null>(null);
  const [name, setName] = useState('Office Mac');
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState(overview.settings);
  const [saved, setSaved] = useState(false);
  const active = overview.devices.filter((d) => d.status === 'active');
  const server = typeof window !== 'undefined' ? window.location.origin : 'https://app.xproflow.com';

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(filingMessage(e));
    }
  };

  return (
    <SettingsCard className="space-y-4">
      <div>
        <h2 className={heading}>Mac filing agent</h2>
        <p className={muted}>
          Folder paths, OCR and the Ollama model are configured on the Mac with the agent. XProFlow only sees whether each folder is set and reachable.
        </p>
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {!active.length ? <Notice tone="warn">No agent is paired. Nothing is connected yet.</Notice> : null}

      {active.map((d) => (
        <div key={d.id} className={`${panel} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-content-primary dark:text-[#F3F7FD]">{d.name}</span>
              <Badge tone={d.online ? 'good' : 'bad'}>{d.online ? 'Online' : 'Offline'}</Badge>
              <span className={small}>v{d.agent_version || '?'} · last seen {formatWhen(d.last_seen_at)}</span>
            </div>
            {overview.canEdit ? <Secondary type="button" onClick={() => void run(() => filingApi.revokeDevice(d.id))}>Revoke</Secondary> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={d.ollama_status.reachable ? 'good' : 'bad'}>Ollama {d.ollama_status.reachable ? 'reachable on the Mac' : 'not reachable'}</Badge>
            <Badge tone={d.ollama_status.model_available ? 'good' : 'warn'}>
              Model {d.ollama_status.model || 'not chosen'}: {d.ollama_status.model_available ? 'available' : 'not available'}
            </Badge>
          </div>
          <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
            {(d.roots || []).map((r) => (
              <li key={r.key} className="flex items-center justify-between gap-2 text-sm text-content-primary dark:text-[#E6EDF7]">
                <span>{r.label}</span>
                <Badge tone={r.configured ? (r.reachable ? 'good' : 'bad') : 'warn'}>{r.configured ? (r.reachable ? 'Set' : 'Unreachable') : 'Not set'}</Badge>
              </li>
            ))}
          </ul>
          <p className={small}>{d.client_folders.length} client folders found in the Clients root.</p>
        </div>
      ))}

      {overview.canEdit ? (
        <div className={`${panel} space-y-3`}>
          <p className="text-sm font-semibold text-content-primary dark:text-[#F3F7FD]">Pair a Mac</p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <Field label="Device name" htmlFor="filing-device-name"><TextInput id="filing-device-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
            </div>
            <Primary type="button" onClick={() => void run(async () => setPairing(await filingApi.pairingCode(name)))}>Create pairing code</Primary>
          </div>
          {pairing ? (
            <div className="space-y-1">
              <p className="font-mono text-lg tracking-widest text-content-primary dark:text-[#F3F7FD]">{pairing.code}</p>
              <p className={small}>Single use, expires {formatWhen(pairing.expires_at)}. On the Mac run:</p>
              <pre className="overflow-x-auto rounded-xl bg-[#0F1724] p-3 text-xs text-[#E6EDF7]">{`xpf-filing-agent pair --server ${server} --code ${pairing.code}`}</pre>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={`${panel} space-y-3`}>
        <p className="text-sm font-semibold text-content-primary dark:text-[#F3F7FD]">Review and naming</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Low confidence threshold" htmlFor="filing-threshold" hint="Below this, approving needs an explicit check.">
            <TextInput id="filing-threshold" type="number" min={0.3} max={0.99} step={0.05} disabled={!overview.canEdit}
              value={settings.low_confidence_threshold} onChange={(e) => setSettings({ ...settings, low_confidence_threshold: Number(e.target.value) })} />
          </Field>
          <Field label="Ollama model (on the Mac)" htmlFor="filing-model" hint="The agent's own setting wins if one is set locally.">
            <TextInput id="filing-model" disabled={!overview.canEdit} list="filing-models" value={settings.ollama_model || ''}
              onChange={(e) => setSettings({ ...settings, ollama_model: e.target.value })} placeholder="e.g. llama3.1:8b" />
            <datalist id="filing-models">{[...new Set(active.flatMap((d) => d.ollama_status.models || []))].map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
          <Field label="Practice name in filenames" htmlFor="filing-practice"><TextInput id="filing-practice" disabled={!overview.canEdit} value={settings.practice_label} onChange={(e) => setSettings({ ...settings, practice_label: e.target.value })} /></Field>
          <Field label="Private name in filenames" htmlFor="filing-private"><TextInput id="filing-private" disabled={!overview.canEdit} value={settings.private_label} onChange={(e) => setSettings({ ...settings, private_label: e.target.value })} /></Field>
        </div>
        {overview.canEdit ? (
          <div className="flex items-center gap-3">
            <Primary type="button" onClick={() => void run(async () => { await filingApi.saveSettings(settings); setSaved(true); })}>Save</Primary>
            {saved ? <span className={small}>Saved.</span> : null}
          </div>
        ) : <p className={small}>Only owners and admins can change these settings.</p>}
      </div>
    </SettingsCard>
  );
};

export default FilingAgentPanel;
