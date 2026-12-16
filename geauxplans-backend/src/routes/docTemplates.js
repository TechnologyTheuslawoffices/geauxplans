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
const lawWatch = require('../services/lawWatch');
const interviewMap = require('../services/interviewMap');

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
    const [list, summary] = await Promise.all([templates.listTemplates(), lawWatch.listSummary()]);
    res.json({
      success: true,
      data: list.map((t) => {
        const s = summary[t.name];
        return { ...t, lawWatched: !!s?.watched, lawEdits: s ? { ai: s.ai, human: s.human, accepted: s.accepted } : null };
      }),
    });
  } catch (err) {
    fail(res, err);
  }
});

// ─── Template editor + AI drafter (services/lawWatch.js) ──────────────────────
// Registered before the /:name routes so "law" is never read as a template name.

const ok = (res, data) => res.json({ success: true, data });
const handle = (fn) => async (req, res) => {
  try {
    ok(res, await fn(req));
  } catch (err) {
    fail(res, err);
  }
};

/** Who may approve and manage laws: an @theuslawoffices.com account. Others review and accept. */
router.get('/law/me', (req, res) => ok(res, { email: req.user.email, canApprove: lawWatch.isApprover(req.user.email) }));

router.get('/law/sources', handle(() => lawWatch.listSources()));

// Which interview question fills which field, for every template (live files),
// in a shape GeauxCounsel can import (services/interviewMap.js).
router.get('/interview-map', async (req, res) => {
  try {
    const released = await templates.loadReleased();
    const list = templates.getLibrary().templates.map((t) => ({
      name: t.name,
      title: t.title,
      plans: t.plans,
      names: templates.fieldNames(released.get(t.name) || templates.builtInFile(t.name)),
    }));
    res.setHeader('Content-Disposition', 'attachment; filename="geauxplans-interview-map.json"');
    res.setHeader('Cache-Control', 'no-store');
    res.json(interviewMap.exportMap(list));
  } catch (err) {
    fail(res, err);
  }
});

// Run the law check now, for every template or one (approvers only; it spends AI credits).
router.post(
  '/law/run',
  handle((req) => {
    if (!lawWatch.isApprover(req.user.email)) throw Object.assign(new Error('Only approvers can run the check.'), { status: 403 });
    return lawWatch.runDailyCheck({ budgetMs: 240000, only: req.body?.template || null });
  })
);

router.post('/law/sources/:citation/url', handle((req) => lawWatch.setLawUrl(req.params.citation, req.body?.url, req.user.email)));

router.post('/law/edits/:id/prompt', handle((req) => lawWatch.promptEdit({ editId: req.params.id, instruction: req.body?.instruction, by: req.user.email })));

router.post('/law/edits/:id/decision', handle((req) => lawWatch.decideEdit(req.params.id, req.body?.decision, req.user.email)));

router.get('/:name/editor', handle((req) => lawWatch.editorView(req.params.name)));

router.post(
  '/:name/chat',
  handle((req) => lawWatch.chat({ name: req.params.name, message: req.body?.message, focus: req.body?.focus, by: req.user.email }))
);

router.post('/:name/chat/clear', handle((req) => lawWatch.clearChat(req.params.name)));

router.post('/:name/laws', handle((req) => lawWatch.addLaw(req.params.name, req.body?.citation, req.user.email)));

router.post('/:name/laws/remove', handle((req) => lawWatch.removeLaw(req.params.name, req.body?.citation, req.user.email)));

// ?a=&b= : a version number, "live" or "built-in".
router.get('/:name/compare', handle((req) => lawWatch.compareVersions(req.params.name, req.query.a, req.query.b)));

router.post('/:name/approve', async (req, res) => {
  try {
    const result = await lawWatch.approveTemplate(req.params.name, req.user.email);
    res.status(result.released ? 200 : 422).json({ success: result.released, data: result });
  } catch (err) {
    fail(res, err);
  }
});

// The live template with the proposed changes as Word tracked changes and comments.
// ?include=accepted for accepted changes only; otherwise everything not rejected.
router.get('/:name/redline', async (req, res) => {
  try {
    const buffer = await lawWatch.redlineFile(req.params.name, { include: req.query.include });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name} (proposed changes).docx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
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
