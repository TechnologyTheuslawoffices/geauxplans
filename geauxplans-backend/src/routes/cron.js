/**
 * Scheduled jobs, called by Vercel Cron (vercel.json "crons").
 *
 * Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else gets a 404.
 * Without CRON_SECRET set, the jobs never run.
 */

const express = require('express');
const lawWatch = require('../services/lawWatch');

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

module.exports = router;
