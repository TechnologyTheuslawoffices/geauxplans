/**
 * Staff-only gate for the template manager and the Interview Designer.
 *
 * The caller's GeauxPlans sign-in must belong to an email listed in
 * TEMPLATE_ADMIN_EMAILS (comma-separated). Anyone else — signed out, a client, or
 * the list unset — gets the same 404 an unknown route gets, so the tools'
 * existence isn't advertised.
 */

const { supabase } = require('../config/supabase');

function adminEmails() {
  return (process.env.TEMPLATE_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function notFound(res) {
  return res.status(404).json({ success: false, error: 'Not found' });
}

async function requireTemplateAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const allowed = adminEmails();
  if (!supabase || !allowed.length || !header.startsWith('Bearer ')) return notFound(res);
  try {
    const { data, error } = await supabase.auth.getUser(header.slice(7));
    const email = data?.user?.email?.toLowerCase();
    if (error || !email || !allowed.includes(email)) return notFound(res);
    req.user = { id: data.user.id, email };
    next();
  } catch {
    return notFound(res);
  }
}

module.exports = { requireTemplateAdmin, adminEmails };
