/**
 * Create (or update) the discount code for one ad campaign, and print the buy
 * links the ClickFunnels "Buy now" buttons point to.
 *
 * Each campaign gets its own code with an end date. Set the end date to the
 * last day anyone can still be inside their Deadline Funnel countdown: the
 * per-lead timer decides who sees the offer page, and the code's end date is
 * the hard stop behind it. After that date checkout refuses the code and shows
 * the regular price, with a note that the offer has ended.
 *
 * Usage (reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY):
 *
 *   node -r dotenv/config scripts/create-campaign-coupon.js \
 *     --code THEUSLIST25 --percent 25 --ends 2026-12-15 \
 *     dotenv_config_path=.env.production.local
 *
 *   --code      the code, letters/digits/-/_ (stored lower-case)
 *   --percent   percent off the plan, 1-100   } one of these
 *   --dollars   whole dollars off the plan    }
 *   --ends      last valid day, YYYY-MM-DD; the code works until 11:59 pm
 *               Louisiana time that day
 *   --note      optional description stored with the code
 *
 * Re-running with the same --code updates its terms and end date in place, so
 * an extended campaign keeps its links.
 */

const { supabase } = require('../src/config/supabase');

const SITE = 'https://geauxplans.com';

// Plans a buy link can put in the cart (the frontend PRODUCTS catalog).
const PLANS = [
  { id: 614, name: 'Power of Attorney Plan', price: 99 },
  { id: 673, name: 'Will-Based Estate Plan', price: 199 },
  { id: 606, name: 'Minor Child-Centered Estate Plan', price: 199 },
  { id: 676, name: 'Trust-Based Estate Plan', price: 399 },
];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function fail(message) {
  console.error(`${message}\nSee the header of scripts/create-campaign-coupon.js.`);
  process.exit(1);
}

/** 23:59:59 on `day` in America/Chicago, as a UTC Date. */
function endOfDayInLouisiana(day) {
  const guess = new Date(`${day}T23:59:59Z`);
  const local = new Date(guess.toLocaleString('en-US', { timeZone: 'America/Chicago' }));
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() + (utc - local));
}

async function main() {
  if (!supabase) fail('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set.');

  const code = (arg('code') || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,64}$/.test(code)) fail('--code must be 3-64 letters, digits, - or _.');

  const percent = arg('percent');
  const dollars = arg('dollars');
  if (!!percent === !!dollars) fail('Give exactly one of --percent or --dollars.');
  const amount = Number(percent || dollars);
  if (!(amount > 0) || (percent && amount > 100)) fail('The discount must be above 0 (and at most 100 percent).');

  const ends = arg('ends');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ends || '')) fail('--ends must be a date like 2026-12-15.');
  const expiresAt = endOfDayInLouisiana(ends);
  if (expiresAt.getTime() <= Date.now()) fail(`--ends ${ends} is already past.`);

  const { error } = await supabase.from('coupons').upsert({
    code,
    discount_type: percent ? 'percent' : 'fixed_cart',
    amount,
    description: arg('note') || `Ad campaign, ends ${ends}`,
    active: true,
    expires_at: expiresAt.toISOString(),
  }, { onConflict: 'code' });
  if (error) fail(`Could not save the code: ${error.message}`);

  console.log(`Saved ${code.toUpperCase()}: ${percent ? `${amount}% off` : `$${amount} off`}, `
    + `valid through ${ends} (11:59 pm Louisiana time).\n`);
  console.log('Offer page buy links:');
  for (const plan of PLANS) {
    const off = percent ? Math.round(plan.price * amount) / 100 : Math.min(amount, plan.price);
    console.log(`  ${plan.name} ($${plan.price} -> $${(plan.price - off).toFixed(2)})`);
    console.log(`    ${SITE}/checkout?product=${plan.id}&coupon=${encodeURIComponent(code.toUpperCase())}`);
  }
  console.log('\nCouple plans: add &type=2person to any link above, e.g.');
  console.log(`    ${SITE}/checkout?product=673&type=2person&coupon=${encodeURIComponent(code.toUpperCase())}`);
  console.log('\nFull-price page buy links: the same links without &coupon=..., e.g.');
  console.log(`    ${SITE}/checkout?product=673`);
}

main().catch(err => fail(err.message));
