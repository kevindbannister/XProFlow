// Document Filing: endpoints for the paired local Mac agent.
// The agent connects outbound over TLS and polls; it never receives inbound
// connections. It reports metadata only (no scan bytes, no OCR text, no paths).
const { requireFilingDevice } = require('../filing/access');
const { loadConfig, audit, proposalColumns } = require('../filing/store');
const { proposeFiling, STREAMS, isIsoDate, sanitizeSegment } = require('../filing/naming');
const v = require('../filing/validation');

const DATE_KEYS = ['issue_date', 'period_start', 'period_end', 'received_date', 'due_date', 'payment_date'];
const MOVE_OUTCOMES = ['moved', 'name_conflict', 'destination_missing', 'source_missing', 'source_changed', 'path_rejected', 'move_failed'];
const MAX_ITEMS = 200;

// In-memory throttle for unauthenticated pairing attempts (per IP).
const pairAttempts = new Map();
function pairingThrottled(ip, now = Date.now()) {
  const windowMs = 60 * 1000;
  const recent = (pairAttempts.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  pairAttempts.set(ip, recent);
  return recent.length > 10;
}

function sanitizeExtraction(raw) {
  const ex = raw && typeof raw === 'object' ? raw : {};
  const dates = {};
  for (const k of DATE_KEYS) if (isIsoDate(ex.dates && ex.dates[k])) dates[k] = ex.dates[k];
  const confidence = Number(ex.confidence);
  return {
    typeCode: /^[a-z][a-z0-9_]{1,47}$/.test(String(ex.typeCode || '')) ? ex.typeCode : null,
    clientCandidates: v.cleanList(ex.clientCandidates, 5, 100),
    dates,
    reference: sanitizeSegment(ex.reference, 60),
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0,
    engine: sanitizeSegment(ex.engine, 40),
    ocr: ['text_layer', 'ocr', 'unavailable'].includes(ex.ocr) ? ex.ocr : 'unavailable'
  };
}

function sanitizeReportedItem(raw) {
  const r = raw || {};
  if (!STREAMS.includes(r.stream)) return null;
  const name = String(r.source_name || '');
  // A bare file name inside the intake root: no separators, no traversal.
  // eslint-disable-next-line no-control-regex -- deliberately rejecting control characters
  if (!name || name.length > 255 || /[\\/\u0000]/.test(name) || name === '.' || name === '..' || name.startsWith('.')) return null;
  if (!/^[0-9a-f]{64}$/.test(String(r.sha256 || ''))) return null;
  return {
    stream: r.stream,
    source_name: name,
    source_size: Number.isFinite(Number(r.size)) ? Math.max(0, Math.floor(Number(r.size))) : null,
    scan_date: isIsoDate(r.scan_date) ? r.scan_date : null,
    content_sha256: r.sha256,
    extraction: sanitizeExtraction(r.extraction)
  };
}

function registerFilingAgentRoutes(app, supabase) {
  const device = requireFilingDevice(supabase);
  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      console.error('Filing agent request failed', { request_id: req.requestId, path: req.path, code: error && error.code });
      if (!res.headersSent) res.status(500).json({ error: 'filing_agent_request_failed' });
    }
  };

  app.post('/api/filing/agent/pair', handle(async (req, res) => {
    if (pairingThrottled(req.ip)) return res.status(429).json({ error: 'too_many_attempts' });
    const code = v.normalisePairingCode(req.body && req.body.code);
    if (code.length !== 8) return res.status(400).json({ error: 'invalid_code' });
    const { data: pending } = await supabase.from('filing_devices').select('id, org_id, paired_by, pairing_expires_at, status')
      .eq('pairing_code_hash', v.hashSecret(code)).eq('status', 'pending').maybeSingle();
    if (!pending || new Date(pending.pairing_expires_at).getTime() < Date.now()) return res.status(401).json({ error: 'invalid_or_expired_code' });
    const token = v.generateDeviceToken();
    const { data, error } = await supabase.from('filing_devices').update({
      status: 'active', credential_hash: v.hashSecret(token), credential_rotated_at: new Date().toISOString(),
      pairing_code_hash: null, pairing_expires_at: null,
      name: sanitizeSegment(req.body && req.body.name, 60) || 'Mac filing agent',
      agent_version: sanitizeSegment(req.body && req.body.agent_version, 20) || null, last_seen_at: new Date().toISOString()
    }).eq('id', pending.id).eq('status', 'pending').select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(401).json({ error: 'invalid_or_expired_code' });
    await audit(supabase, { org_id: pending.org_id, device_id: pending.id, actor_user_id: pending.paired_by, action: 'device_paired', outcome: 'ok' });
    res.status(201).json({ device_id: data.id, token });
  }));

  app.post('/api/filing/agent/rotate', device, handle(async (req, res) => {
    const token = v.generateDeviceToken();
    const { error } = await supabase.from('filing_devices')
      .update({ credential_hash: v.hashSecret(token), credential_rotated_at: new Date().toISOString() })
      .eq('id', req.filingDevice.id).eq('status', 'active');
    if (error) throw error;
    await audit(supabase, { org_id: req.filingDevice.org_id, device_id: req.filingDevice.id, action: 'device_credential_rotated', outcome: 'ok' });
    res.json({ token });
  }));

  app.post('/api/filing/agent/heartbeat', device, handle(async (req, res) => {
    const b = req.body || {};
    const ollama = b.ollama || {};
    const update = {
      last_seen_at: new Date().toISOString(),
      agent_version: sanitizeSegment(b.agent_version, 20) || null,
      ollama_status: {
        reachable: ollama.reachable === true,
        model: sanitizeSegment(ollama.model, 80) || null,
        model_available: ollama.model_available === true,
        models: v.cleanList(ollama.models, 30, 80)
      },
      roots: v.sanitizeRoots(b.roots)
    };
    if (Array.isArray(b.client_folders)) update.client_folders = v.cleanList(b.client_folders, 5000, 100);
    const { error } = await supabase.from('filing_devices').update(update).eq('id', req.filingDevice.id);
    if (error) throw error;
    const config = await loadConfig(supabase, req.filingDevice.org_id);
    res.json({
      config: {
        ollama_model: config.settings.ollama_model,
        types: config.types.filter((t) => t.enabled).map((t) => ({ code: t.code, label: t.label, category: t.category, aliases: t.aliases, allowed_streams: t.allowed_streams })),
        client_aliases: config.aliases.filter((a) => a.enabled).map((a) => ({ folder_name: a.folder_name, aliases: a.aliases }))
      }
    });
  }));

  app.post('/api/filing/agent/poll', device, handle(async (req, res) => {
    const dev = req.filingDevice;
    const now = new Date().toISOString();
    await supabase.from('filing_devices').update({ last_seen_at: now }).eq('id', dev.id);
    const { data: queued } = await supabase.from('filing_jobs').select('id, kind, mode, item_id')
      .eq('device_id', dev.id).eq('status', 'queued').order('created_at').limit(5);
    const jobs = [];
    for (const job of queued || []) {
      const { data: claimed } = await supabase.from('filing_jobs').update({ status: 'claimed', claimed_at: now })
        .eq('id', job.id).eq('status', 'queued').select('id').maybeSingle();
      if (!claimed) continue;
      if (job.kind === 'open_source') {
        const { data: item } = await supabase.from('filing_items').select('stream, source_name, content_sha256')
          .eq('id', job.item_id).eq('device_id', dev.id).maybeSingle();
        if (item) jobs.push({ ...job, item });
        else await supabase.from('filing_jobs').update({ status: 'failed', error_code: 'item_missing', completed_at: now }).eq('id', job.id);
      } else jobs.push(job);
    }
    // Only items whose approval is recorded are ever handed to the agent.
    const { data: moves } = await supabase.from('filing_items')
      .select('id, approval_id, stream, source_name, content_sha256, destination_key, final_filename')
      .eq('device_id', dev.id).eq('status', 'approved').not('approval_id', 'is', null).limit(20);
    res.json({ jobs, moves: moves || [] });
  }));

  app.post('/api/filing/agent/jobs/:id/results', device, handle(async (req, res) => {
    const dev = req.filingDevice;
    const { data: job } = await supabase.from('filing_jobs').select('id, kind, status, requested_by')
      .eq('id', req.params.id).eq('device_id', dev.id).maybeSingle();
    if (!job || job.status !== 'claimed') return res.status(409).json({ error: 'job_not_claimed' });
    const errorCode = sanitizeSegment(req.body && req.body.error_code, 40);
    if (job.kind !== 'check_folders' || errorCode) {
      await supabase.from('filing_jobs').update({ status: errorCode ? 'failed' : 'completed', error_code: errorCode || null, completed_at: new Date().toISOString() }).eq('id', job.id);
      return res.json({ ok: true });
    }
    const reported = (Array.isArray(req.body && req.body.items) ? req.body.items : []).slice(0, MAX_ITEMS).map(sanitizeReportedItem).filter(Boolean);
    const config = await loadConfig(supabase, dev.org_id);
    const { data: devRow } = await supabase.from('filing_devices').select('client_folders').eq('id', dev.id).maybeSingle();
    const clientFolders = (devRow && devRow.client_folders) || [];
    let created = 0;
    for (const r of reported) {
      const { data: existing } = await supabase.from('filing_items').select('id').eq('device_id', dev.id).eq('stream', r.stream)
        .eq('source_name', r.source_name).eq('content_sha256', r.content_sha256).in('status', ['needs_review', 'approved', 'failed']).limit(1).maybeSingle();
      if (existing) continue;
      const p = proposeFiling({ stream: r.stream, sourceName: r.source_name, scanDate: r.scan_date, extraction: r.extraction },
        { ...config, clientFolders });
      if (p.error) continue;
      const { data: dup } = await supabase.from('filing_items').select('id').eq('org_id', dev.org_id)
        .eq('content_sha256', r.content_sha256).in('status', ['moved', 'synced']).limit(1).maybeSingle();
      const cols = proposalColumns(p);
      if (dup) cols.flags = [...cols.flags, 'duplicate'];
      const { error } = await supabase.from('filing_items').insert({
        ...r, ...cols, reference: r.extraction.reference || null, org_id: dev.org_id, device_id: dev.id, job_id: job.id,
        owner_user_id: dev.paired_by, status: 'needs_review'
      });
      if (error && error.code !== '23505') throw error;
      if (!error) created += 1;
    }
    await supabase.from('filing_jobs').update({ status: 'completed', found_count: created, completed_at: new Date().toISOString() }).eq('id', job.id);
    res.json({ ok: true, created });
  }));

  app.post('/api/filing/agent/items/:id/move-result', device, handle(async (req, res) => {
    const dev = req.filingDevice;
    const b = req.body || {};
    const outcome = MOVE_OUTCOMES.includes(b.outcome) ? b.outcome : null;
    if (!outcome || !v.UUID.test(String(b.approval_id || ''))) return res.status(400).json({ error: 'invalid_result' });
    const { data: item } = await supabase.from('filing_items').select('id, org_id, status, approval_id, approved_by, stream, source_name, final_filename, destination_key, flags')
      .eq('id', req.params.id).eq('device_id', dev.id).maybeSingle();
    if (!item || item.approval_id !== b.approval_id) return res.status(409).json({ error: 'approval_mismatch' });
    if (item.status !== 'approved') return res.json({ ok: true, replay: true });
    const moved = outcome === 'moved';
    const flags = new Set(item.flags || []);
    if (outcome === 'name_conflict') flags.add('name_conflict');
    if (outcome === 'destination_missing') flags.add('destination_missing');
    const { error } = await supabase.from('filing_items').update({
      status: moved ? 'moved' : 'failed', outcome_code: outcome, moved_at: moved ? new Date().toISOString() : null,
      flags: [...flags], ...(moved ? {} : { approval_id: null, approved_by: null, approved_at: null })
    }).eq('id', item.id).eq('status', 'approved');
    if (error) throw error;
    await audit(supabase, { org_id: item.org_id, item_id: item.id, device_id: dev.id, actor_user_id: item.approved_by, action: 'move',
      stream: item.stream, prior_filename: item.source_name, final_filename: item.final_filename, destination_key: item.destination_key, outcome });
    res.json({ ok: true });
  }));

  // Sync confirmation is reported separately from the local move.
  app.post('/api/filing/agent/items/:id/sync', device, handle(async (req, res) => {
    const { data, error } = await supabase.from('filing_items').update({ status: 'synced', sync_confirmed_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('device_id', req.filingDevice.id).eq('status', 'moved').select('id').maybeSingle();
    if (error) throw error;
    res.json({ ok: Boolean(data) });
  }));
}

module.exports = { registerFilingAgentRoutes, sanitizeReportedItem, sanitizeExtraction, pairingThrottled };
