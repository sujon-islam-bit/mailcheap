import { hasEmailBody, readEmail, toEmailContent } from "./newsletter-emails.js";

// The welcome sequence's timed follow-ups: up to two emails a newsletter sends each new subscriber some days after
// they join, on top of the welcome email itself. They live on the newsletter (models/Newsletter.js followups), in the
// welcome email's shape plus a delay in days, and go out through the same send pipeline as the welcome email
// (lib/sending.js queueFollowupEmail), claimed by the hourly cron (lib/followups-send.js).
export const FOLLOWUP_STEPS = [1, 2];
export const FOLLOWUP_DELAY_LIMITS = { min: 1, max: 30 };
const DAY_MS = 24 * 60 * 60 * 1000;

const FOLLOWUP_TWO_BODY = `Quick catch-up — these are the 3 stories that show what The Algorithm AI is about:

**1. Big Tech Sounds the Alarm: Switch to Post-Quantum Encryption "As Soon As Possible"**
https://thealgorithmai.com/article/big-tech-sounds-the-alarm-switch-to-post-quantum-encryption-as-soon-as-possible
Eight tech giants, acting on an NSA warning, say today's encryption is at risk from AI — and the switch needs to start now.

**2. Amazon Unveils Ergo, Its First Open-Weight AI Model, Built for AI Agents**
https://thealgorithmai.com/article/amazon-unveils-ergo-its-first-open-weight-ai-model-built-for-ai-agents
Amazon's first open-weight model — 1.1 trillion parameters, built for AI agents, and free to download.

**3. Anthropic Delays Its Next Frontier Model as Its CEO Asks Lawmakers to Slow the AI Race**
https://thealgorithmai.com/article/anthropic-delays-its-next-frontier-model-as-its-ceo-asks-lawmakers-to-slow-the-a
Anthropic pushed its next frontier model to January and moved 100+ staff into safety — while its CEO asks lawmakers for an AI speed limit.

New issues land a few times a week. Five minutes, that's the deal.

— Sujon

P.S. The full 100+ tools list is here if you missed it: **Download the PDF** → https://newsletter.thealgorithmai.com/100-plus-ai-tools.pdf`;

const FOLLOWUP_FOUR_BODY = `People ask how one page puts out this much AI content every day.

Honest answer: it's a system, not motivation. Research → one simple format → post → repeat. I turned that whole system into a kit: **Creator Content OS — Premium Edition**. Templates, the content workflow, the posting system — everything I use, in one place.

It's $39, one time. No pressure at all — the newsletter stays free forever either way. But if you run a page (or want to), this will save you months:

**[See Creator Content OS]** → https://yasuuuu.gumroad.com/l/qcoof

— Sujon

P.S. Next regular issue lands soon. Five minutes, biggest AI stories. Stay tuned.`;

// The Algorithm AI's sequence, written for it (~/workspace/newsletter-plan-2027/welcome-sequence-setup-pack.md): what
// its settings start from (scripts/seed-followups.mjs writes them onto the publication; the settings form opens with
// them while nothing is saved). Another newsletter's stay empty until written. Not sent unless saved on the newsletter
// and switched on there.
export const FOLLOWUP_DEFAULTS = [
	{
		enabled: true,
		delayDays: 2,
		subject: "New here? Start with these 3",
		previewText: "The stories readers loved most.",
		format: "markdown",
		markdown: FOLLOWUP_TWO_BODY,
		html: "",
	},
	{
		enabled: true,
		delayDays: 4,
		subject: "How this page actually runs",
		previewText: "The system behind the posts — steal it if you want.",
		format: "markdown",
		markdown: FOLLOWUP_FOUR_BODY,
		html: "",
	},
];

function readDelayDays(value, step) {
	return Number.isInteger(value) && value >= FOLLOWUP_DELAY_LIMITS.min && value <= FOLLOWUP_DELAY_LIMITS.max
		? value
		: FOLLOWUP_DEFAULTS[step - 1].delayDays;
}

// One slot as it's stored: the welcome email's fields, its switch and its delay. A slot never saved reads as off,
// with its step's default delay.
export function readFollowup(slot, step) {
	return {
		enabled: Boolean(slot?.enabled),
		delayDays: readDelayDays(slot?.delayDays, step),
		...readEmail(slot),
	};
}

// Every step's slot, in order, saved or not.
export function readFollowups(newsletter) {
	return FOLLOWUP_STEPS.map((step) => readFollowup(newsletter?.followups?.[step - 1], step));
}

// What the settings form opens with: the saved slots, or the defaults while none are saved.
export function prefillFollowups(newsletter) {
	const saved = newsletter?.followups;
	if (Array.isArray(saved) && saved.length > 0) return readFollowups(newsletter);
	return FOLLOWUP_DEFAULTS.map((slot, index) => readFollowup(slot, index + 1));
}

// The step's email as it goes out, or null: off, no subject or no body, like the welcome email (lib/sending-rules.js).
export function getFollowupContent(newsletter, step) {
	const slot = readFollowup(newsletter?.followups?.[step - 1], step);
	if (!slot.enabled || !slot.subject.trim() || !hasEmailBody(slot)) return null;
	return toEmailContent(slot);
}

// When a contact's step falls due: the delay after they joined, counted from their confirmation when they confirmed,
// else from their signup.
export function getFollowupDueAt(contact, slot) {
	const joined = contact?.confirmedAt ?? contact?.subscribedAt ?? contact?.createdAt;
	if (!joined) return null;
	return new Date(new Date(joined).getTime() + slot.delayDays * DAY_MS);
}

export function isFollowupDue(contact, slot, now = new Date()) {
	const dueAt = getFollowupDueAt(contact, slot);
	return dueAt !== null && dueAt.getTime() <= new Date(now).getTime();
}
