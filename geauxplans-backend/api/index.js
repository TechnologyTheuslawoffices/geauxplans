/**
 * Vercel Serverless Entry Point
 * This file is specifically for Vercel deployment
 * It only loads Supabase routes - no SQLite dependencies
 *
 * ⚠️ This is a second copy of the app defined in ../src/server.js, and it is the
 * one production actually serves — vercel.json routes every request here. A
 * route added to server.js alone is invisible in production, which is how the
 * SOS name check stayed 404 while looking mounted. Add routes to BOTH files
 * until the two entry points are merged.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const express = require('express');
const cors = require('cors');

const app = express();

// Middleware - CORS
const allowedOrigins = [
  'http://localhost:3000',
  'https://geauxplans.com',
  'https://www.geauxplans.com',
  'https://geauxplans-react-geaux-ventures.vercel.app',
  'https://geauxplans-react-geaux-counsel.vercel.app',
  /\.vercel\.app$/,  // Allow all vercel.app subdomains
  process.env.FRONTEND_URL
].filter(Boolean);

app.use(cors({
  origin: function(origin, callback) {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);

    // Check exact match or regex match
    const isAllowed = allowedOrigins.some(allowed => {
      if (allowed instanceof RegExp) {
        return allowed.test(origin);
      }
      return allowed === origin;
    });

    if (isAllowed) {
      return callback(null, true);
    }
    console.log('CORS blocked origin:', origin);
    return callback(null, false);
  },
  credentials: true,
}));

// Stripe webhook needs raw body - must be before express.json()
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));

// Word template uploads arrive as the raw .docx body — before express.json, like the webhook.
app.use('/api/doc-templates', express.raw({
  type: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'],
  limit: '4mb',
}));

// The Interview Designer saves the whole interview (a few hundred KB) at once.
app.use('/api/interview-designer', express.json({ limit: '4mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: 'supabase',
    environment: 'vercel'
  });
});

// Load Supabase routes only - no SQLite
const submissionsRoutes = require('../src/routes/submissions-supabase');
app.use('/api/submissions', submissionsRoutes);
console.log('Loaded Supabase submissions routes');

// Server-persisted cart — Supabase-only, so it loads here as well as in
// src/server.js. (This entry point is what production actually serves.)
const cartRoutes = require('../src/routes/cart-supabase');
app.use('/api/cart', cartRoutes);
console.log('Loaded cart routes');

// Business sets (My Companies) — Supabase-only; mounted in src/server.js too.
const businessPlanRoutes = require('../src/routes/businessPlans');
app.use('/api/business-plans', businessPlanRoutes);
console.log('Loaded business-plan routes');

// Public lead capture — Supabase + Keap only, no SQLite.
const leadsRoutes = require('../src/routes/leads');
app.use('/api/leads', leadsRoutes);
console.log('Loaded leads routes');

// Mount Stripe routes — uses Supabase for subscriptions and guards SQLite
// access via `if (db)` checks, so it's safe in the serverless environment.
try {
  const stripeRoutes = require('../src/routes/stripe');
  app.use('/api/stripe', stripeRoutes);
  console.log('Loaded Stripe routes');
} catch (e) {
  console.warn('Stripe routes failed to load:', e.message);
}

// Louisiana SOS name availability. No database dependency, which is the whole
// reason it lives in its own router — the rest of /api/business is in
// routes/business.js, which requires sql.js and cannot load here.
const businessPublicRoutes = require('../src/routes/businessPublic');
app.use('/api/business', businessPublicRoutes);
console.log('Loaded public business routes');

// Coupon validation. Supabase-only, so it loads in both entry points.
const couponRoutes = require('../src/routes/coupons');
app.use('/api/coupons', couponRoutes);
console.log('Loaded coupon routes');

// Discount drop countdown. No database dependency, so it loads in both entry points.
const dropRoutes = require('../src/routes/drops');
app.use('/api/drops', dropRoutes);
console.log('Loaded drop routes');

// Live will preview for the free Fill Now tool. Drafted in-process, no database.
const docPreviewRoutes = require('../src/routes/docPreview');
app.use('/api/doc-preview', docPreviewRoutes);
console.log('Loaded will preview routes');

// Referral codes (GeauxCounsel member referrals). Supabase-only.
const referralRoutes = require('../src/routes/referrals');
app.use('/api/referrals', referralRoutes);
console.log('Loaded referral routes');

// AI Attorney conversational intake. Supabase auth + Anthropic only, no SQLite,
// so it loads in both entry points.
const aiAttorneyRoutes = require('../src/routes/aiAttorney');
app.use('/api/ai-attorney', aiAttorneyRoutes);
console.log('Loaded AI attorney routes');

// GeauxPilot site-wide help assistant. Optional Supabase auth + Anthropic only,
// no SQLite, so it loads in both entry points.
const aiAssistantRoutes = require('../src/routes/aiAssistant');
app.use('/api/ai-assistant', aiAssistantRoutes);
console.log('Loaded AI assistant routes');

// Word template manager (staff only, TEMPLATE_ADMIN_EMAILS). Supabase-only, so it
// loads in both entry points.
const docTemplateRoutes = require('../src/routes/docTemplates');
app.use('/api/doc-templates', docTemplateRoutes);
console.log('Loaded template manager routes');

// Interview Designer (staff) and the live interview the client form loads.
const interviewDesignerRoutes = require('../src/routes/interviewDesigner');
app.use('/api/interview-designer', interviewDesignerRoutes.designer);
app.use('/api/interview', interviewDesignerRoutes.live);
console.log('Loaded interview designer routes');

// Louisiana law library (staff).
const lawLibraryRoutes = require('../src/routes/lawLibrary');
app.use('/api/law-library', lawLibraryRoutes);
console.log('Loaded law library routes');

// Nurture emails: staff page API + public unsubscribe (services/drip).
const dripRoutes = require('../src/routes/drip');
app.use('/api/drip', dripRoutes);
console.log('Loaded drip routes');

// Scheduled jobs (Vercel Cron, CRON_SECRET). Supabase-only.
const cronRoutes = require('../src/routes/cron');
app.use('/api/cron', cronRoutes);
console.log('Loaded cron routes');

// Note: Knackly routes are not loaded on Vercel. Documents are drafted by the
// engine named in DOC_ENGINE, which defaults to the in-process local drafter.
console.log(`Vercel mode: document engine = ${process.env.DOC_ENGINE || 'local'}`);

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err.stack);
  res.status(500).json({
    success: false,
    error: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error',
  });
});

// 404 handler
app.use((req, res) => {
  console.log('404 Not Found:', req.method, req.path);
  res.status(404).json({
    success: false,
    error: `Endpoint not found: ${req.method} ${req.path}`,
  });
});

module.exports = app;
