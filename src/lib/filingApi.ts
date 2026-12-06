import { apiBaseUrl } from '../config/api';
import { getAuthHeaders } from './authHeaders';

export type Stream = 'client' | 'practice' | 'private';
export type DateRule = 'issue_date' | 'period' | 'period_end' | 'received_date' | 'due_date' | 'payment_date';

export type FilingType = {
  id: string;
  code: string;
  label: string;
  category: string;
  allowed_streams: Stream[];
  date_rule: DateRule;
  filename_template: string;
  destination_area: string;
  aliases: string[];
  enabled: boolean;
  sort_order: number;
};

export type ClientAlias = { id: string; folder_name: string; aliases: string[]; enabled: boolean };

export type FilingSettings = {
  low_confidence_threshold: number;
  practice_label: string;
  private_label: string;
  ollama_model: string | null;
};

export type RootStatus = { key: string; label: string; configured: boolean; reachable: boolean };

export type FilingDevice = {
  id: string;
  name: string;
  status: 'pending' | 'active' | 'revoked';
  online: boolean;
  agent_version: string | null;
  last_seen_at: string | null;
  pairing_expires_at: string | null;
  ollama_status: { reachable?: boolean; model?: string | null; model_available?: boolean; models?: string[] };
  roots: RootStatus[];
  client_folders: string[];
};

export type FilingItem = {
  id: string;
  stream: Stream;
  source_name: string;
  scan_date: string | null;
  document_type_code: string | null;
  client_folder: string | null;
  linked_client: string | null;
  doc_date: string | null;
  doc_date_end: string | null;
  date_source: string | null;
  reference: string | null;
  destination_key: string | null;
  proposed_filename: string | null;
  final_filename: string | null;
  confidence: number;
  flags: string[];
  status: 'needs_review' | 'approved' | 'moved' | 'synced' | 'skipped' | 'failed';
  outcome_code: string | null;
  moved_at: string | null;
  sync_confirmed_at: string | null;
  created_at: string;
};

export type FilingOverview = {
  role: string;
  canEdit: boolean;
  settings: FilingSettings;
  types: FilingType[];
  aliases: ClientAlias[];
  devices: FilingDevice[];
  counts: Record<string, number>;
  lastJob: { id: string; status: string; error_code: string | null; found_count: number | null; created_at: string; completed_at: string | null } | null;
};

export type Preview = {
  proposedFilename: string;
  destinationKey: string | null;
  dateSource: string;
  flags: string[];
};

export class FilingError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
  }
}

const MESSAGES: Record<string, string> = {
  agent_offline: 'The paired Mac agent is offline. Start it on the Mac and try again.',
  no_paired_agent: 'No Mac agent is paired yet. Pair one under Settings.',
  low_confidence_confirmation_required: 'Low confidence: tick "I have checked this" before approving.',
  unresolved_flags: 'Resolve the missing client, date or destination before approving.',
  already_approved: 'This item was already approved.',
  insufficient_permissions: 'Only firm owners and admins can change filing settings.',
  code_exists: 'A document type with that code already exists.',
  folder_exists: 'That client folder already has aliases.'
};

export const filingMessage = (error: unknown) =>
  error instanceof FilingError ? MESSAGES[error.code] || `Request failed (${error.code}).` : 'Something went wrong. Try again.';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiBaseUrl}/api/filing${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(await getAuthHeaders()) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new FilingError(String(data.error || res.status), res.status);
  return data as T;
}

export const filingApi = {
  overview: () => call<FilingOverview>('GET', '/overview'),
  saveSettings: (s: Partial<FilingSettings>) => call<{ settings: FilingSettings }>('PUT', '/settings', s),
  createType: (t: Omit<FilingType, 'id' | 'sort_order'>) => call<{ type: FilingType }>('POST', '/types', t),
  updateType: (id: string, t: Partial<FilingType>) => call<{ type: FilingType }>('PUT', `/types/${id}`, t),
  deleteType: (id: string) => call<void>('DELETE', `/types/${id}`),
  reorderTypes: (ids: string[]) => call<{ ok: boolean }>('POST', '/types/reorder', { ids }),
  createAlias: (a: Omit<ClientAlias, 'id'>) => call<{ alias: ClientAlias }>('POST', '/client-aliases', a),
  updateAlias: (id: string, a: Omit<ClientAlias, 'id'>) => call<{ alias: ClientAlias }>('PUT', `/client-aliases/${id}`, a),
  deleteAlias: (id: string) => call<void>('DELETE', `/client-aliases/${id}`),
  preview: (stream: Stream, type: Omit<FilingType, 'id' | 'sort_order'>, sample: Record<string, string>) =>
    call<{ preview: Preview }>('POST', '/preview', { stream, type, sample }),
  pairingCode: (name: string) => call<{ code: string; expires_at: string }>('POST', '/devices/pairing-code', { name }),
  revokeDevice: (id: string) => call<{ ok: boolean }>('POST', `/devices/${id}/revoke`),
  checkFolders: () => call<{ job: { id: string; status: string } }>('POST', '/jobs/check', {}),
  items: (status = 'open') => call<{ items: FilingItem[] }>('GET', `/items?status=${encodeURIComponent(status)}`),
  editItem: (id: string, edit: Record<string, string | null>) => call<{ item: FilingItem }>('PATCH', `/items/${id}`, edit),
  approve: (id: string, approvalId: string, confirmLowConfidence: boolean) =>
    call<{ item: FilingItem }>('POST', `/items/${id}/approve`, { approval_id: approvalId, confirm_low_confidence: confirmLowConfidence }),
  skip: (id: string) => call<{ item: FilingItem }>('POST', `/items/${id}/skip`),
  retry: (id: string) => call<{ item: FilingItem }>('POST', `/items/${id}/retry`),
  openSource: (id: string) => call<{ job: { id: string } }>('POST', `/items/${id}/open-source`)
};

export const STREAM_LABEL: Record<Stream, string> = { client: 'Client', practice: 'Practice', private: 'Private' };
export const DATE_RULE_LABEL: Record<DateRule, string> = {
  issue_date: 'Issue date',
  period: 'Period (start to end)',
  period_end: 'Period end',
  received_date: 'Received date',
  due_date: 'Due date',
  payment_date: 'Payment date'
};
export const FLAG_LABEL: Record<string, string> = {
  scan_date_used: 'Scan date used',
  missing_date: 'Missing date',
  low_confidence: 'Low confidence',
  duplicate: 'Possible duplicate',
  name_conflict: 'Filename already exists',
  destination_missing: 'Destination folder missing',
  destination_incomplete: 'Destination incomplete',
  client_not_matched: 'Client not matched',
  type_unknown: 'Type unknown',
  type_not_allowed_for_stream: 'Type not allowed for this intake',
  no_type_for_stream: 'No type enabled for this intake'
};
