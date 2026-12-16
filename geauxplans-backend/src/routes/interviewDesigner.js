/**
 * Interview Designer API (services/interviewVersions.js).
 *
 * /api/interview-designer — staff only (TEMPLATE_ADMIN_EMAILS, middleware/templateAdmin.js):
 *   GET  /catalog            catalog properties, who fills them per plan, rule names
 *   GET  /versions           version history
 *   GET  /versions/:id       one version with its content
 *   POST /versions           save a draft  { content, note }
 *   POST /versions/:id/release   make a version live
 *   POST /built-in           go back to the lists shipped with the app
 *   POST /assist             AI assistant: proposed edits to a page { message, pageKey, page, selected, plans, history }
 *
 * /api/interview/live — public: the live interview the client form loads, or null.
 */

const express = require('express');
const { requireTemplateAdmin } = require('../middleware/templateAdmin');
const versions = require('../services/interviewVersions');
const interviewMap = require('../services/interviewMap');
const assistant = require('../services/interviewAssistant');

function fail(res, err) {
  const status = err?.status || 500;
  if (status >= 500) console.error('interviewDesigner route:', err?.message || err);
  res.status(status).json({ success: false, error: err?.message || 'Something went wrong.' });
}

const designer = express.Router();
designer.use(requireTemplateAdmin);

designer.get('/catalog', (req, res) => {
  try {
    res.json({ success: true, data: interviewMap.designerCatalog() });
  } catch (err) {
    fail(res, err);
  }
});

designer.get('/versions', async (req, res) => {
  try {
    res.json({ success: true, data: await versions.listVersions() });
  } catch (err) {
    fail(res, err);
  }
});

designer.get('/versions/:id', async (req, res) => {
  try {
    res.json({ success: true, data: await versions.getVersion(req.params.id) });
  } catch (err) {
    fail(res, err);
  }
});

designer.post('/versions', async (req, res) => {
  try {
    const { content, note } = req.body || {};
    res.json({ success: true, data: await versions.saveDraft(content, note, req.user.email) });
  } catch (err) {
    fail(res, err);
  }
});

designer.post('/versions/:id/release', async (req, res) => {
  try {
    res.json({ success: true, data: await versions.release(req.params.id, req.user.email) });
  } catch (err) {
    fail(res, err);
  }
});

designer.post('/built-in', async (req, res) => {
  try {
    await versions.useBuiltIn();
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

designer.post('/assist', async (req, res) => {
  try {
    res.json({ success: true, data: await assistant.assist(req.body || {}) });
  } catch (err) {
    fail(res, err);
  }
});

const live = express.Router();
live.get('/live', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ success: true, data: await versions.getLive() });
  } catch (err) {
    // The client falls back to the built-in lists; never block the interview.
    console.error('interview live:', err?.message || err);
    res.json({ success: true, data: null });
  }
});

module.exports = { designer, live };
