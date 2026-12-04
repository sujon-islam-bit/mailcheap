import "server-only";
import { isSendingEnabled } from "./config.js";
import { connectDb } from "./db.js";
import { FOLLOWUP_STEPS, getFollowupContent, isFollowupDue, readFollowups } from "./followups.js";
import { queueFollowupEmail } from "./sending.js";
import Contact from "../models/Contact.js";
import Message from "../models/Message.js";
import Newsletter from "../models/Newsletter.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// A run works through at most this many due contacts per step per newsletter; the rest wait for the next run, an
// hour later.
const MAX_CONTACTS_PER_STEP = 100;

// The hourly claim of the welcome sequence's follow-ups (lib/followups.js): every newsletter with a step switched
// on, every active contact whose step fell due and who hasn't had it. Sending off claims nothing and marks nothing:
// the steps wait, unsent, until sending is on. A contact who left, bounced or was suppressed since their signup is
// rechecked by the send itself (lib/sending.js queueFollowupEmail) and gets nothing.
export async function sendDueFollowups(now = new Date()) {
	if (!isSendingEnabled()) return { skipped: "sending is off", sent: 0 };
	await connectDb();
	const newsletters = await Newsletter.find({ "followups.enabled": true }).setOptions({ crossAccount: true }).lean();
	const result = { newsletters: newsletters.length, due: 0, sent: 0, skipped: 0 };
	for (const newsletter of newsletters) {
		const slots = readFollowups(newsletter);
		for (const step of FOLLOWUP_STEPS) {
			const slot = slots[step - 1];
			if (!slot.enabled || !getFollowupContent(newsletter, step)) continue;
			const cutoff = new Date(now.getTime() - slot.delayDays * DAY_MS);
			const contacts = await Contact.find({
				accountId: newsletter.accountId,
				newsletterId: newsletter._id,
				status: "active",
				subscribedAt: { $lte: cutoff },
			})
				.sort({ subscribedAt: 1 })
				.limit(MAX_CONTACTS_PER_STEP)
				.lean();
			if (contacts.length === 0) continue;
			const sentSteps = await Message.find({
				accountId: newsletter.accountId,
				kind: "followup",
				followupStep: step,
				contactId: { $in: contacts.map(({ _id }) => _id) },
			})
				.select({ contactId: 1 })
				.lean();
			const hasStep = new Set(sentSteps.map(({ contactId }) => String(contactId)));
			for (const contact of contacts) {
				if (hasStep.has(String(contact._id))) continue;
				// The query counted from the signup; a confirmation later than it moves the due date (lib/followups.js).
				if (!isFollowupDue(contact, slot, now)) continue;
				result.due++;
				try {
					const outcome = await queueFollowupEmail({ newsletter, contact, step });
					if (outcome?.skipped) result.skipped++;
					else result.sent++;
				} catch (error) {
					console.error(`[followups] Step ${step} for contact ${contact._id} failed:`, error.message);
					result.skipped++;
				}
			}
		}
	}
	return result;
}
