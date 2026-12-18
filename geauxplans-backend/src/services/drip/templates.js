/**
 * Nurture email copy (docs/nurture-funnel.md, section 5) and the HTML/text
 * renderer.
 *
 * Each body is a list of blocks:
 *   'text'              a paragraph; **bold** is allowed
 *   { button, url }     a call-to-action button
 *   { list: [...] }     a bulleted list; **bold** is allowed
 * {{first_name}}, {{plan_name}} and {{plan_url}} are filled from the contact
 * and the enrollment's branch.
 *
 * `legal: true` marks an email with a Louisiana law claim (⚖️ in the spec) that
 * an attorney should confirm before launch. The admin page shows it.
 */

const START_WILL = { button: 'Start my will free', url: 'https://geauxplans.com/fill-now/will' };
const SIGN_OFF = '— The GeauxPlans Team';

const TEMPLATES = {
  gp_a1_starter_kit: {
    subject: 'Your Louisiana Estate Planning Starter Kit',
    preview: 'Five decisions every Louisiana family should make',
    body: [
      'Hi {{first_name}},',
      "Here's your free Starter Kit:",
      { button: 'Open my starter kit', url: 'https://geauxplans.com/starter-kit/guide' },
      "It walks through the five decisions every Louisiana family should make: who's in charge, a tutor for your kids, forced heirship, will vs. trust, and how to sign it the Louisiana way. There's a checklist at the end so you know what to gather.",
      "When you're ready, you can start your will for free and watch it fill in as you answer.",
      SIGN_OFF,
    ],
  },
  gp_a2_tutor: {
    subject: 'If something happened tomorrow, who would raise your kids?',
    preview: "In Louisiana, a judge decides if you don't",
    legal: true,
    body: [
      'Hi {{first_name}},',
      "In Louisiana, the guardian for a minor child is called a **tutor**. If you don't name one in your will and both parents are gone, a judge decides who raises your children.",
      "Naming one takes about two minutes when you make your will, along with a backup and an undertutor to look out for your kids' interests.",
      START_WILL,
      SIGN_OFF,
    ],
  },
  gp_a3_forced_heirship: {
    subject: "The Louisiana rule most families don't know about",
    preview: 'Your will might not have the final say',
    legal: true,
    body: [
      'Hi {{first_name}},',
      "Louisiana is the only state with **forced heirship**. Children 23 or younger, or a child of any age who can't care for themselves, may be legally entitled to part of your estate, whatever your will says.",
      "Your GeauxPlans will handles this for you, and can hold a young heir's share in trust instead of handing over a lump sum at 18.",
      START_WILL,
      SIGN_OFF,
    ],
  },
  gp_a4_watch_it_fill: {
    subject: 'Watch your will write itself',
    preview: 'Free to start, you only pay for the finished documents',
    body: [
      'Hi {{first_name}},',
      "Most people put off their will because they don't know what it'll look like or how long it takes.",
      "So we made it visible. Answer the questions and watch your actual will, powers of attorney and living will fill in live. It's free to start, and you only pay when you want the finished, ready-to-sign documents.",
      'Most families finish in about 20 minutes.',
      { button: 'Try it free', url: 'https://geauxplans.com/fill-now/will' },
      SIGN_OFF,
    ],
  },
  gp_a5_will_or_trust: {
    subject: 'Will or trust? A quick way to decide',
    preview: 'Most families need one of these two',
    legal: true,
    body: [
      'Hi {{first_name}},',
      {
        list: [
          '**Will (from $199):** simple and affordable, and the right fit for most young families.',
          '**Living trust (from $399):** property in the trust passes without a court succession. Worth it if you own a home, especially property in more than one state.',
        ],
      },
      'Not sure? Our 60-second quiz will recommend one: https://geauxplans.com/estate-planning',
      { button: 'Start a will', url: 'https://geauxplans.com/fill-now/will' },
      { button: 'Start a trust', url: 'https://geauxplans.com/fill-now/trust' },
      SIGN_OFF,
    ],
  },
  gp_a6_discount: {
    subject: "Check today's price before you start",
    preview: 'Plans regularly drop 10%',
    body: [
      'Hi {{first_name}},',
      "Our plans regularly drop 10% for a limited time. If a drop is open when you check out, you'll see the countdown at checkout.",
      "Start now and your answers are saved on your device, so you can finish whenever you're ready.",
      START_WILL,
      'Questions? Call us at (855) 213-6300.',
      SIGN_OFF,
    ],
  },
  gp_b1_waiting: {
    subject: 'Your documents are waiting',
    preview: 'Pick up right where you left off',
    body: [
      'Hi {{first_name}},',
      'You started your Louisiana {{plan_name}}. Your answers are saved on the device you used, so you can pick up right where you left off.',
      { button: 'Finish my {{plan_name}}', url: '{{plan_url}}' },
      SIGN_OFF,
    ],
  },
  gp_b2_closer: {
    subject: "You're closer than you think",
    preview: 'Most people finish in under 20 minutes',
    body: [
      'Hi {{first_name}},',
      "The hardest part is starting, and you've already done that. Most people finish the rest in under 20 minutes, and you can watch your documents fill in as you go.",
      'Questions about Louisiana law? Call us at (855) 213-6300.',
      { button: 'Finish my {{plan_name}}', url: '{{plan_url}}' },
      SIGN_OFF,
    ],
  },
  gp_b3_discount: {
    subject: 'Your plan may be 10% off right now',
    preview: 'Check the countdown before you finish',
    body: [
      'Hi {{first_name}},',
      'Our plans drop 10% for a limited time, and a drop may be open right now. Check the countdown at checkout before you finish.',
      'Your finished, ready-to-sign documents are one step away.',
      { button: 'Finish and check out', url: '{{plan_url}}' },
      SIGN_OFF,
    ],
  },
  gp_c1_annual_review: {
    subject: 'Time for your annual plan review',
    preview: 'Has anything changed this year?',
    body: [
      'Hi {{first_name}},',
      "Your Legal Edge Plan includes unlimited revisions, so now's a good time for your yearly check-in. Has anything changed this year?",
      {
        list: [
          'Marriage, divorce, or a new child or grandchild',
          'A move, a new home, or property in another state',
          'A new business',
          "Someone you named as executor, agent or tutor who's no longer the right choice",
        ],
      },
      'If so, update your plan at no extra cost:',
      { button: 'Review my plan', url: 'https://geauxplans.com/my-account' },
      SIGN_OFF,
    ],
  },
  gp_c2_review_reminder: {
    subject: 'Reminder: your free plan update',
    preview: 'Unlimited revisions are included in your plan',
    body: [
      'Hi {{first_name}},',
      "Just a reminder that updates to your estate plan are included with your Legal Edge Plan. If nothing has changed, you're all set and there's nothing to do.",
      { button: 'Review my plan', url: 'https://geauxplans.com/my-account' },
      SIGN_OFF,
    ],
  },
};

const BLUE = '#0000ff';
const INK = '#212529';

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fill(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] != null ? vars[k] : ''));
}

// Escape first, then turn **bold** and bare links into HTML.
function inlineHtml(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(https:\/\/[^\s<]+[^\s<.,;:])/g, `<a href="$1" style="color:${BLUE};">$1</a>`);
}

const plain = (text) => text.replace(/\*\*(.+?)\*\*/g, '$1');

/**
 * Render a template to { subject, html, text }.
 * vars: first_name, plan_name, plan_url, unsubscribe_url, mailing_address.
 */
function render(templateId, vars) {
  const t = TEMPLATES[templateId];
  if (!t) throw new Error(`Unknown drip template ${templateId}`);
  const v = { first_name: 'there', plan_name: 'plan', plan_url: 'https://geauxplans.com/fill-now/will', ...vars };
  const p = `margin:0 0 18px;font-size:16px;line-height:1.7;color:${INK};`;

  const htmlBlocks = [];
  const textBlocks = [];
  for (const block of t.body) {
    if (typeof block === 'string') {
      const s = fill(block, v);
      htmlBlocks.push(`<p style="${p}">${inlineHtml(s)}</p>`);
      textBlocks.push(plain(s));
    } else if (block.button) {
      const label = fill(block.button, v);
      const url = fill(block.url, v);
      htmlBlocks.push(
        `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 24px;"><tr><td style="border-radius:4px;background:${BLUE};">` +
          `<a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 32px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;font-family:Arial,sans-serif;">${escapeHtml(label)}</a>` +
          '</td></tr></table>'
      );
      textBlocks.push(`${label}: ${url}`);
    } else if (block.list) {
      const items = block.list.map((i) => fill(i, v));
      htmlBlocks.push(
        `<ul style="margin:0 0 18px;padding-left:22px;">${items
          .map((i) => `<li style="margin:0 0 8px;font-size:16px;line-height:1.6;color:${INK};">${inlineHtml(i)}</li>`)
          .join('')}</ul>`
      );
      textBlocks.push(items.map((i) => `- ${plain(i)}`).join('\n'));
    }
  }

  const footerText =
    `GeauxPlans · ${v.mailing_address} · (855) 213-6300\n` +
    "You're receiving this because you requested a free resource or started a plan at geauxplans.com.\n" +
    `Unsubscribe: ${v.unsubscribe_url}`;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(t.subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Cambria,Georgia,serif;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(t.preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f5f5;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;">
<tr><td align="center" style="padding:32px 32px 24px;border-bottom:1px solid #e0e5ef;"><img src="https://geauxplans.com/img/logo-black-shield.png" alt="GeauxPlans" width="160" style="display:block;max-width:160px;height:auto;"></td></tr>
<tr><td style="padding:32px;">${htmlBlocks.join('\n')}</td></tr>
<tr><td style="padding:24px 32px;background:${INK};border-radius:0 0 8px 8px;font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:#aaaaaa;text-align:center;">
GeauxPlans · ${escapeHtml(v.mailing_address)} · (855) 213-6300<br>
You&rsquo;re receiving this because you requested a free resource or started a plan at geauxplans.com.<br>
<a href="${escapeHtml(v.unsubscribe_url)}" style="color:#dddddd;">Unsubscribe</a>
</td></tr>
</table></td></tr></table>
</body></html>`;

  return {
    subject: fill(t.subject, v),
    html,
    text: `${textBlocks.join('\n\n')}\n\n--\n${footerText}\n`,
  };
}

module.exports = { TEMPLATES, render };
