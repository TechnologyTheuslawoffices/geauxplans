/**
 * Discount drop status, for the checkout countdown.
 *
 * Display only. Whether an order actually gets the drop is decided again inside
 * /api/stripe/create-checkout-session. The response carries `serverNow` so the
 * browser counts down against this clock, not the visitor's own.
 *
 * No database dependency, so it is mounted from both entry points.
 */

const express = require('express');
const { getDropStatus } = require('../services/drops');

const router = express.Router();

router.get('/current', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: getDropStatus() });
});

module.exports = router;
