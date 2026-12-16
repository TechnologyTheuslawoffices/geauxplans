/**
 * Interview Designer assistant: staff describe a change in plain English and
 * Claude proposes edits to the page's question list. The Designer shows them
 * as unsaved changes; nothing is saved or made live here.
 */

const Anthropic = require('@anthropic-ai/sdk');
const interviewMap = require('./interviewMap');

const MODEL = 'claude-opus-5-5';
let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) {
    const err = new Error('The AI assistant is not configured (ANTHROPIC_API_KEY).');
    err.status = 503;
    throw err;
  }
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

const GUIDE = `You edit the GeauxPlans client interview. Each interview page is a JSON question list:
{ page, title, answers?, derived?, checks?, blocks }. Blocks draw top to bottom with Bootstrap 5 markup.

Block types (every block may have "showIf" and "className"):
- heading {level 2-6, text}; text {text} (a <p>); divider; group {blocks} (no markup, for showIf);
  el {tag, className, style, text | blocks} (any element); list {items: [text | {text, showIf}]};
  card {header, blocks, collapse?}; alert {variant: info|warning|success|danger|light, title?, icon?, blocks};
  button {text, icon?, action}; error {field}; repeat {field, blocks, newItem, default: []} (one copy of
  blocks per entry of the list at field; "@.x" inside means x of that entry).
- Questions (all have field = dotted answer path, label, required?, default?, fills? (catalog field names), id?, onSet?):
  input {inputType? date|number|tel|email, format? phone|digits|number, placeholder?, maxLength?};
  textarea {rows?}; select {placeholder?, options}; radio {name, inline?, options}; checkbox {text} (true/false);
  checkboxes {options} (list of picked values); county {stateField} (parish/county picker).
- options: [{value, label, showIf?}] or {"from": source} with sources: suffixes, relationships, entityTypes,
  entityRoles, usStates, counties, agentParties, beneficiaries, executors (arg client|spouse), answers.
  Radio Yes/No: options [{"value":"Yes","label":"Yes"},{"value":"No","label":"No"}]; true/false answers use
  values true/false. select "unique": [paths] hides choices picked elsewhere.

Wording ("text", "label", "header", option labels): a string with **bold**, *italic*, and tokens:
{step} (page number), {client} (client name), {spouse} (second person's first name or "Second Person"),
{=answer.path} (an answer), {name:path}, {fullName:path}, {partyName:@}, {ordinal}, {number},
{secondLabel}, {firstLabel}, {parishWord:path}; any token may have a |fallback. For wording that differs by plan,
use an array of pieces: ["Text ", {"text": "only POA", "showIf": {"flag": "isPOA"}}].

showIf conditions: {"flag": "twoPerson"|"isPOA"|"isPOA2Person"|"isTrust"|"isWill"|"isWill2Person"|"isMinorChild", "is": false?}
or {"field": "path", "equals"|"notEquals"|"in"|"truthy"|"empty"|"matches": ...}, {"count": "listPath", "min": 1},
combined with "all": [...], "any": [...], "not": {...}.

Page "checks": [{ "error": "answer.path", "when": condition, "message": "..." }] block the Next button when "when" holds.

Answers and documents: built-in questions store answers in the GeauxPlans form shape (personal_info.*, hcd.*,
will_info.*, ...), which the server maps to the documents. A NEW question that should reach the documents must use
field "catalog.<CatalogField>" and fills ["<CatalogField>"]; its answer goes straight to that catalog field. Prefer a
catalog field from <catalog_matches> when one fits. Otherwise new questions may use "catalog.<NewName>" (stored, but
only printed if a template uses that field).

Style: match the page's existing look — questions usually className "mb-3", explanatory text "text-muted mb-3",
section headings level 4 with "mt-4 mb-3". Keep the client-facing tone plain and friendly. Never mention
"Theus Law Offices" in client-facing wording.`;

const RULES = `Return edits as operations applied in order to the page:
- "update": replace the block at path with blockJson (send the whole block, children included).
- "insert_after": insert blockJson right after the block at path.
- "insert_before": insert blockJson right before the block at path.
- "insert_inside": append blockJson as the last child of the container block at path (path [] = end of the page).
- "delete": remove the block at path.
- "set_page": set page key "title" | "checks" | "answers" | "derived" to valueJson.
A path is the list of indexes through "blocks" arrays, e.g. [3, 1] = the second child of the fourth top-level block.
Each operation's path refers to the page AFTER the previous operations. blockJson / valueJson are JSON text.
Change only what the request needs; keep every other block exactly as it is. If the request is unclear or
can't be done safely, ask a short question in "reply" and return no operations.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'operations'],
  properties: {
    reply: { type: 'string', description: 'Short plain-English answer: what you changed and anything to check.' },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'path', 'blockJson', 'key', 'valueJson', 'summary'],
        properties: {
          action: { type: 'string', enum: ['update', 'insert_after', 'insert_before', 'insert_inside', 'delete', 'set_page'] },
          path: { type: 'array', items: { type: 'integer' } },
          blockJson: { type: 'string', description: 'The block as JSON text, or "" when not needed.' },
          key: { type: 'string', description: 'set_page only: title | checks | answers | derived; otherwise "".' },
          valueJson: { type: 'string', description: 'set_page only: the value as JSON text; otherwise "".' },
          summary: { type: 'string', description: 'One short line describing this change.' },
        },
      },
    },
  },
};

/** Catalog properties whose name or label share words with the request (for new questions). */
function catalogMatches(message, limit = 40) {
  const words = String(message)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3);
  if (!words.length) return [];
  const { properties } = interviewMap.designerCatalog();
  return properties
    .map((p) => {
      const hay = `${p.name} ${p.label}`.toLowerCase();
      return { p, score: words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ p }) => {
      const opts = p.options.length ? ` options: ${p.options.slice(0, 8).map((o) => o.value).join(' | ')}` : '';
      return `${p.name} (${p.type}${p.isList ? ' list' : ''}, ${p.model}) — ${String(p.label).slice(0, 140)}${opts}`;
    });
}

/**
 * @param {{message: string, pageKey: string, page: object, selected?: number[]|null,
 *          plans?: string[], history?: {role: 'user'|'assistant', text: string}[]}} input
 */
async function assist({ message, pageKey, page, selected, plans, history }) {
  if (!message || !String(message).trim()) {
    const err = new Error('Type what you would like to change.');
    err.status = 400;
    throw err;
  }
  if (!page || !Array.isArray(page.blocks)) {
    const err = new Error('No page to edit.');
    err.status = 400;
    throw err;
  }
  const matches = catalogMatches(message);
  const past = (history || [])
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Staff' : 'You'}: ${h.text}`)
    .join('\n');
  const content = [
    `<page key="${pageKey}" shown_on_plans="${(plans || []).join(', ')}">\n${JSON.stringify(page)}\n</page>`,
    selected && selected.length ? `<selected_row path="${JSON.stringify(selected)}" />` : '<selected_row none="true" />',
    matches.length ? `<catalog_matches>\n${matches.join('\n')}\n</catalog_matches>` : '',
    past ? `<conversation_so_far>\n${past}\n</conversation_so_far>` : '',
    `<request>\n${message}\n</request>`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: `${GUIDE}\n\n${RULES}\n\n"This row" / "this question" means the selected row.`,
    messages: [{ role: 'user', content }],
  });
  const reply = await stream.finalMessage();
  if (reply.stop_reason === 'refusal') throw new Error('The AI declined this request.');
  if (reply.stop_reason === 'max_tokens') throw new Error('The AI response was cut off; try a smaller change.');
  const text = reply.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const out = JSON.parse(text);
  // Parse the JSON-text fields here so a malformed one is reported, not applied.
  const operations = [];
  const problems = [];
  for (const op of out.operations || []) {
    try {
      operations.push({
        action: op.action,
        path: op.path,
        summary: op.summary,
        ...(op.blockJson ? { block: JSON.parse(op.blockJson) } : {}),
        ...(op.action === 'set_page' ? { key: op.key, value: op.valueJson ? JSON.parse(op.valueJson) : undefined } : {}),
      });
    } catch {
      problems.push(`Skipped a change the AI wrote badly: ${op.summary}`);
    }
  }
  return { reply: [out.reply, ...problems].filter(Boolean).join('\n'), operations, catalogMatches: matches.length };
}

module.exports = { assist, _internal: { catalogMatches } };
