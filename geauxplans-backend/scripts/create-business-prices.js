/**
 * One-time (re-runnable) setup: create a real Stripe Product + Price for every
 * business SKU so sales land on catalog Products in Stripe reporting instead of
 * ad-hoc inline price_data.
 *
 * Amounts come from stripe.js BUSINESS_SKUS — the one server-side source of
 * truth — so this script and checkout can never bill different numbers.
 *
 * Idempotent: a Product is matched by metadata.gpx_sku, a Price by lookup_key
 * (== the sku). Re-running reuses a Price whose amount already matches; if an
 * amount changed it archives the stale Price and creates a new one carrying the
 * lookup_key. Safe to run against the same account repeatedly.
 *
 * Run with the LIVE key (it only exists in Vercel; pull or paste it):
 *
 *   # Option A: a .env the script reads
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/create-business-prices.js
 *
 *   # Option B: point dotenv at a pulled env file
 *   node -r dotenv/config scripts/create-business-prices.js \
 *     dotenv_config_path=.env.production.local
 *
 * It prints a BUSINESS_PRICES map; paste it over the placeholder in
 * src/routes/stripe.js and deploy.
 */

const { BUSINESS_SKUS } = require('../src/routes/stripe');

const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error('STRIPE_SECRET_KEY is not set. See the header of this file.');
  process.exit(1);
}
const stripe = require('stripe')(key);

const live = key.startsWith('sk_live_');
console.log(`Using ${live ? 'LIVE' : 'TEST'} Stripe key.\n`);

/** Find a Product by its gpx_sku marker, or create one. */
async function ensureProduct(sku, name) {
  const found = await stripe.products.search({
    query: `metadata['gpx_sku']:'${sku}'`,
    limit: 1,
  });
  if (found.data.length > 0) return found.data[0];
  return stripe.products.create({ name, metadata: { gpx_sku: sku } });
}

/**
 * Ensure a one-time USD Price with lookup_key == sku and the given amount.
 * Returns the Price id. Reuses a matching active Price; otherwise (re)creates
 * one, transferring the lookup_key off and archiving a stale-amount Price.
 */
async function ensurePrice(product, sku, amount) {
  const existing = await stripe.prices.list({
    lookup_keys: [sku],
    active: true,
    limit: 1,
  });
  const current = existing.data[0];
  if (current) {
    if (current.unit_amount === amount && current.currency === 'usd' && !current.recurring) {
      return { id: current.id, action: 'reused' };
    }
    // Amount (or shape) changed: move the lookup_key to a fresh Price and
    // archive the old one so the catalog shows the correct price.
    const replacement = await stripe.prices.create({
      product: product.id,
      currency: 'usd',
      unit_amount: amount,
      lookup_key: sku,
      transfer_lookup_key: true,
    });
    await stripe.prices.update(current.id, { active: false });
    return { id: replacement.id, action: 'repriced' };
  }
  const created = await stripe.prices.create({
    product: product.id,
    currency: 'usd',
    unit_amount: amount,
    lookup_key: sku,
  });
  return { id: created.id, action: 'created' };
}

(async () => {
  const map = {};
  for (const [sku, { name, amount }] of Object.entries(BUSINESS_SKUS)) {
    const product = await ensureProduct(sku, name);
    const { id, action } = await ensurePrice(product, sku, amount);
    map[sku] = id;
    console.log(`  ${action.padEnd(8)} ${sku.padEnd(16)} $${(amount / 100).toFixed(2).padStart(7)}  ${id}`);
  }

  console.log('\nPaste this over BUSINESS_PRICES in src/routes/stripe.js:\n');
  console.log('const BUSINESS_PRICES = {');
  for (const [sku, id] of Object.entries(map)) {
    const key = /^[A-Za-z_$][\w$]*$/.test(sku) ? sku : `'${sku}'`;
    console.log(`  ${key}: '${id}',`);
  }
  console.log('};');
})().catch((err) => {
  console.error('\nFailed:', err.message);
  process.exit(1);
});
