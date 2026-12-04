import { withCronSecret } from "@/lib/cron";
import { sendDueFollowups } from "@/lib/followups-send";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The welcome sequence's due follow-ups, on their own schedule or by hand with the secret. The hourly cron runs
// the same claim (app/api/cron/hourly), so this route is a second trigger, never a second send: a step a contact
// already has is never created again (lib/sending.js queueFollowupEmail).
export const GET = withCronSecret(async () => {
	const followups = await sendDueFollowups();
	console.info(`[followups] ${JSON.stringify(followups)}`);
	return { followups };
});
