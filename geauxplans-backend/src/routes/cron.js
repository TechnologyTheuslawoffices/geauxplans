/**
 * Scheduled jobs, called by Vercel Cron (vercel.json "crons").
 *
 * Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else gets a 404.
 * Without CRON_SECRET set, the jobs never run.
 */

const express = require('express');
const lawWatch = require('../services/lawWatch');
const lawLibrary = require('../services/lawLibrary');
const templateIndex = require('../services/templateIndex');
const drip = require('../services/drip/engine');

const router = express.Router();

router.use((req, res, next) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(404).json({ success: false, error: 'Not found' });
  }
  next();
});

// Daily: fetch the Louisiana laws the client templates rely on and have AI
// review any template whose laws (or file) changed. Proposals only; nothing
// changes for clients until someone approves them in the template manager.
router.get('/law-watch', async (req, res) => {
  try {
    const summary = await lawWatch.runDailyCheck({ budgetMs: 240000 });
    console.log('Law watch:', JSON.stringify(summary));
    res.json({ success: true, data: summary });
  } catch (err) {
    console.error('Law watch failed:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Daily, before the law check: refresh the law library from legis.la.gov
// (services/lawLibrary.js). Each run crawls for a few minutes and carries on
// where the last one stopped; the law check then reads the fresh text.
router.get('/law-library', async (req, res) => {
  try {
    const summary = await lawLibrary.crawl({ budgetMs: 190000 });
    console.log('Law library:', JSON.stringify(summary));
    // Then re-index changed templates and re-link every paragraph to the law.
    const index = await templateIndex.refreshAll({ budgetMs: 70000 }).catch((e) => ({ error: e.message }));
    console.log('Template index:', JSON.stringify(index));
    res.json({ success: true, data: { ...summary, templateIndex: index } });
  } catch (err) {
    console.error('Law library failed:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Every 15 minutes: send the nurture emails that are due (services/drip/engine.js).
router.get('/drip', async (req, res) => {
  try {
    const summary = await drip.runDue({ budgetMs: 50000 });
    if (summary.due) console.log('Drip:', JSON.stringify(summary));
    res.json({ success: true, data: summary });
  } catch (err) {
    console.error('Drip run failed:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
