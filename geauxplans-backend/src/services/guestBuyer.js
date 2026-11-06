/**
 * Guest checkout: a buyer who paid without logging in gets their account after
 * payment, with the purchase already in it.
 *
 * The ad funnels (/louisiana-will, /llc/louisiana) send new visitors straight
 * to checkout, so requiring an account first lost them. Instead:
 *
 *  1. The payment webhook calls ensureGuestAccount() with the email typed into
 *     Stripe. A new email gets a confirmed Supabase account with no password,
 *     stamped with the checkout session id, and the webhook then opens the
 *     estate or business set for it as it would for a logged-in buyer.
 *  2. The success page asks for a password and calls claimGuestAccount(), which
 *     sets it once, and the buyer signs in to find the plan or company waiting.
 *
 * Both steps call ensureGuestAccount(), so it doesn't matter which runs first.
 *
 * An email that already belongs to an account is attached to that account (the
 * purchase only adds a plan to it, so this grants no access), but it is never
 * claimable: only an account created by this exact checkout can have its
 * password set from the success page. Those buyers are told to log in.
 *
 * A buyer who leaves the success page without choosing a password can still get
 * in with "Forgot password", because the account exists under their email.
 */

const { supabase } = require('../config/supabase');

/** How long after checkout the success page may set the password. */
const CLAIM_WINDOW_MS = 24 * 60 * 60 * 1000;

function isAlreadyRegistered(error) {
  return error && (
    error.code === 'email_exists'
    || error.status === 422
    || /already (been )?registered/i.test(error.message || '')
  );
}

function normalizeEmail(email) {
  return (email || '').trim().toLowerCase();
}

/**
 * Find or create the account for a guest checkout. Returns
 * `{ user, created, claimable }`, or `{ user: null, error }`.
 */
async function ensureGuestAccount({ email, firstName = '', lastName = '', sessionId }) {
  if (!supabase) return { user: null, error: 'Supabase not configured' };
  const normalized = normalizeEmail(email);
  if (!normalized) return { user: null, error: 'No buyer email on the session' };

  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email: normalized,
    // Stripe already took this address, and the buyer sets the password on the
    // very next page, so there is no separate confirmation step.
    email_confirm: true,
    // Same metadata the signup form writes (AuthContext.register).
    user_metadata: { first_name: firstName, last_name: lastName, role: 'customer' },
    app_metadata: { guest_checkout_session: sessionId },
  });

  if (!createError && created?.user) {
    return { user: created.user, created: true, claimable: true };
  }
  if (!isAlreadyRegistered(createError)) {
    return { user: null, error: createError?.message || 'Account creation returned no user' };
  }

  // Existing account. generateLink only builds a link (it sends nothing) and
  // returns the user it belongs to: the cheapest lookup by email the admin API has.
  const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
    type: 'magiclink',
    email: normalized,
  });
  if (linkError || !link?.user) {
    return { user: null, error: linkError?.message || 'Existing account lookup returned no user' };
  }
  const meta = link.user.app_metadata || {};
  return {
    user: link.user,
    created: false,
    claimable: meta.guest_checkout_session === sessionId && !meta.guest_claimed,
  };
}

/** Buyer details from a Stripe Checkout session. */
function buyerFromSession(session) {
  const [firstName = '', ...rest] = (session.customer_details?.name || '').trim().split(/\s+/);
  return {
    email: session.customer_details?.email || session.customer_email,
    firstName,
    lastName: rest.join(' '),
    sessionId: session.id,
  };
}

/**
 * Set the first password on a guest checkout's account. `session` is the
 * Stripe Checkout session, already retrieved by the caller.
 *
 * Returns `{ ok: true, email, userId }`, or `{ ok: false, status, code, error }`
 * where code is 'existing_account' when the buyer should simply log in.
 */
async function claimGuestAccount(session, password) {
  if (session.metadata?.userId) {
    return { ok: false, status: 409, code: 'existing_account', error: 'This order belongs to a logged-in account.' };
  }
  if (!['paid', 'no_payment_required'].includes(session.payment_status)) {
    return { ok: false, status: 400, code: 'unpaid', error: 'This checkout has not been paid.' };
  }
  if (Date.now() - session.created * 1000 > CLAIM_WINDOW_MS) {
    return { ok: false, status: 410, code: 'expired', error: 'This link has expired. Use "Forgot password" to sign in.' };
  }

  const buyer = buyerFromSession(session);
  const account = await ensureGuestAccount(buyer);
  if (!account.user) {
    return { ok: false, status: 502, code: 'account_failed', error: account.error };
  }
  if (!account.claimable) {
    return { ok: false, status: 409, code: 'existing_account', error: 'An account already exists for this email.' };
  }

  const { error } = await supabase.auth.admin.updateUserById(account.user.id, {
    password,
    app_metadata: { ...(account.user.app_metadata || {}), guest_claimed: true },
  });
  if (error) {
    return { ok: false, status: 400, code: 'password_rejected', error: error.message };
  }
  return { ok: true, email: normalizeEmail(buyer.email), userId: account.user.id };
}

/**
 * Wait briefly for the webhook to open the buyer's set, so the dashboard shows
 * it on first load. A brand-new guest account has no other rows, so any row
 * means the purchase landed. Returns true once it exists.
 */
async function waitForFulfilment(userId, { timeoutMs = 8000, intervalMs = 1000 } = {}) {
  if (!supabase) return false;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { count, error } = await supabase
      .from('poa_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    if (!error && count > 0) return true;
    if (Date.now() + intervalMs > deadline) return false;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

module.exports = { ensureGuestAccount, buyerFromSession, claimGuestAccount, waitForFulfilment };
