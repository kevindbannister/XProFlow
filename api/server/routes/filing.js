// Document Filing: member/admin API. Metadata only; see docs/document-filing.md.
const { requireFilingMember } = require('../filing/access');
const { loadConfig, audit, reproposeItem, proposalColumns, DEVICE_COLUMNS } = require('../filing/store');
const { proposeFiling, STREAMS, isIsoDate } = require('../filing/naming');
const v = require('../filing/validation');

const ITEM_COLUMNS = 'id, device_id, job_id, owner_user_id, stream, source_name, source_size, scan_date, document_type_code, client_folder, linked_client, doc_date, doc_date_end, date_source, reference, destination_key, destination_area, proposed_filename, final_filename, confidence, flags, status, approved_by, approved_at, outcome_code, moved_at, sync_confirmed_at, created_at, updated_at';

const fail = (res, status, error, extra) => res.status(status).json({ error, ...(extra || {}) });

function registerFilingRoutes(app, supabase) {
  const member = requireFilingMember(supabase);
  const admin = requireFilingMember(supabase, { admin: true });

  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      console.error('Filing request failed', { request_id: req.requestId, path: req.path, code: error && error.code });
      if (!res.headersSent) fail(res, 500, 'filing_request_failed');
    }
  };

  async function devicesFor(orgId) {
    const { data, error } = await supabase.from('filing_devices').select(DEVICE_COLUMNS).eq('org_id', orgId).neq('status', 'revoked').order('created_at');
    if (error) throw error;
    return (data || []).map((d) => ({ ...d, online: v.isOnline(d) }));
  }

  async function loadItem(req, id) {
    if (!v.UUID.test(String(id))) return null;
    const { data } = await supabase.from('filing_items').select(`${ITEM_COLUMNS}, extraction, approval_id`).eq('id', id).eq('org_id', req.filing.orgId).maybeSingle();
    if (!data) return null;
    if (data.stream === 'private' && data.owner_user_id !== req.filing.userId) return null;
    return data;
  }

  app.get('/api/filing/overview', member, handle(async (req, res) => {
    const { orgId } = req.filing;
    const [config, devices, counts] = await Promise.all([
      loadConfig(supabase, orgId),
      devicesFor(orgId),
      supabase.from('filing_items').select('status').eq('org_id', orgId).in('status', ['needs_review', 'approved', 'failed'])
    ]);
    const tally = {};
    for (const r of counts.data || []) tally[r.status] = (tally[r.status] || 0) + 1;
    const { data: lastJob } = await supabase.from('filing_jobs').select('id, kind, status, error_code, found_count, created_at, completed_at')
      .eq('org_id', orgId).eq('kind', 'check_folders').order('created_at', { ascending: false }).limit(1).maybeSingle();
    res.json({ role: req.filing.role, canEdit: req.filing.isAdmin, ...config, devices, counts: tally, lastJob: lastJob || null });
  }));

  // ---- Settings & taxonomy (owners/admins) ----
  app.put('/api/filing/settings', admin, handle(async (req, res) => {
    const { value, errors } = v.validateSettingsInput(req.body);
    if (errors.length) return fail(res, 400, 'invalid_settings', { fields: errors });
    const { data, error } = await supabase.from('filing_settings')
      .upsert({ org_id: req.filing.orgId, ...value, updated_by: req.filing.userId, updated_at: new Date().toISOString() }, { onConflict: 'org_id' })
      .select('*').single();
    if (error) throw error;
    res.json({ settings: data });
  }));

  app.post('/api/filing/types', admin, handle(async (req, res) => {
    const { value, errors } = v.validateTypeInput(req.body);
    if (errors.length) return fail(res, 400, 'invalid_type', { fields: errors });
    const { data: last } = await supabase.from('filing_document_types').select('sort_order').eq('org_id', req.filing.orgId)
      .order('sort_order', { ascending: false }).limit(1).maybeSingle();
    const { data, error } = await supabase.from('filing_document_types')
      .insert({ ...value, org_id: req.filing.orgId, sort_order: ((last && last.sort_order) || 0) + 10 }).select('*').single();
    if (error && error.code === '23505') return fail(res, 409, 'code_exists');
    if (error) throw error;
    res.status(201).json({ type: data });
  }));

  app.put('/api/filing/types/:id', admin, handle(async (req, res) => {
    const { value, errors } = v.validateTypeInput(req.body || {}, { partial: true });
    delete value.code; // codes are stable identifiers referenced by items
    if (errors.length) return fail(res, 400, 'invalid_type', { fields: errors });
    const { data, error } = await supabase.from('filing_document_types').update(value)
      .eq('id', req.params.id).eq('org_id', req.filing.orgId).select('*').maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 404, 'not_found');
    res.json({ type: data });
  }));

  app.delete('/api/filing/types/:id', admin, handle(async (req, res) => {
    const { error } = await supabase.from('filing_document_types').delete().eq('id', req.params.id).eq('org_id', req.filing.orgId);
    if (error) throw error;
    res.status(204).end();
  }));

  app.post('/api/filing/types/reorder', admin, handle(async (req, res) => {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.filter((id) => v.UUID.test(String(id))) : [];
    if (!ids.length) return fail(res, 400, 'ids_required');
    for (let i = 0; i < ids.length; i += 1) {
      const { error } = await supabase.from('filing_document_types').update({ sort_order: (i + 1) * 10 }).eq('id', ids[i]).eq('org_id', req.filing.orgId);
      if (error) throw error;
    }
    res.json({ ok: true });
  }));

  app.post('/api/filing/client-aliases', admin, handle(async (req, res) => {
    const { value, errors } = v.validateAliasInput(req.body);
    if (errors.length) return fail(res, 400, 'invalid_alias', { fields: errors });
    const { data, error } = await supabase.from('filing_client_aliases').insert({ ...value, org_id: req.filing.orgId }).select('*').single();
    if (error && error.code === '23505') return fail(res, 409, 'folder_exists');
    if (error) throw error;
    res.status(201).json({ alias: data });
  }));

  app.put('/api/filing/client-aliases/:id', admin, handle(async (req, res) => {
    const { value, errors } = v.validateAliasInput(req.body);
    if (errors.length) return fail(res, 400, 'invalid_alias', { fields: errors });
    const { data, error } = await supabase.from('filing_client_aliases').update(value)
      .eq('id', req.params.id).eq('org_id', req.filing.orgId).select('*').maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 404, 'not_found');
    res.json({ alias: data });
  }));

  app.delete('/api/filing/client-aliases/:id', admin, handle(async (req, res) => {
    const { error } = await supabase.from('filing_client_aliases').delete().eq('id', req.params.id).eq('org_id', req.filing.orgId);
    if (error) throw error;
    res.status(204).end();
  }));

  // Preview a filename/destination for a type without saving anything.
  app.post('/api/filing/preview', member, handle(async (req, res) => {
    const b = req.body || {};
    if (!STREAMS.includes(b.stream)) return fail(res, 400, 'invalid_stream');
    const config = await loadConfig(supabase, req.filing.orgId);
    let types = config.types;
    if (b.type) {
      const { value, errors } = v.validateTypeInput(b.type);
      if (errors.length) return fail(res, 400, 'invalid_type', { fields: errors });
      types = [value, ...types.filter((t) => t.code !== value.code)];
    }
    const sample = b.sample || {};
    const proposal = proposeFiling({
      stream: b.stream,
      sourceName: 'scan.pdf',
      scanDate: isIsoDate(sample.scan_date) ? sample.scan_date : new Date().toISOString().slice(0, 10),
      extraction: {
        typeCode: b.type ? b.type.code : b.type_code,
        clientCandidates: sample.client ? [sample.client] : [],
        dates: { issue_date: sample.issue_date, period_start: sample.period_start, period_end: sample.period_end,
          received_date: sample.issue_date, due_date: sample.issue_date, payment_date: sample.issue_date },
        reference: sample.reference,
        confidence: 1
      }
    }, { ...config, types, clientFolders: [], aliases: sample.client ? [{ folder_name: sample.client, aliases: [] }] : [] });
    res.json({ preview: proposal });
  }));

  // ---- Devices (pairing is admin-only; a device belongs to the pairing user) ----
  app.post('/api/filing/devices/pairing-code', admin, handle(async (req, res) => {
    const code = v.generatePairingCode();
    const expires = new Date(Date.now() + v.PAIRING_TTL_MS).toISOString();
    const name = String((req.body && req.body.name) || 'Mac filing agent').slice(0, 60);
    // Drop stale, unused pairing rows for this user.
    await supabase.from('filing_devices').delete().eq('org_id', req.filing.orgId).eq('paired_by', req.filing.userId).eq('status', 'pending');
    const { data, error } = await supabase.from('filing_devices').insert({
      org_id: req.filing.orgId, paired_by: req.filing.userId, name, status: 'pending',
      pairing_code_hash: v.hashSecret(v.normalisePairingCode(code)), pairing_expires_at: expires
    }).select('id').single();
    if (error) throw error;
    await audit(supabase, { org_id: req.filing.orgId, device_id: data.id, actor_user_id: req.filing.userId, action: 'pairing_code_created', outcome: 'ok' });
    res.status(201).json({ code, expires_at: expires, device_id: data.id });
  }));

  app.post('/api/filing/devices/:id/revoke', admin, handle(async (req, res) => {
    const { data, error } = await supabase.from('filing_devices')
      .update({ status: 'revoked', credential_hash: null, pairing_code_hash: null, revoked_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('org_id', req.filing.orgId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 404, 'not_found');
    await supabase.from('filing_jobs').update({ status: 'cancelled' }).eq('device_id', data.id).in('status', ['queued', 'claimed']);
    await audit(supabase, { org_id: req.filing.orgId, device_id: data.id, actor_user_id: req.filing.userId, action: 'device_revoked', outcome: 'ok' });
    res.json({ ok: true });
  }));

  // ---- Manual check ----
  app.post('/api/filing/jobs/check', member, handle(async (req, res) => {
    const devices = (await devicesFor(req.filing.orgId)).filter((d) => d.status === 'active');
    const device = devices.find((d) => d.id === (req.body && req.body.device_id)) || devices.find((d) => d.online) || devices[0];
    if (!device) return fail(res, 409, 'no_paired_agent');
    if (!device.online) return fail(res, 409, 'agent_offline');
    const { data: open } = await supabase.from('filing_jobs').select('id, status').eq('device_id', device.id)
      .eq('kind', 'check_folders').in('status', ['queued', 'claimed']).limit(1).maybeSingle();
    if (open) return res.json({ job: open, reused: true });
    const { data, error } = await supabase.from('filing_jobs').insert({
      org_id: req.filing.orgId, device_id: device.id, kind: 'check_folders', mode: 'manual', requested_by: req.filing.userId
    }).select('id, status, created_at').single();
    if (error) throw error;
    res.status(201).json({ job: data });
  }));

  // ---- Review queue ----
  app.get('/api/filing/items', member, handle(async (req, res) => {
    const status = String(req.query.status || 'open');
    let q = supabase.from('filing_items').select(ITEM_COLUMNS).eq('org_id', req.filing.orgId)
      .or(`stream.neq.private,owner_user_id.eq.${req.filing.userId}`)
      .order('created_at', { ascending: false }).limit(200);
    if (status === 'open') q = q.in('status', ['needs_review', 'approved', 'failed']);
    else if (v.ITEM_STATUSES.includes(status)) q = q.eq('status', status);
    else if (status !== 'all') return fail(res, 400, 'invalid_status');
    const { data, error } = await q;
    if (error) throw error;
    res.json({ items: data || [] });
  }));

  app.patch('/api/filing/items/:id', member, handle(async (req, res) => {
    const item = await loadItem(req, req.params.id);
    if (!item) return fail(res, 404, 'not_found');
    if (!['needs_review', 'failed'].includes(item.status)) return fail(res, 409, 'not_editable');
    const { value, errors } = v.validateItemEdit(req.body);
    if (errors.length) return fail(res, 400, 'invalid_edit', { fields: errors });
    const config = await loadConfig(supabase, req.filing.orgId);
    const { data: device } = await supabase.from('filing_devices').select('client_folders').eq('id', item.device_id).maybeSingle();
    const p = reproposeItem(item, config, (device && device.client_folders) || [], value);
    const cols = proposalColumns(p);
    if (value.doc_date !== undefined) cols.date_source = 'user';
    if (value.reference !== undefined) cols.reference = value.reference;
    if (value.final_filename) {
      const ext = (/\.[a-z0-9]{1,8}$/i.exec(item.source_name) || [''])[0].toLowerCase();
      cols.final_filename = value.final_filename.toLowerCase().endsWith(ext) ? value.final_filename : `${value.final_filename}${ext}`;
    }
    cols.flags = cols.flags.filter((f) => f !== 'duplicate').concat((item.flags || []).filter((f) => f === 'duplicate'));
    const { data, error } = await supabase.from('filing_items').update({ ...cols, status: 'needs_review', outcome_code: null })
      .eq('id', item.id).eq('org_id', req.filing.orgId).in('status', ['needs_review', 'failed']).select(ITEM_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 409, 'not_editable');
    await audit(supabase, { org_id: req.filing.orgId, item_id: item.id, actor_user_id: req.filing.userId, action: 'item_edited',
      stream: item.stream, prior_filename: item.final_filename, final_filename: data.final_filename, destination_key: data.destination_key, outcome: 'ok' });
    res.json({ item: data });
  }));

  app.post('/api/filing/items/:id/approve', member, handle(async (req, res) => {
    const item = await loadItem(req, req.params.id);
    if (!item) return fail(res, 404, 'not_found');
    const approvalId = req.body && req.body.approval_id;
    const decision = v.decideApproval(item, approvalId, { confirmLowConfidence: req.body && req.body.confirm_low_confidence === true });
    if (decision.action === 'replay') return res.json({ item: { ...item, extraction: undefined, approval_id: undefined }, replay: true });
    if (decision.action === 'reject') return fail(res, 409, decision.error);
    const { data, error } = await supabase.from('filing_items')
      .update({ status: 'approved', approval_id: approvalId, approved_by: req.filing.userId, approved_at: new Date().toISOString(), outcome_code: null })
      .eq('id', item.id).eq('org_id', req.filing.orgId).is('approval_id', null).in('status', ['needs_review', 'failed'])
      .select(ITEM_COLUMNS).maybeSingle();
    if (error && error.code === '23505') return fail(res, 409, 'approval_id_reused');
    if (error) throw error;
    if (!data) return fail(res, 409, 'already_approved');
    await audit(supabase, { org_id: req.filing.orgId, item_id: item.id, device_id: item.device_id, actor_user_id: req.filing.userId,
      action: 'approved', stream: item.stream, prior_filename: item.source_name, final_filename: data.final_filename,
      destination_key: data.destination_key, outcome: 'queued_for_move' });
    res.json({ item: data });
  }));

  app.post('/api/filing/items/:id/skip', member, handle(async (req, res) => {
    const item = await loadItem(req, req.params.id);
    if (!item) return fail(res, 404, 'not_found');
    const { data, error } = await supabase.from('filing_items').update({ status: 'skipped' })
      .eq('id', item.id).eq('org_id', req.filing.orgId).in('status', ['needs_review', 'failed']).select(ITEM_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) return fail(res, 409, 'not_skippable');
    await audit(supabase, { org_id: req.filing.orgId, item_id: item.id, actor_user_id: req.filing.userId, action: 'skipped',
      stream: item.stream, prior_filename: item.source_name, outcome: 'skipped' });
    res.json({ item: data });
  }));

  // Retry: a failed approval goes back to review with a fresh proposal; the
  // user must approve again (with a new approval_id) before another move.
  app.post('/api/filing/items/:id/retry', member, handle(async (req, res) => {
    const item = await loadItem(req, req.params.id);
    if (!item) return fail(res, 404, 'not_found');
    if (!['failed', 'needs_review'].includes(item.status)) return fail(res, 409, 'not_retryable');
    const config = await loadConfig(supabase, req.filing.orgId);
    const { data: device } = await supabase.from('filing_devices').select('client_folders').eq('id', item.device_id).maybeSingle();
    const cols = proposalColumns(reproposeItem(item, config, (device && device.client_folders) || []));
    const { data, error } = await supabase.from('filing_items')
      .update({ ...cols, status: 'needs_review', approval_id: null, approved_by: null, approved_at: null, outcome_code: null })
      .eq('id', item.id).eq('org_id', req.filing.orgId).select(ITEM_COLUMNS).maybeSingle();
    if (error) throw error;
    await audit(supabase, { org_id: req.filing.orgId, item_id: item.id, actor_user_id: req.filing.userId, action: 'retry',
      stream: item.stream, prior_filename: item.final_filename, final_filename: data && data.final_filename, outcome: 'needs_review' });
    res.json({ item: data });
  }));

  // Ask the paired Mac to open the source file locally (the browser cannot).
  app.post('/api/filing/items/:id/open-source', member, handle(async (req, res) => {
    const item = await loadItem(req, req.params.id);
    if (!item) return fail(res, 404, 'not_found');
    if (item.status === 'moved' || item.status === 'synced') return fail(res, 409, 'already_filed');
    const { data, error } = await supabase.from('filing_jobs').insert({
      org_id: req.filing.orgId, device_id: item.device_id, kind: 'open_source', mode: 'manual', item_id: item.id, requested_by: req.filing.userId
    }).select('id, status').single();
    if (error) throw error;
    res.status(201).json({ job: data });
  }));

  app.get('/api/filing/audit', admin, handle(async (req, res) => {
    const { data, error } = await supabase.from('filing_audit_events')
      .select('id, item_id, device_id, actor_user_id, action, stream, prior_filename, final_filename, destination_key, outcome, created_at')
      .eq('org_id', req.filing.orgId).or(`stream.is.null,stream.neq.private,actor_user_id.eq.${req.filing.userId}`)
      .order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    res.json({ events: data || [] });
  }));
}

module.exports = { registerFilingRoutes, ITEM_COLUMNS };
