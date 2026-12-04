import assert from "node:assert/strict";
import { test } from "node:test";
import {
	FOLLOWUP_DEFAULTS,
	getFollowupContent,
	getFollowupDueAt,
	isFollowupDue,
	prefillFollowups,
	readFollowups,
} from "../lib/followups.js";
import { getNewsletterProblem, mergeNewsletterSettings, toNewsletterSettings } from "../lib/newsletter-settings.js";
import { readSettingsForm } from "../lib/newsletter-sections.js";
import Message from "../models/Message.js";

// The welcome sequence's follow-ups (lib/followups.js): two timed emails after the welcome one, their settings on
// the newsletter, their due dates counted from the signup.

const DAY_MS = 24 * 60 * 60 * 1000;
const JOINED = new Date("2026-12-01T10:00:00Z");

function storedSlot(overrides = {}) {
	return {
		enabled: true,
		delayDays: 2,
		subject: "New here? Start with these 3",
		previewText: "The stories readers loved most.",
		format: "markdown",
		markdown: "Quick catch-up.",
		html: "",
		...overrides,
	};
}

test("a newsletter that never saved follow-ups reads as two steps, both off", () => {
	const slots = readFollowups({});
	assert.equal(slots.length, 2);
	assert.deepEqual(
		slots.map(({ enabled, delayDays }) => ({ enabled, delayDays })),
		[
			{ enabled: false, delayDays: 2 },
			{ enabled: false, delayDays: 4 },
		]
	);
	assert.equal(getFollowupContent({}, 1), null);
	assert.equal(getFollowupContent(null, 2), null);
});

test("the defaults are The Algorithm AI's sequence, as written", () => {
	assert.equal(FOLLOWUP_DEFAULTS.length, 2);
	const [first, second] = FOLLOWUP_DEFAULTS;
	assert.equal(first.delayDays, 2);
	assert.equal(first.subject, "New here? Start with these 3");
	assert.equal(first.previewText, "The stories readers loved most.");
	assert.match(first.markdown, /post-quantum-encryption-as-soon-as-possible/);
	assert.match(first.markdown, /newsletter\.thealgorithmai\.com\/100-plus-ai-tools\.pdf/);
	assert.equal(second.delayDays, 4);
	assert.equal(second.subject, "How this page actually runs");
	assert.equal(second.previewText, "The system behind the posts — steal it if you want.");
	assert.match(second.markdown, /yasuuuu\.gumroad\.com\/l\/qcoof/);
	// While nothing is saved, the settings open with the defaults; a saved newsletter keeps its own.
	assert.deepEqual(prefillFollowups({}), FOLLOWUP_DEFAULTS.map((slot) => ({ ...slot })));
	assert.equal(prefillFollowups({ followups: [storedSlot()] })[0].subject, "New here? Start with these 3");
});

test("a step goes out only while it's on, with a subject and a body", () => {
	const newsletter = { followups: [storedSlot(), storedSlot({ enabled: false })] };
	const content = getFollowupContent(newsletter, 1);
	assert.equal(content.subject, "New here? Start with these 3");
	assert.equal(content.markdown, "Quick catch-up.");
	assert.equal(getFollowupContent(newsletter, 2), null, "off is off");
	assert.equal(getFollowupContent({ followups: [storedSlot({ subject: "  " })] }, 1), null);
	assert.equal(getFollowupContent({ followups: [storedSlot({ markdown: "" })] }, 1), null);
	assert.equal(getFollowupContent({ followups: [storedSlot()] }, 2), null, "no second step saved");
});

test("a step falls due its delay after the signup, or after the confirmation when there is one", () => {
	const slot = { delayDays: 2 };
	assert.equal(getFollowupDueAt({ subscribedAt: JOINED }, slot).getTime(), JOINED.getTime() + 2 * DAY_MS);
	const confirmed = new Date(JOINED.getTime() + DAY_MS);
	assert.equal(getFollowupDueAt({ subscribedAt: JOINED, confirmedAt: confirmed }, slot).getTime(), confirmed.getTime() + 2 * DAY_MS);
	assert.equal(getFollowupDueAt({}, slot), null);
	assert.equal(isFollowupDue({ subscribedAt: JOINED }, slot, new Date(JOINED.getTime() + 2 * DAY_MS - 1)), false);
	assert.equal(isFollowupDue({ subscribedAt: JOINED }, slot, new Date(JOINED.getTime() + 2 * DAY_MS)), true);
});

test("the settings keep the follow-ups, merge them step by step, and check them", () => {
	const newsletter = {
		name: "The Algorithm AI",
		slug: "the-algorithm",
		fromEmail: "news@thealgorithmai.com",
		followups: [storedSlot(), storedSlot({ delayDays: 4, subject: "How this page actually runs" })],
	};
	const settings = toNewsletterSettings(newsletter);
	assert.equal(settings.followups.length, 2);
	assert.equal(settings.followups[1].delayDays, 4);
	assert.equal(getNewsletterProblem(settings), null);

	// A change to step 2's delay alone (the pitch email to day 7) leaves everything else as it was.
	const merged = mergeNewsletterSettings(settings, { followups: [undefined, { delayDays: 7 }] });
	assert.equal(merged.followups[0].subject, "New here? Start with these 3");
	assert.equal(merged.followups[1].delayDays, 7);
	assert.equal(merged.followups[1].subject, "How this page actually runs");

	assert.match(getNewsletterProblem({ ...settings, followups: [storedSlot({ subject: "" }), storedSlot()] }), /Follow-up 1 needs a subject/);
	assert.match(getNewsletterProblem({ ...settings, followups: [storedSlot({ delayDays: 31 }), storedSlot()] }), /Follow-up 1 should go out/);
	assert.equal(getNewsletterProblem({ ...settings, followups: [storedSlot({ enabled: false, subject: "" }), storedSlot()] }), null);
});

test("the welcome page's form reads the follow-ups it sends", () => {
	const form = new FormData();
	form.set("section", "welcome");
	form.set("welcomeEnabled", "on");
	form.set("welcomeSubject", "Your free 100+ AI Tools are here");
	form.set("welcomePreviewText", "Plus — what this newsletter actually is.");
	form.set("welcomeFormat", "markdown");
	form.set("welcomeContent", "Hey, welcome in.");
	form.set("followup1Enabled", "on");
	form.set("followup1DelayDays", "2");
	form.set("followup1Subject", "New here? Start with these 3");
	form.set("followup1PreviewText", "The stories readers loved most.");
	form.set("followup1Format", "markdown");
	form.set("followup1Content", "Quick catch-up.");
	form.set("followup2DelayDays", "7");
	form.set("followup2Subject", "How this page actually runs");
	form.set("followup2PreviewText", "The system behind the posts — steal it if you want.");
	form.set("followup2Format", "markdown");
	form.set("followup2Content", "People ask how one page puts out this much AI content every day.");
	const settings = readSettingsForm(form);
	assert.equal(settings.followups.length, 2);
	assert.deepEqual(
		settings.followups.map(({ enabled, delayDays, subject }) => ({ enabled, delayDays, subject })),
		[
			{ enabled: true, delayDays: 2, subject: "New here? Start with these 3" },
			{ enabled: false, delayDays: 7, subject: "How this page actually runs" },
		]
	);
});

test("a follow-up message names its step, and a contact can only ever get a step once", () => {
	assert.ok(Message.schema.path("kind").enumValues.includes("followup"));
	assert.ok(Message.schema.path("followupStep"));
	const unique = Message.schema.indexes().find(([, options]) => options.unique && options.partialFilterExpression?.kind === "followup");
	assert.ok(unique, "the follow-up index is unique");
	assert.deepEqual(Object.keys(unique[0]).sort(), ["contactId", "followupStep"]);
});
