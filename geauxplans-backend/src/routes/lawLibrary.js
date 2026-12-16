/**
 * Law library API (services/lawLibrary.js) — staff only (TEMPLATE_ADMIN_EMAILS).
 *
 *   GET  /status               counts, last crawl, recent changes, starting pages
 *   GET  /search?q=            keyword-first search (citations looked up exactly)
 *   GET  /article?citation=    one article in full, as the AI reads it
 *   POST /crawl                crawl now for up to ~4 minutes
 *   POST /roots { url, code }  add a legis.la.gov contents or article page to start from
 *   GET  /peek?url=            what our server sees on a legis.la.gov page, and how it reads it
 *   POST /index-templates      re-index the Word templates and re-link them to the law now
 *   GET  /template-search?q=   keyword search across all template paragraphs
 */

const express = require('express');
const { requireTemplateAdmin } = require('../middleware/templateAdmin');
const lawLibrary = require('../services/lawLibrary');
const templateIndex = require('../services/templateIndex');

const router = express.Router();
router.use(requireTemplateAdmin);

const handle = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    const status = err?.status || 500;
    if (status >= 500) console.error('lawLibrary route:', err?.message || err);
    res.status(status).json({ success: false, error: err?.message || 'Something went wrong.' });
  }
};

router.get('/status', handle(() => lawLibrary.status()));
router.get('/search', handle((req) => lawLibrary.search(String(req.query.q || ''), Math.min(Number(req.query.limit) || 10, 25))));
router.get(
  '/article',
  handle(async (req) => {
    const [a] = await lawLibrary.getArticles([String(req.query.citation || '')]);
    if (!a) {
      const e = new Error('Not in the library yet.');
      e.status = 404;
      throw e;
    }
    return { ...a, forAI: lawLibrary.forAI(a) };
  })
);
router.get('/peek', handle((req) => lawLibrary.peek(String(req.query.url || ''))));
router.post('/index-templates', handle(() => templateIndex.refreshAll({ budgetMs: 240000 })));
router.get('/template-search', handle((req) => templateIndex.search(String(req.query.q || ''), Math.min(Number(req.query.limit) || 10, 25))));
router.post('/crawl', handle(() => lawLibrary.crawl({ budgetMs: 240000 })));
router.post('/roots', handle((req) => lawLibrary.addRoot(String(req.body?.url || ''), String(req.body?.code || 'CC'), req.user.email)));

module.exports = router;
