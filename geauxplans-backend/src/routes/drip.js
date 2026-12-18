/**
 * /api/drip — nurture emails (services/drip/engine.js).
 *
 * Public:
 *   POST /unsubscribe?t=<token>   the Unsubscribe page's button, and the
 *                                 one-click List-Unsubscribe header (RFC 8058)
 *
 * Staff only (TEMPLATE_ADMIN_EMAILS), for /admin/email-drips:
 *   GET  /status                  sending mode, setup checks, sequence counts, recent sends
 *   GET  /contact?email=          one contact's events, enrollments and sends
 *   GET  /preview/:template       rendered email
 *   POST /test                    { template } sends it to the signed-in staff address
 *   POST /run                     send due steps now (what the cron does)
 *   POST /contact/unsubscribe     { email }
 *   POST /contact/resubscribe     { email }
 */

const express = require('express');
const engine = require('../services/drip/engine');
const { TEMPLATES } = require('../services/drip/templates');
const { requireTemplateAdmin } = require('../middleware/templateAdmin');

const router = express.Router();

// Mail providers post the one-click unsubscribe as a form body; the token is in
// the query string either way.
router.post('/unsubscribe', async (req, res) => {
  try {
    const result = await engine.unsubscribe(String(req.query.t || ''));
    if (!result.ok) return res.status(404).json({ success: false, error: 'This unsubscribe link is not valid.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Unsubscribe failed:', err.message);
    res.status(500).json({ success: false, error: 'Something went wrong. Please call us at (855) 213-6300.' });
  }
});

router.use(requireTemplateAdmin);

const wrap = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    console.error(`Drip ${req.path} failed:`, err.message);
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
};

const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });

router.get('/status', wrap(() => engine.status()));

router.get('/contact', wrap((req) => {
  if (!req.query.email) throw badRequest('Enter an email address');
  return engine.contactDetail(String(req.query.email));
}));

router.get('/preview/:template', wrap((req) => {
  if (!TEMPLATES[req.params.template]) throw badRequest('Unknown email');
  return engine.preview(req.params.template);
}));

router.post('/test', wrap(async (req) => {
  if (!TEMPLATES[req.body.template]) throw badRequest('Unknown email');
  const result = await engine.sendTest(req.body.template, req.user.email);
  if (!result.ok) throw badRequest(result.error);
  return { sentTo: req.user.email };
}));

router.post('/run', wrap(() => engine.runDue({ budgetMs: 50000 })));

router.post('/contact/unsubscribe', wrap(async (req) => {
  if (!req.body.email) throw badRequest('Enter an email address');
  await engine.unsubscribeEmail(req.body.email);
  return engine.contactDetail(req.body.email);
}));

router.post('/contact/resubscribe', wrap(async (req) => {
  if (!req.body.email) throw badRequest('Enter an email address');
  await engine.resubscribeEmail(req.body.email);
  return engine.contactDetail(req.body.email);
}));

module.exports = router;
