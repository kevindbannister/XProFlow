const test = require('node:test');
const assert = require('node:assert/strict');
const n = require('../filing/naming');
const v = require('../filing/validation');
const { SEED_TYPES, seedRowsFor } = require('../filing/taxonomy');
const { sanitizeReportedItem } = require('../routes/filingAgent');

const types = seedRowsFor('org-1');
const config = { settings: {}, types, aliases: [{ folder_name: 'Acme Widgets Ltd', aliases: ['Acme'] }], clientFolders: ['Acme Widgets Ltd', 'Bravo LLP'] };

test('seed taxonomy has unique codes, valid rules and a general type per stream', () => {
  const codes = SEED_TYPES.map((t) => t.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const t of SEED_TYPES) {
    assert.ok(n.DATE_RULES.includes(t.date_rule), t.code);
    assert.ok(t.allowed_streams.length > 0, t.code);
  }
  for (const s of n.STREAMS) assert.ok(codes.includes(n.FALLBACK_TYPE[s]));
});

test('client item gets date-first filename and Clients/Client/Year/Area destination', () => {
  const p = n.proposeFiling({
    stream: 'client', sourceName: 'Scan 001.PDF', scanDate: '2026-11-30',
    extraction: { typeCode: 'vat_statement', clientCandidates: ['Acme Widgets Limited'], dates: { issue_date: '2026-11-12', due_date: '2026-12-07' }, reference: 'Q3 2026', confidence: 0.92 }
  }, config);
  assert.equal(p.proposedFilename, '2026-11-12 - Acme Widgets Ltd - VAT statement - Q3 2026.pdf');
  assert.equal(p.destinationKey, 'clients/Acme Widgets Ltd/2026/VAT');
  assert.equal(p.dateSource, 'issue_date');
  assert.deepEqual(p.flags, []);
});

test('issue-date rule never uses due/payment dates; falls back to scan date with flag', () => {
  const r = n.chooseDate('issue_date', { due_date: '2026-01-31', payment_date: '2026-02-01' }, '2026-03-01');
  assert.equal(r.date, '2026-03-01');
  assert.equal(r.source, 'scan_date');
  assert.deepEqual(r.flags, ['scan_date_used']);
  assert.deepEqual(n.chooseDate('issue_date', {}, null).flags, ['missing_date']);
});

test('period rule produces a date range filename', () => {
  const periodType = { ...types.find((t) => t.code === 'ct_statement'), date_rule: 'period' };
  const p = n.proposeFiling({
    stream: 'client', sourceName: 'x.pdf', scanDate: '2026-05-01',
    extraction: { typeCode: 'ct_statement', clientCandidates: ['Acme'], dates: { period_start: '2025-04-01', period_end: '2026-03-31' }, confidence: 0.9 }
  }, { ...config, types: [periodType, ...types] });
  assert.match(p.proposedFilename, /^2025-04-01 to 2026-03-31 - Acme Widgets Ltd - CT statement\.pdf$/);
  assert.equal(p.year, '2026');
});

test('practice stays practice even when it mentions a client', () => {
  const p = n.proposeFiling({
    stream: 'practice', sourceName: 'letter.pdf', scanDate: '2026-02-02',
    extraction: { typeCode: 'vat_statement', clientCandidates: ['Acme'], dates: { issue_date: '2026-02-01' }, confidence: 0.95 }
  }, config);
  assert.equal(p.documentTypeCode, 'practice_correspondence');
  assert.equal(p.linkedClient, 'Acme Widgets Ltd');
  assert.equal(p.clientFolder, null);
  assert.ok(p.destinationKey.startsWith('practice/'));
  assert.ok(p.flags.includes('type_not_allowed_for_stream'));
  assert.ok(p.flags.includes('low_confidence'));
});

test('private only routes to the private root', () => {
  const p = n.proposeFiling({
    stream: 'private', sourceName: 'p.jpg', scanDate: '2026-02-02',
    extraction: { typeCode: 'ct_statement', clientCandidates: ['Acme'], dates: { issue_date: '2026-01-15' }, confidence: 0.99 }
  }, config);
  assert.equal(p.destinationKey, 'private/Personal/2026');
  assert.match(p.proposedFilename, /^2026-01-15 - Personal - Personal record\.jpg$/);
});

test('unmatched client stays in review with no destination', () => {
  const p = n.proposeFiling({ stream: 'client', sourceName: 'a.pdf', scanDate: '2026-01-01',
    extraction: { typeCode: 'vat_refund', clientCandidates: ['Unknown Co'], dates: { issue_date: '2026-01-01' }, confidence: 0.99 } }, config);
  assert.equal(p.destinationKey, null);
  assert.ok(p.flags.includes('client_not_matched'));
  assert.ok(p.flags.includes('low_confidence'));
});

test('filenames and segments are sanitised', () => {
  assert.equal(n.sanitizeSegment('../A/B:C*?  '), 'A B C');
  const name = n.buildFilename({ template: '{date} - {party} - {type} - {ref}', date: '2026-01-01', party: 'A/B', typeLabel: 'T', reference: '', extension: '.PDF' });
  assert.equal(name, '2026-01-01 - A B - T.pdf');
  assert.equal(n.destinationFor({ stream: 'client', clientFolder: '..', area: 'VAT', year: '2026' }), null);
});

test('template validation', () => {
  assert.equal(n.validateTemplate('{date} - {party} - {type}').ok, true);
  assert.equal(n.validateTemplate('{party} - {date}').error, 'template_must_start_with_date');
  assert.equal(n.validateTemplate('{date} - {secret}').error, 'template_unknown_token');
  assert.equal(n.validateTemplate('{date}/x').ok, false);
});

test('approval is explicit and idempotent', () => {
  const id = '6f1c1d5e-1b2a-4c3d-9e8f-0a1b2c3d4e5f';
  const item = { status: 'needs_review', destination_key: 'clients/A/2026/VAT', final_filename: 'x.pdf', flags: [] };
  assert.equal(v.decideApproval(item, 'nope').error, 'approval_id_required');
  assert.equal(v.decideApproval(item, id).action, 'approve');
  assert.equal(v.decideApproval({ ...item, approval_id: id, status: 'approved' }, id).action, 'replay');
  assert.equal(v.decideApproval({ ...item, approval_id: id, status: 'approved' }, '7f1c1d5e-1b2a-4c3d-9e8f-0a1b2c3d4e5f').error, 'already_approved');
  assert.equal(v.decideApproval({ ...item, flags: ['low_confidence'] }, id).error, 'low_confidence_confirmation_required');
  assert.equal(v.decideApproval({ ...item, flags: ['low_confidence'] }, id, { confirmLowConfidence: true }).action, 'approve');
  assert.equal(v.decideApproval({ ...item, flags: ['missing_date'] }, id).error, 'unresolved_flags');
  assert.equal(v.decideApproval({ ...item, status: 'moved' }, id).error, 'not_reviewable');
});

test('pairing codes and tokens', () => {
  const code = v.generatePairingCode();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(v.normalisePairingCode(code.toLowerCase()).length, 8);
  const token = v.generateDeviceToken();
  assert.match(token, /^xpfd_[A-Za-z0-9_-]{43}$/);
  assert.equal(v.hashSecret(token).length, 64);
  assert.equal(v.safeEqualHex(v.hashSecret('a'), v.hashSecret('a')), true);
  assert.equal(v.safeEqualHex(v.hashSecret('a'), v.hashSecret('b')), false);
});

test('agent reports cannot smuggle paths or contents', () => {
  const ok = { stream: 'client', source_name: 'scan.pdf', sha256: 'a'.repeat(64), scan_date: '2026-01-01',
    extraction: { typeCode: 'vat_refund', ocrText: 'SECRET', dates: { issue_date: '2026-01-01', bogus: 'x' }, confidence: 7 } };
  const s = sanitizeReportedItem(ok);
  assert.equal(s.extraction.confidence, 1);
  assert.equal(JSON.stringify(s).includes('SECRET'), false);
  assert.deepEqual(Object.keys(s.extraction.dates), ['issue_date']);
  for (const bad of ['../x.pdf', '/Users/me/x.pdf', 'a/b.pdf', '.hidden.pdf']) {
    assert.equal(sanitizeReportedItem({ ...ok, source_name: bad }), null, bad);
  }
  assert.equal(sanitizeReportedItem({ ...ok, stream: 'other' }), null);
  assert.deepEqual(v.sanitizeRoots([{ key: 'intake_client', path: '/Users/me', configured: true }, { key: 'x' }]),
    [{ key: 'intake_client', label: 'intake_client', configured: true, reachable: false }]);
});

test('type and item edit validation', () => {
  const good = { code: 'my_type', label: 'My type', allowed_streams: ['client'], date_rule: 'issue_date', filename_template: '{date} - {party} - {type}', destination_area: 'Misc' };
  assert.deepEqual(v.validateTypeInput(good).errors, []);
  assert.deepEqual(v.validateTypeInput({ ...good, allowed_streams: ['nope'], date_rule: 'x' }).errors, ['allowed_streams', 'date_rule']);
  assert.deepEqual(v.validateItemEdit({ doc_date: '2026-02-30' }).errors, ['doc_date']);
  assert.deepEqual(v.validateItemEdit({ final_filename: 'no date.pdf' }).errors, ['final_filename']);
});
