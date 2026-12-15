/**
 * Word template manager API (services/docTemplates.js).
 *
 * Staff only: the caller's GeauxPlans sign-in must belong to an email listed in
 * TEMPLATE_ADMIN_EMAILS (comma-separated). Anyone else — signed out, a client, or
 * the list unset — gets the same 404 an unknown route gets, so the manager's
 * existence isn't advertised.
 *
 * Uploads arrive as the raw .docx body (the entry points mount express.raw on
 * this prefix before express.json), with an optional note in the X-Note header.
 */

const express = require('express');
const { supabase } = require('../config/supabase');
const templates = require('../services/docTemplates');

const router = express.Router();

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

router.use(requireTemplateAdmin);

function fail(res, err) {
  const status = err?.status || 500;
  if (status >= 500) console.error('docTemplates route:', err?.message || err);
  res.status(status).json({ success: false, error: err?.message || 'Something went wrong.' });
}

router.get('/', async (req, res) => {
  try {
    res.json({ success: true, data: await templates.listTemplates() });
  } catch (err) {
    fail(res, err);
  }
});

router.get('/:name/versions', async (req, res) => {
  try {
    res.json({ success: true, data: await templates.listVersions(req.params.name) });
  } catch (err) {
    fail(res, err);
  }
});

// :version is a number, "live" or "built-in".
router.get('/:name/file/:version', async (req, res) => {
  try {
    const buffer = await templates.getFile(req.params.name, req.params.version);
    const suffix = req.params.version === 'built-in' ? '' : ` (${req.params.version})`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}${suffix}.docx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    fail(res, err);
  }
});

router.post('/:name/versions', async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ success: false, error: 'Choose a Word file to upload.' });
    }
    let note = '';
    try {
      note = decodeURIComponent(String(req.headers['x-note'] || '')).slice(0, 500);
    } catch {
      note = '';
    }
    const result = await templates.uploadVersion(req.params.name, req.body, { note, by: req.user.email });
    res.status(result.stored ? 201 : 422).json({ success: result.stored, data: result });
  } catch (err) {
    fail(res, err);
  }
});

router.post('/:name/versions/:version/release', async (req, res) => {
  try {
    await templates.releaseVersion(req.params.name, Number(req.params.version), req.user.email);
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

router.post('/:name/use-built-in', async (req, res) => {
  try {
    await templates.useBuiltIn(req.params.name);
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
