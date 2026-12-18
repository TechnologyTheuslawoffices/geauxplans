# GeauxPlans Nurture Plan — Drip Engine Spec

**Funnel:** Ad → free Starter Kit → nurture emails → Fill Now (free to start, locked preview) → 10% discount → purchase

This is the full nurture plan: **events** (what GeauxPlans emits), **sequences** (what the engine sends and when), and **email copy**. It runs in GeauxPlans' own drip engine (`geauxplans-backend/src/services/drip/`, staff page `/admin/email-drips`). Keap tag ids are listed as a legacy mapping; GeauxPlans still sends these signals to Keap too.

---

## 1. The funnel at a glance

| # | Step | Where | Event emitted |
|---|---|---|---|
| 1 | Ad | Facebook / Instagram → `/starter-kit?utm_*` | — |
| 2 | Free Starter Kit signup | geauxplans.com/starter-kit | `lead.starter_kit` |
| 3 | Kit delivered on screen | `/starter-kit/thank-you` → `/starter-kit/guide` | — |
| 4 | Nurture emails | Drip engine, **Sequence A** | — |
| 5 | Starts a plan, asks for a reminder | `/fill-now/{will,trust,power-of-attorney}` | `fill_now.started` |
| 6 | Finish-your-plan emails | Drip engine, **Sequence B** | — |
| 7 | 10% discount drop | Checkout countdown | — |
| 8 | Purchase | Stripe checkout | `purchase.completed` |
| 9 | Interview finished / documents ready | `/poa-form` | `interview.completed`, `documents.ready` |
| 10 | Yearly review (Legal Edge subscribers) | Drip engine, **Sequence C** | from `purchase.completed` with product 1367 |

---

## 2. Events

Every event identifies the contact by **email** (lowercased, trimmed). The engine should upsert the contact on any event.

### 2.1 `lead.starter_kit`
- **When:** a visitor submits the Starter Kit form.
- **Emitted from:** `POST /api/leads` with `source: "lead_magnet_la_starter_kit"` (`geauxplans-backend/src/routes/leads.js`).
- **Payload:**
  ```json
  {
    "email": "jane@example.com",
    "name": "Jane Doe",
    "source": "lead_magnet_la_starter_kit",
    "details": { "utm_source": "facebook", "utm_campaign": "...", "utm_content": "...", "fbclid": "..." },
    "occurredAt": "2026-12-16T15:04:05Z"
  }
  ```
- **Starts:** Sequence A.
- **Legacy Keap tag:** 2086.

### 2.2 `fill_now.started`
- **When:** a visitor in a Fill Now tool enters their email in "Email me a reminder".
- **Emitted from:** `POST /api/leads` with `source: "fill_now_started"` (`components/FillNowReminder.tsx` → `routes/leads.js`).
- **Payload:**
  ```json
  {
    "email": "jane@example.com",
    "source": "fill_now_started",
    "details": { "plan": "will", "people": "1" },
    "occurredAt": "..."
  }
  ```
  - `plan`: `will` | `trust` | `power-of-attorney`
  - `people`: `"1"` (solo) | `"2"` (couple)
- **Starts:** Sequence B. **Stops:** Sequence A.
- **Legacy Keap tags:** 2088, plus a plan tag (2092 Will, 2094 Trust, 2096 POA).

### 2.3 `purchase.completed`
- **When:** Stripe confirms payment.
- **Emitted from:** Stripe webhook `checkout.session.completed` → `handleSuccessfulPayment` (`routes/stripe.js`). Emit once per distinct product in the order.
- **Payload:**
  ```json
  {
    "email": "jane@example.com",
    "firstName": "Jane",
    "lastName": "Doe",
    "phone": "",
    "orderNumber": "GP-...",
    "products": [
      { "productId": 673, "variant": "solo" },
      { "productId": 1367 }
    ],
    "occurredAt": "..."
  }
  ```
- **Product ids:**

  | productId / sku | Product | Legacy Keap tag |
  |---|---|---|
  | 614 | Power of Attorney Plan ($99 / $149) | 380 |
  | 673 | Will-Based Estate Plan ($199 / $299) | 382 |
  | 676 | Trust-Based Estate Plan ($399 / $599) | 384 |
  | 1367 | Legal Edge Plan (subscription) | 885 |
  | `gpx_llc_1` / `gpx_llc_2` / `gpx_llc_3` | LLC Organization (Economy / Standard / Express Gold) | 1406 / 1436 / 1440 |
  | `gpx_og_1` / `gpx_og_2` / `gpx_og_3` | Operating Agreement (+ EIN, + Licensing) | 1404 / 1426 / 1428 |
  | `registered-agent` | Registered Agent | 1444 |
  | any estate product | — | 1400 |
  | any business product | — | 1424 |
- **Stops:** Sequences A and B. **Starts:** Sequence C if the order contains 1367.

### 2.4 `interview.completed`
- **When:** the client saves a finished plan interview.
- **Emitted from:** `syncSubmissionToKeap(..., documentsGenerated=false)` in `routes/submissions-supabase.js`.
- **Payload:** `{ email, submissionId, formType, occurredAt }`
- **Legacy Keap tag:** 1354. No sequence in this plan; available for a future "next steps" or upsell sequence.

### 2.5 `documents.ready`
- **When:** documents finish generating.
- **Emitted from:** `POST /api/submissions/:id/generate-documents` → `syncSubmissionToKeap(..., true)`.
- **Payload:** `{ email, submissionId, formType, occurredAt }`
- **Legacy Keap tag:** 1362. No sequence in this plan; good place for a "how to sign your documents" email.

### 2.6 `subscription.cancelled`
- **When:** a Stripe subscription ends (cancelled now, or cancelled at period end and the period is over).
- **Emitted from:** Stripe webhook `customer.subscription.deleted` → `handleSubscriptionCancelled` (`routes/stripe.js`), through `services/dripEvents.js`. Also marks the `user_subscriptions` rows `cancelled`.
- **Payload:** `{ email, productId: 1367, stripeSubscriptionId, occurredAt }`
- **Stops:** Sequence C.

### 2.7 Other lead sources (no sequence yet)

| source | Where | Notes |
|---|---|---|
| `lead_magnet_la_llc_filing` | `/llc/louisiana` | Free LLC tool. Candidate for a business nurture sequence. |
| `lead_magnet_ep_made_simple` | legacy | Has a Keap sequence (1654). Port if still used. |
| `lead_magnet_top_10_mistakes` | legacy | Has a Keap sequence (1464). Port if still used. |
| `webinar_rsvp`, `webinar_registration` | `/register-for-webinar` | Keap tag 318. |
| `contact` | Contact form | Never put in a sales sequence. |

---

## 3. Sequences

Timing is measured from the moment the sequence starts. "Stop on" events end the sequence immediately for that contact.

### Sequence A — Starter Kit nurture

| Field | Value |
|---|---|
| Start on | `lead.starter_kit` |
| Stop on | `fill_now.started`, `purchase.completed` (any estate product) |
| Re-entry | No. One run per contact. |
| Send window | 8 am – 8 pm Central |

| Step | Delay | Email |
|---|---|---|
| A1 | immediately | Your Louisiana Estate Planning Starter Kit |
| A2 | +2 days | Who would raise your kids? |
| A3 | +4 days | The Louisiana rule most families don't know about |
| A4 | +7 days | Watch your will write itself |
| A5 | +10 days | Will or trust? |
| A6 | +14 days | Check today's price |

### Sequence B — Finish your plan

| Field | Value |
|---|---|
| Start on | `fill_now.started` |
| Branch by | `details.plan` → `will` / `trust` / `power-of-attorney` (default `will`) |
| Stop on | `purchase.completed` (any estate product) |
| Re-entry | Yes, once per plan. A new `fill_now.started` for a different plan restarts it on that plan's branch. |
| Send window | B1 any time; B2–B3 8 am – 8 pm Central |

| Step | Delay | Email |
|---|---|---|
| B1 | +1 hour | Your documents are waiting |
| B2 | +1 day | You're closer than you think |
| B3 | +3 days | Your plan may be 10% off right now |

**Branch variables:**

| plan | `{{plan_name}}` | `{{plan_url}}` |
|---|---|---|
| `will` | will | https://geauxplans.com/fill-now/will |
| `trust` | living trust | https://geauxplans.com/fill-now/trust |
| `power-of-attorney` | powers of attorney | https://geauxplans.com/fill-now/power-of-attorney |

### Sequence C — Legal Edge annual review

| Field | Value |
|---|---|
| Start on | `purchase.completed` containing productId 1367 |
| Stop on | `subscription.cancelled` (see 2.6) |
| Repeats | Every 365 days while subscribed |

| Step | Delay | Email |
|---|---|---|
| C1 | +335 days | Time for your annual plan review |
| C2 | +365 days | Reminder: your free plan update |
| — | loop | Back to C1 timing, counted from the last C2 |

---

## 4. Merge fields

| Field | Source | Fallback |
|---|---|---|
| `{{first_name}}` | lead `name` (first word) or purchase `firstName` | "there" |
| `{{plan_name}}` | Sequence B branch | "plan" |
| `{{plan_url}}` | Sequence B branch | https://geauxplans.com/fill-now/will |
| `{{unsubscribe_url}}` | Drip engine | required |

**Every email footer:**
> GeauxPlans · [mailing address] · (855) 213-6300
> You're receiving this because you requested a free resource or started a plan at geauxplans.com. [Unsubscribe]({{unsubscribe_url}})

- **Sender:** "GeauxPlans". Never use "Theus Law Offices" in any GeauxPlans email.
- **CAN-SPAM:** every email needs a physical mailing address and a one-click unsubscribe.

---

## 5. Email copy

⚖️ marks Louisiana law claims an attorney should confirm before launch.

### Sequence A

#### A1 · immediately
**Subject:** Your Louisiana Estate Planning Starter Kit
**Preview:** Five decisions every Louisiana family should make

> Hi {{first_name}},
>
> Here's your free Starter Kit:
>
> **[Open my starter kit]** → https://geauxplans.com/starter-kit/guide
>
> It walks through the five decisions every Louisiana family should make: who's in charge, a tutor for your kids, forced heirship, will vs. trust, and how to sign it the Louisiana way. There's a checklist at the end so you know what to gather.
>
> When you're ready, you can start your will for free and watch it fill in as you answer.
>
> — The GeauxPlans Team

#### A2 · +2 days
**Subject:** If something happened tomorrow, who would raise your kids?
**Preview:** In Louisiana, a judge decides if you don't

> Hi {{first_name}},
>
> In Louisiana, the guardian for a minor child is called a **tutor**. ⚖️ If you don't name one in your will and both parents are gone, a judge decides who raises your children.
>
> Naming one takes about two minutes when you make your will, along with a backup and an undertutor to look out for your kids' interests.
>
> **[Start my will free]** → https://geauxplans.com/fill-now/will
>
> — The GeauxPlans Team

#### A3 · +4 days
**Subject:** The Louisiana rule most families don't know about
**Preview:** Your will might not have the final say

> Hi {{first_name}},
>
> Louisiana is the only state with **forced heirship**. ⚖️ Children 23 or younger, or a child of any age who can't care for themselves, may be legally entitled to part of your estate, whatever your will says.
>
> Your GeauxPlans will handles this for you, and can hold a young heir's share in trust instead of handing over a lump sum at 18.
>
> **[Start my will free]** → https://geauxplans.com/fill-now/will
>
> — The GeauxPlans Team

#### A4 · +7 days
**Subject:** Watch your will write itself
**Preview:** Free to start, you only pay for the finished documents

> Hi {{first_name}},
>
> Most people put off their will because they don't know what it'll look like or how long it takes.
>
> So we made it visible. Answer the questions and watch your actual will, powers of attorney and living will fill in live. It's free to start, and you only pay when you want the finished, ready-to-sign documents.
>
> Most families finish in about 20 minutes.
>
> **[Try it free]** → https://geauxplans.com/fill-now/will
>
> — The GeauxPlans Team

#### A5 · +10 days
**Subject:** Will or trust? A quick way to decide
**Preview:** Most families need one of these two

> Hi {{first_name}},
>
> - **Will (from $199):** simple and affordable, and the right fit for most young families.
> - **Living trust (from $399):** ⚖️ property in the trust passes without a court succession. Worth it if you own a home, especially property in more than one state.
>
> Not sure? Our 60-second quiz will recommend one: https://geauxplans.com/estate-planning
>
> **[Start a will]** → https://geauxplans.com/fill-now/will
> **[Start a trust]** → https://geauxplans.com/fill-now/trust
>
> — The GeauxPlans Team

#### A6 · +14 days
**Subject:** Check today's price before you start
**Preview:** Plans regularly drop 10%

> Hi {{first_name}},
>
> Our plans regularly drop 10% for a limited time. If a drop is open when you check out, you'll see the countdown at checkout.
>
> Start now and your answers are saved on your device, so you can finish whenever you're ready.
>
> **[Start my will free]** → https://geauxplans.com/fill-now/will
>
> Questions? Call us at (855) 213-6300.
>
> — The GeauxPlans Team

### Sequence B

#### B1 · +1 hour
**Subject:** Your documents are waiting
**Preview:** Pick up right where you left off

> Hi {{first_name}},
>
> You started your Louisiana {{plan_name}}. Your answers are saved on the device you used, so you can pick up right where you left off.
>
> **[Finish my {{plan_name}}]** → {{plan_url}}
>
> — The GeauxPlans Team

#### B2 · +1 day
**Subject:** You're closer than you think
**Preview:** Most people finish in under 20 minutes

> Hi {{first_name}},
>
> The hardest part is starting, and you've already done that. Most people finish the rest in under 20 minutes, and you can watch your documents fill in as you go.
>
> Questions about Louisiana law? Call us at (855) 213-6300.
>
> **[Finish my {{plan_name}}]** → {{plan_url}}
>
> — The GeauxPlans Team

#### B3 · +3 days
**Subject:** Your plan may be 10% off right now
**Preview:** Check the countdown before you finish

> Hi {{first_name}},
>
> Our plans drop 10% for a limited time, and a drop may be open right now. Check the countdown at checkout before you finish.
>
> Your finished, ready-to-sign documents are one step away.
>
> **[Finish and check out]** → {{plan_url}}
>
> — The GeauxPlans Team

### Sequence C

#### C1 · +335 days
**Subject:** Time for your annual plan review
**Preview:** Has anything changed this year?

> Hi {{first_name}},
>
> Your Legal Edge Plan includes unlimited revisions, so now's a good time for your yearly check-in. Has anything changed this year?
>
> - Marriage, divorce, or a new child or grandchild
> - A move, a new home, or property in another state
> - A new business
> - Someone you named as executor, agent or tutor who's no longer the right choice
>
> If so, update your plan at no extra cost:
>
> **[Review my plan]** → https://geauxplans.com/my-account
>
> — The GeauxPlans Team

#### C2 · +365 days
**Subject:** Reminder: your free plan update
**Preview:** Unlimited revisions are included in your plan

> Hi {{first_name}},
>
> Just a reminder that updates to your estate plan are included with your Legal Edge Plan. If nothing has changed, you're all set and there's nothing to do.
>
> **[Review my plan]** → https://geauxplans.com/my-account
>
> — The GeauxPlans Team

---

## 6. Machine-readable sequence definitions

For importing straight into the engine. Delays are ISO 8601 durations.

```json
{
  "sequences": [
    {
      "id": "gp_starter_kit_nurture",
      "startOn": ["lead.starter_kit"],
      "stopOn": ["fill_now.started", "purchase.completed:estate"],
      "reentry": false,
      "sendWindow": { "tz": "America/Chicago", "from": "08:00", "to": "20:00" },
      "steps": [
        { "id": "A1", "delay": "PT0M", "template": "gp_a1_starter_kit" },
        { "id": "A2", "delay": "P2D",  "template": "gp_a2_tutor" },
        { "id": "A3", "delay": "P4D",  "template": "gp_a3_forced_heirship" },
        { "id": "A4", "delay": "P7D",  "template": "gp_a4_watch_it_fill" },
        { "id": "A5", "delay": "P10D", "template": "gp_a5_will_or_trust" },
        { "id": "A6", "delay": "P14D", "template": "gp_a6_discount" }
      ]
    },
    {
      "id": "gp_finish_your_plan",
      "startOn": ["fill_now.started"],
      "stopOn": ["purchase.completed:estate"],
      "reentry": "per_plan",
      "branchOn": "details.plan",
      "branches": {
        "will":              { "plan_name": "will",               "plan_url": "https://geauxplans.com/fill-now/will" },
        "trust":             { "plan_name": "living trust",       "plan_url": "https://geauxplans.com/fill-now/trust" },
        "power-of-attorney": { "plan_name": "powers of attorney", "plan_url": "https://geauxplans.com/fill-now/power-of-attorney" }
      },
      "defaultBranch": "will",
      "steps": [
        { "id": "B1", "delay": "PT1H", "template": "gp_b1_waiting" },
        { "id": "B2", "delay": "P1D",  "template": "gp_b2_closer", "sendWindow": { "tz": "America/Chicago", "from": "08:00", "to": "20:00" } },
        { "id": "B3", "delay": "P3D",  "template": "gp_b3_discount", "sendWindow": { "tz": "America/Chicago", "from": "08:00", "to": "20:00" } }
      ]
    },
    {
      "id": "gp_legal_edge_annual_review",
      "startOn": ["purchase.completed:1367"],
      "stopOn": ["subscription.cancelled:1367"],
      "repeatEvery": "P365D",
      "steps": [
        { "id": "C1", "delay": "P335D", "template": "gp_c1_annual_review" },
        { "id": "C2", "delay": "P365D", "template": "gp_c2_review_reminder" }
      ]
    }
  ]
}
```

`purchase.completed:estate` means a purchase containing any of 614, 673 or 676.

---

## 7. Built in GeauxPlans

The engine lives in the backend:

| Piece | File |
|---|---|
| Tables (contacts, events, enrollments, sends) | `supabase-migrations/018_drip_engine.sql` |
| Sequences (section 3/6) | `src/services/drip/sequences.js` |
| Email copy (section 5) and HTML/text rendering | `src/services/drip/templates.js` |
| Start/stop rules, sending, skip-if-late, unsubscribe | `src/services/drip/engine.js` |
| Resend sender | `src/services/drip/mailer.js` |
| Events in | `services/dripEvents.js` ← `routes/leads.js`, `routes/stripe.js`, `routes/submissions-supabase.js` |
| Cron, every 15 min | `vercel.json` → `GET /api/cron/drip` |
| Staff page / API | `/admin/email-drips` → `/api/drip` (TEMPLATE_ADMIN_EMAILS) |
| Unsubscribe | `/unsubscribe?t=` page, and one-click `POST /api/drip/unsubscribe?t=` (List-Unsubscribe header) |

**Rules beyond the spec:**
- Someone who already bought an estate plan is never put into Sequence A or B.
- A step more than 48 hours late is skipped, never sent late (so turning sending on after a pause doesn't send a backlog).
- A timeout, rate limit or Resend outage retries on the next run; a rejected address is logged as failed and the sequence moves on.
- Each step is claimed in `drip_sends` before it is sent, so overlapping runs never send it twice.

**Env (backend):**
```
DRIP_SENDING=            # off (default) | test (staff addresses only) | on
RESEND_API_KEY=
DRIP_FROM=               # "GeauxPlans <hello@geauxplans.com>", domain verified in Resend
DRIP_REPLY_TO=           # optional
DRIP_MAILING_ADDRESS=    # postal address for the footer; nothing sends without it
DRIP_PUBLIC_API_URL=     # optional, default https://geauxplans-backend.vercel.app/api
DRIP_SITE_URL=           # optional, default https://geauxplans.com
```

**Before turning sending on:**
- [ ] Run `018_drip_engine.sql` in Supabase.
- [ ] Resend account, geauxplans.com domain verified (SPF/DKIM), env set.
- [ ] Attorney review of the ⚖️ emails (A2, A3, A5; marked "Attorney check" on the staff page).
- [ ] Mailing address for the footer.
- [ ] `DRIP_SENDING=test`, run through each sequence with a staff address.
- [ ] Pause the matching Keap campaigns (tags 2086, 2088, 885) so people don't get both.

## 8. Notes

- **Discount timing:** discount drops open and close on their own schedule (`geauxplans-backend/src/services/drops.js`, `GET /api/drops/current`). The emails say "may be 10% off, check the countdown" and never promise a price. If the engine can call `/api/drops/current` at send time, B3 and A6 could say "10% off ends in X hours" when a drop is open.
- **Saved answers stay on one device:** Fill Now saves answers in the visitor's browser. If they open the email link on a different device, they start over. The emails say "on the device you used" for this reason.
- **Measuring it:** each lead row in Supabase (`leads` table) stores its source and UTM values, so cost per lead and lead-to-customer rate can be tracked per ad.
