/**
 * Live document preview for the Fill Now tools (/fill-now/*).
 *
 * Public and unauthenticated: the visitor has no account yet. The response is
 * already paywalled by services/docPreview.js (locked pages, hidden wording),
 * so nothing here can hand out a usable document.
 *
 * No database dependency, so it is mounted from both entry points.
 */

const express = require('express');
const { buildDocPreview } = require('../services/docPreview');

const router = express.Router();

router.post('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await buildDocPreview(req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, error: error.message });
    console.error('docPreview: draft failed:', error.message);
    res.status(500).json({ success: false, error: 'We couldn’t draft your preview. Please try again.' });
  }
});

module.exports = router;
