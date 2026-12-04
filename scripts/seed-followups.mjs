// Writes The Algorithm AI's welcome-sequence follow-ups (lib/followups.js FOLLOWUP_DEFAULTS) onto its newsletter,
// once: a newsletter that already has follow-ups saved is left as it is. Run where MONGODB_URI points at the live
// database: `node scripts/seed-followups.mjs`. The values stay editable afterwards in the newsletter's settings,
// on the Welcome email page.
import { MongoClient } from "mongodb";
import { FOLLOWUP_DEFAULTS } from "../lib/followups.js";

const SLUG = "the-algorithm";

if (!process.env.MONGODB_URI) {
	console.error("MONGODB_URI is not set");
	process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI);
try {
	await client.connect();
	const newsletters = client.db().collection("newsletters");
	const newsletter = await newsletters.findOne({ slug: SLUG }, { projection: { name: 1, followups: 1 } });
	if (!newsletter) {
		console.error(`No newsletter with slug ${SLUG}`);
		process.exit(1);
	}
	if (Array.isArray(newsletter.followups) && newsletter.followups.length > 0) {
		console.log(`${newsletter.name} already has follow-ups saved; nothing changed.`);
	} else {
		await newsletters.updateOne({ _id: newsletter._id }, { $set: { followups: FOLLOWUP_DEFAULTS } });
		console.log(`Follow-ups saved on ${newsletter.name}:`);
		for (const [index, slot] of FOLLOWUP_DEFAULTS.entries()) {
			console.log(`  ${index + 1}. Day ${slot.delayDays} — ${slot.subject} (enabled: ${slot.enabled})`);
		}
	}
} finally {
	await client.close();
}
