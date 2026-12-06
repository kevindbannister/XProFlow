// Request guards for document filing: authenticated firm members and paired devices.
const { requireUser } = require('../auth/supabaseAuth');
const { hashSecret } = require('./validation');

const ADMIN_ROLES = ['owner', 'admin'];

// Loads the caller's active membership. Every filing request re-validates the
// user and organisation; nothing is trusted from the request body.
function requireFilingMember(supabase, { admin = false } = {}) {
  return async (req, res, next) => {
    const user = await requireUser(req, res, supabase);
    if (!user) return;
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('org_id, role, is_active')
      .eq('user_id', user.id)
      .maybeSingle();
    const role = String((profile && profile.role) || '').toLowerCase();
    if (error || !profile || !profile.org_id || profile.is_active === false) {
      return res.status(403).json({ error: 'forbidden' });
    }
    if (admin && !ADMIN_ROLES.includes(role)) {
      return res.status(403).json({ error: 'insufficient_permissions' });
    }
    req.user = user;
    req.filing = { orgId: profile.org_id, role, userId: user.id, isAdmin: ADMIN_ROLES.includes(role) };
    return next();
  };
}

// Device bearer token: only its SHA-256 hash is stored server-side.
function requireFilingDevice(supabase) {
  return async (req, res, next) => {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer xpfd_') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'unauthorized' });
    const { data: device, error } = await supabase
      .from('filing_devices')
      .select('id, org_id, status, paired_by, name')
      .eq('credential_hash', hashSecret(token))
      .maybeSingle();
    if (error || !device || device.status !== 'active') return res.status(401).json({ error: 'unauthorized' });
    const { data: owner } = await supabase
      .from('profiles')
      .select('org_id, is_active')
      .eq('user_id', device.paired_by)
      .maybeSingle();
    // A device stops working when its pairing user leaves or changes firm.
    if (!owner || owner.is_active === false || owner.org_id !== device.org_id) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    req.filingDevice = device;
    return next();
  };
}

module.exports = { ADMIN_ROLES, requireFilingMember, requireFilingDevice };
