/**
 * The Claude calls behind the AI drafter (services/lawWatch.js).
 *
 * Every call only proposes. Nothing here writes a template: proposals are stored
 * as edits that a person accepts, and only an approver turns them into a live
 * version.
 */

const Anthropic = require('@anthropic-ai/sdk');

const MODEL = 'claude-opus-5-5';

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw Object.assign(new Error('The AI drafter is not configured (ANTHROPIC_API_KEY is not set).'), { status: 503 });
  }
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

const DRAFTING_RULES = `You assist a Louisiana estate-planning attorney with the firm's document templates.

Rules for any wording you propose:
- Louisiana is a civil-law state. Use its terms: testament, testator, legatee, succession, tutor and undertutor (not guardian), mandate and mandatary (for powers of attorney), usufruct, naked ownership, forced heir, legitime.
- Templates contain merge fields written {[ ... ]} (including {[if ...]}, {[endif]}, {[list ...]}, {[endlist]}). Keep every existing field exactly as written, in the same order. Never rename, merge or drop one, and never add an {[if]}, {[else]}, {[list]} or {[end...]} field.
- You may add a plain field such as {[Client.First]} where new wording needs the client's answer. Use a name from <interview_fields> (each is filled by a question in the client interview) or one the template already uses. If the wording needs something the interview doesn't ask, still write the field with a clear name and say in the reason that the interview needs a new question for it; the change will be held until that question exists.
- Change only what is asked (or, in a law review, what the law requires). No style, tone or formatting edits.
- Some text in a paragraph is a Word cross-reference or link (for example "Article Three" pointing at a heading). Keep such references word for word.
- Never delete a paragraph that contains merge fields.
- When the right wording depends on legal judgment, or the law is ambiguous, still propose your best wording but mark it for attorney review and say why.

Rules for the law:
- Rely only on the laws provided in <laws>, as published by the Louisiana Legislature. Do not rely on your memory of any law's wording, number or effect, and do not cite a law that is not provided.
- Every change you propose rests on one claim: a single sentence stating what the law requires and the template gets wrong (for example "A typed list that is only signed is not a valid codicil"). Put it in claim, and cite in citations only provided laws that prove it.
- A law's header may list the laws it refers to, one line each. Those lines tell you a law exists and what it is about; they are not its text, so never rely on them to prove a claim.
- Laws refer to each other. If proving (or disproving) one of your claims needs a law that is not provided — another article, another code such as the Code of Civil Procedure, or a Revised Statute — list it in missingLaws with the claim and paragraph it is needed for, written like "C.C. art. 1575", "C.C.P. art. 2883", "R.S. 9:2432", "C.E. art. 803", "Ch.C. art. 101" or "La. Const. art. 12, §5". Ask only for laws that decide a claim you are making, at most 3 per claim, and propose no edit whose claim still depends on a missing law. Do not chase laws that the missing law might in turn refer to.`;

/** One Claude call that must answer with JSON matching `schema`. */
/** The interview's fields as a prompt block, or nothing. */
function fieldBlock(fields) {
  if (!fields || !fields.length) return '';
  return `<interview_fields>
${fields.join('\n')}
</interview_fields>

`;
}

async function askJson({ system, content, schema, effort = 'high' }) {
  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }],
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') throw new Error('The AI declined this request.');
  if (message.stop_reason === 'max_tokens') throw new Error('The AI response was cut off; the template may be too long.');
  const text = message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return JSON.parse(text);
}

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings', 'missingLaws', 'verdicts'],
  properties: {
    verdicts: {
      type: 'array',
      description: 'One per change listed in <earlier_changes>: is it still right under the laws provided now?',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['paragraph', 'verdict', 'reason'],
        properties: {
          paragraph: { type: 'integer' },
          verdict: { type: 'string', enum: ['confirmed', 'revised', 'withdrawn'], description: 'revised: a new finding on the same paragraph replaces it.' },
          reason: { type: 'string', description: 'One sentence citing the provided law that confirms, corrects or defeats it.' },
        },
      },
    },
    missingLaws: {
      type: 'array',
      description: 'Laws a claim of yours needs that were not provided (empty when none). At most 3 per claim.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['citation', 'claim', 'paragraph'],
        properties: {
          citation: { type: 'string' },
          claim: { type: 'string', description: 'The claim this law would prove or disprove.' },
          paragraph: { type: 'integer', description: 'The [number] of the paragraph the claim is about, or -1 for the whole template.' },
        },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'paragraph', 'claim', 'citations', 'reason', 'proposedText', 'attorneyReview'],
        properties: {
          claim: { type: 'string', description: 'The one claim this change rests on: what the law requires and the template gets wrong.' },
          kind: {
            type: 'string',
            enum: ['replace', 'insert_after', 'delete'],
            description: 'replace a paragraph, insert new paragraph(s) after it, or delete it.',
          },
          paragraph: { type: 'integer', description: 'The [number] of the paragraph to change (or to insert after).' },
          citations: { type: 'array', items: { type: 'string' }, description: 'Which of the provided laws require the change.' },
          reason: { type: 'string', description: 'One or two plain-English sentences: what the law says and what the template gets wrong.' },
          proposedText: {
            type: 'string',
            description: 'replace: the full new text of the paragraph. insert_after: the new paragraph(s), separated by a blank line. delete: empty.',
          },
          attorneyReview: { type: 'boolean' },
        },
      },
    },
  },
};

/**
 * Review a template against the current text of the laws it relies on.
 *
 * @param {object} p
 * @param {string} p.title      template title, e.g. "Last Will and Testament"
 * @param {{index:number,text:string}[]} p.paragraphs  the template's non-empty paragraphs
 * @param {{citation:string,text:string,changed:boolean,previousText:string|null}[]} p.laws
 * @param {string[]} [p.fields]  "Client.First — You › First name" lines: what a new field may name
 */
async function reviewTemplate({ title, paragraphs, laws, fields, earlier = [] }) {
  const lawBlock = laws
    .map((l) => {
      const parts = [`<law citation="${l.citation}"${l.changed ? ' recently_changed="true"' : ''}>`, l.text];
      if (l.changed && l.previousText) parts.push(`<previous_text>${l.previousText}</previous_text>`);
      parts.push('</law>');
      return parts.join('\n');
    })
    .join('\n\n');
  const docBlock = paragraphs.map((p) => `[${p.index}] ${p.text}`).join('\n');

  const content = `${fieldBlock(fields)}Here is the current text of the Louisiana laws this template relies on, as published by the Louisiana Legislature today. Laws marked recently_changed include their previous text.

<laws>
${lawBlock}
</laws>

Here is the template "${title}", one paragraph per line, each starting with its [number]:

<template>
${docBlock}
</template>

${earlier.length ? `Changes proposed earlier, before some of these laws were available. Re-check each one against the laws provided now and give a verdict (confirmed, revised or withdrawn); restore wording an earlier change removed if the law requires it:

<earlier_changes>
${earlier.map((e) => `[${e.paragraph}] ${e.kind}: ${e.text}\nclaim: ${e.claim || e.reason || ''}`).join('\n\n')}
</earlier_changes>

` : ''}Find every paragraph whose wording conflicts with, or leaves out something required by, the current text of these laws. For each, replace the paragraph, insert what is missing after the right paragraph, or delete what the law no longer allows. Report nothing else; if the template already complies, return no findings.`;

  const result = await askJson({ system: DRAFTING_RULES, content, schema: REVIEW_SCHEMA, effort: 'high' });
  const findings = result.findings || [];
  findings.missingLaws = result.missingLaws || [];
  findings.verdicts = result.verdicts || [];
  return findings;
}

const REVISE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposedText', 'note', 'attorneyReview', 'missingLaws'],
  properties: {
    missingLaws: {
      type: 'array',
      description: 'Laws a claim of yours needs that were not provided (empty when none). At most 3 per claim.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['citation', 'claim', 'paragraph'],
        properties: {
          citation: { type: 'string' },
          claim: { type: 'string', description: 'The claim this law would prove or disprove.' },
          paragraph: { type: 'integer', description: 'The [number] of the paragraph the claim is about, or -1 for the whole template.' },
        },
      },
    },
    proposedText: { type: 'string', description: 'The full replacement text of the paragraph.' },
    note: { type: 'string', description: 'One sentence telling the reviewer what you changed.' },
    attorneyReview: { type: 'boolean' },
  },
};

/**
 * Rework one paragraph as a person asks.
 *
 * @param {object} p
 * @param {string} p.originalText  the paragraph as it is in the live template
 * @param {string|null} p.currentProposal  the wording proposed so far, if any
 * @param {string} p.instruction  what the person asked for
 * @param {{role:string,text:string}[]} p.history  earlier turns on this edit
 * @param {{citation:string,text:string}[]} p.laws  laws relevant to the template
 */
async function revisePassage({ originalText, currentProposal, instruction, history, laws, fields }) {
  const lawBlock = laws.length
    ? `<laws>\n${laws.map((l) => `<law citation="${l.citation}">\n${l.text}\n</law>`).join('\n')}\n</laws>\n\n`
    : '';
  const past = history.length
    ? `<conversation>\n${history.map((h) => `${h.role}: ${h.text}`).join('\n')}\n</conversation>\n\n`
    : '';
  const content = `${fieldBlock(fields)}${lawBlock}${past}The paragraph as it is in the live template:
<original>${originalText}</original>
${currentProposal ? `\nThe wording proposed so far:\n<proposal>${currentProposal}</proposal>\n` : ''}
The reviewer asks: ${instruction}

Return the full new text of the paragraph.`;
  return askJson({ system: DRAFTING_RULES, content, schema: REVISE_SCHEMA, effort: 'medium' });
}

/**
 * Find the legis.la.gov page for a citation with web search. Returns a Law.aspx
 * URL, or null. The page is then fetched and checked by lawWatch itself.
 */
async function findLawUrl(citation) {
  const params = {
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low' },
    tools: [{ type: 'web_search_20260209', name: 'web_search', allowed_domains: ['legis.la.gov'], max_uses: 3 }],
    messages: [
      {
        role: 'user',
        content: `Find the official Louisiana Legislature page (legis.la.gov, a Law.aspx?d= link) for ${citation}. Reply with just the URL.`,
      },
    ],
  };
  let message = await getClient().messages.create(params);
  if (message.stop_reason === 'pause_turn') {
    message = await getClient().messages.create({
      ...params,
      messages: [...params.messages, { role: 'assistant', content: message.content }],
    });
  }
  const text = JSON.stringify(message.content);
  const m = text.match(/Law(?:Print)?\.aspx\?(?:[^"\s]*?&(?:amp;)?)?d=(\d+)/i);
  return m ? `https://legis.la.gov/legis/Law.aspx?d=${m[1]}` : null;
}

const CHAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'edits', 'missingLaws'],
  properties: {
    missingLaws: {
      type: 'array',
      description: 'Laws a claim of yours needs that were not provided (empty when none). At most 3 per claim.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['citation', 'claim', 'paragraph'],
        properties: {
          citation: { type: 'string' },
          claim: { type: 'string', description: 'The claim this law would prove or disprove.' },
          paragraph: { type: 'integer', description: 'The [number] of the paragraph the claim is about, or -1 for the whole template.' },
        },
      },
    },
    reply: { type: 'string', description: 'A short answer to the reviewer, in plain English: what you changed, or why you changed nothing.' },
    edits: REVIEW_SCHEMA.properties.findings,
  },
};

/**
 * The editor's chat: the reviewer asks about, or for changes to, the whole
 * template. Returns a reply and any edits (in the review format).
 *
 * @param {object} p
 * @param {string} p.title
 * @param {{index:number,text:string}[]} p.paragraphs
 * @param {{citation:string,text:string}[]} p.laws
 * @param {{role:string,text:string}[]} p.history  earlier chat turns
 * @param {{paragraph:number,kind:string,text:string,origin:string,status:string}[]} p.pending  changes already proposed
 * @param {number|null} p.focus  the paragraph the reviewer has selected, if any
 * @param {string} p.message
 */
async function chatTemplate({ title, paragraphs, laws, history, pending, focus, message, fields }) {
  const NL = '\n';
  const lawBlock = laws.length
    ? `<laws>${NL}${laws.map((l) => `<law citation="${l.citation}">${NL}${l.text}${NL}</law>`).join(NL)}${NL}</laws>${NL}${NL}`
    : '';
  const pend = pending.length
    ? `Changes already proposed (do not repeat them; to rework one, propose the same kind on the same paragraph):${NL}${pending
        .map((e) => `- [${e.paragraph}] ${e.kind} (${e.origin}, ${e.status}): ${e.text.slice(0, 300)}`)
        .join(NL)}${NL}${NL}`
    : '';
  const past = history.length
    ? `<conversation>${NL}${history.slice(-20).map((h) => `${h.role}: ${h.text}`).join(NL)}${NL}</conversation>${NL}${NL}`
    : '';
  const focusLine = focus !== null && focus !== undefined ? `The reviewer has paragraph [${focus}] selected.${NL}${NL}` : '';
  const content = `${fieldBlock(fields)}${lawBlock}The template "${title}", one paragraph per line, each starting with its [number]:

<template>
${paragraphs.map((p) => `[${p.index}] ${p.text}`).join(NL)}
</template>

${pend}${past}${focusLine}The reviewer says: ${message}

If they ask for changes, propose them as edits. If they only ask a question, answer it and propose no edits.`;
  return askJson({ system: DRAFTING_RULES, content, schema: CHAT_SCHEMA, effort: 'medium' });
}

module.exports = { reviewTemplate, revisePassage, chatTemplate, findLawUrl, MODEL };
