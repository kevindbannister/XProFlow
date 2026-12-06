// Data access shared by the user and agent filing routes.
const { seedRowsFor } = require('./taxonomy');
const { proposeFiling } = require('./naming');

const DEFAULT_SETTINGS = { low_confidence_threshold: 0.75, practice_label: 'Practice', private_label: 'Personal', ollama_model: null };
const DEVICE_COLUMNS = 'id, name, status, paired_by, pairing_expires_at, agent_version, last_seen_at, ollama_status, roots, client_folders, created_at, revoked_at';

async function ensureTypes(supabase, orgId) {
  const { count, error } = await supabase
    .from('filing_document_types')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId);
  if (error) throw error;
  if (!count) {
    const { error: seedError } = await supabase
      .from('filing_document_types')
      .upsert(seedRowsFor(orgId), { onConflict: 'org_id,code', ignoreDuplicates: true });
    if (seedError) throw seedError;
  }
}

async function loadConfig(supabase, orgId) {
  await ensureTypes(supabase, orgId);
  const [settings, types, aliases] = await Promise.all([
    supabase.from('filing_settings').select('*').eq('org_id', orgId).maybeSingle(),
    supabase.from('filing_document_types').select('*').eq('org_id', orgId).order('sort_order', { ascending: true }),
    supabase.from('filing_client_aliases').select('*').eq('org_id', orgId).order('folder_name', { ascending: true })
  ]);
  for (const r of [settings, types, aliases]) if (r.error) throw r.error;
  return { settings: { ...DEFAULT_SETTINGS, ...(settings.data || {}) }, types: types.data || [], aliases: aliases.data || [] };
}

async function audit(supabase, event) {
  const { error } = await supabase.from('filing_audit_events').insert(event);
  if (error) console.error('Filing audit write failed', { code: error.code });
}

// Recompute the proposal for an item from its stored extraction metadata and
// any reviewer overrides, using the organisation's current rules.
function reproposeItem(item, config, clientFolders, overrides = {}) {
  const ex = item.extraction || {};
  const dates = { ...(ex.dates || {}) };
  const type = overrides.document_type_code || item.document_type_code || ex.typeCode;
  const typeRow = config.types.find((t) => t.code === type);
  const rule = typeRow ? typeRow.date_rule : 'issue_date';
  if (overrides.doc_date !== undefined) {
    if (rule === 'period') {
      dates.period_start = overrides.doc_date;
      dates.period_end = overrides.doc_date_end || overrides.doc_date;
    } else dates[rule] = overrides.doc_date;
  }
  const clientCandidates = overrides.client_folder ? [overrides.client_folder] : ex.clientCandidates;
  const proposal = proposeFiling(
    {
      stream: item.stream,
      sourceName: item.source_name,
      scanDate: item.scan_date,
      extraction: {
        ...ex,
        typeCode: type,
        dates,
        clientCandidates,
        reference: overrides.reference !== undefined ? overrides.reference : item.reference ?? ex.reference,
        // A reviewer edit is a human confirmation of that field.
        confidence: Object.keys(overrides).length ? Math.max(Number(ex.confidence) || 0, 0.9) : ex.confidence
      }
    },
    {
      ...config,
      clientFolders,
      aliases: overrides.client_folder ? [{ folder_name: overrides.client_folder, aliases: [] }, ...config.aliases] : config.aliases
    }
  );
  return proposal;
}

function proposalColumns(p) {
  return {
    document_type_code: p.documentTypeCode,
    client_folder: p.clientFolder,
    linked_client: p.linkedClient,
    doc_date: p.date,
    doc_date_end: p.dateEnd,
    date_source: p.dateSource,
    destination_key: p.destinationKey,
    destination_area: p.destinationArea,
    proposed_filename: p.proposedFilename,
    final_filename: p.proposedFilename,
    confidence: p.confidence,
    flags: p.flags
  };
}

module.exports = { DEFAULT_SETTINGS, DEVICE_COLUMNS, ensureTypes, loadConfig, audit, reproposeItem, proposalColumns };
