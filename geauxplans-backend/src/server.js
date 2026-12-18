/**
 * GeauxPlans Backend Server
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const express = require('express');
const cors = require('cors');

// Check if we're using Supabase (for Vercel) or SQLite (local)
const USE_SUPABASE = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
console.log(`Database mode: ${USE_SUPABASE ? 'Supabase (cloud)' : 'SQLite (local)'}`);

const app = express();
const PORT = process.env.PORT || 5000;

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
    database: USE_SUPABASE ? 'supabase' : 'sqlite'
  });
});

// Import and set up routes synchronously for Vercel compatibility
if (USE_SUPABASE) {
  // Supabase mode - use Supabase routes only
  // DO NOT require any SQLite-dependent routes - they will crash Vercel
  const submissionsRoutes = require('./routes/submissions-supabase');
  app.use('/api/submissions', submissionsRoutes);
  const cartRoutes = require('./routes/cart-supabase');
  app.use('/api/cart', cartRoutes);
  // Business sets live in poa_submissions too, so this is Supabase-only.
  const businessPlanRoutes = require('./routes/businessPlans');
  app.use('/api/business-plans', businessPlanRoutes);
  console.log('Loaded Supabase submissions + cart + business-plan routes');
} else {
  // SQLite mode - use all routes (local development only)
  // This block is ignored by Vercel when SUPABASE env vars are set
  loadSqliteRoutes();
}

// Helper to load SQLite routes - only called in non-Supabase mode
function loadSqliteRoutes() {
  const { initializeDatabase } = require('./config/database');

  // Initialize database synchronously for route loading
  initializeDatabase().then(() => {
    console.log('Database initialized');
  }).catch(err => {
    console.error('Database init error:', err);
  });

  const authRoutes = require('./routes/auth');
  const userRoutes = require('./routes/user');
  const estatePlanRoutes = require('./routes/estatePlans');
  const orderRoutes = require('./routes/orders');
  const cartRoutes = require('./routes/cart');
  const businessRoutes = require('./routes/business');
  const submissionsRoutes = require('./routes/submissions');

  app.use('/api/auth', authRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/estate-plans', estatePlanRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/cart', cartRoutes);
  app.use('/api/business', businessRoutes);
  app.use('/api/submissions', submissionsRoutes);
}

// These routes work in both modes
const knacklyRoutes = require('./routes/knackly');
const stripeRoutes = require('./routes/stripe');
const leadsRoutes = require('./routes/leads');
const businessPublicRoutes = require('./routes/businessPublic');
const couponRoutes = require('./routes/coupons');
const dropRoutes = require('./routes/drops');
const docPreviewRoutes = require('./routes/docPreview');
const referralRoutes = require('./routes/referrals');
const aiAttorneyRoutes = require('./routes/aiAttorney');
const aiAssistantRoutes = require('./routes/aiAssistant');
app.use('/api/knackly', knacklyRoutes);
app.use('/api/stripe', stripeRoutes);
app.use('/api/leads', leadsRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/drops', dropRoutes);
app.use('/api/doc-preview', docPreviewRoutes);
app.use('/api/referrals', referralRoutes);
app.use('/api/ai-attorney', aiAttorneyRoutes);
app.use('/api/ai-assistant', aiAssistantRoutes);
// Word template manager (staff only). Supabase-only.
const docTemplateRoutes = require('./routes/docTemplates');
app.use('/api/doc-templates', docTemplateRoutes);
// Interview Designer (staff) and the live interview the client form loads.
const interviewDesignerRoutes = require('./routes/interviewDesigner');
app.use('/api/interview-designer', interviewDesignerRoutes.designer);
app.use('/api/interview', interviewDesignerRoutes.live);
// Louisiana law library (staff).
const lawLibraryRoutes = require('./routes/lawLibrary');
app.use('/api/law-library', lawLibraryRoutes);
// Scheduled jobs (Vercel Cron, CRON_SECRET). Supabase-only.
const dripRoutes = require('./routes/drip');
app.use('/api/drip', dripRoutes);

const cronRoutes = require('./routes/cron');
app.use('/api/cron', cronRoutes);

// The DB-free half of /api/business. In SQLite mode the full router above is
// already mounted on this prefix and matches first for the paths it defines;
// Express falls through to this one for the rest. In Supabase mode this is the
// only /api/business there is, which is the point — the LLC purchase funnel
// opens with the SOS name check and it was 404ing in production.
app.use('/api/business', businessPublicRoutes);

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

// Only start listening in non-Vercel environment
if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`🚀 GeauxPlans Backend running on http://localhost:${PORT}`);
    console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

module.exports = app;
