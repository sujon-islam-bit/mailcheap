import "server-only";
import { Resolver } from "node:dns/promises";
import { LIMITS, isSendingEnabled } from "@/lib/config";
import { providerError, SEND_OUTCOMES } from "@/lib/email-provider/outcomes";

// Sending through Resend (Sujon's addition, 2026-12-09): the Lark SMTP
// channel's antispam refused every app-submitted message, so customer
// email moves to the Resend account the server already holds a key for
// (platform mail has used it since November). The key is a sending key:
// it cannot manage domains through the API, so domains are created in
// Resend's own dashboard and this adapter verifies them the way the
// SMTP adapter verifies its server — by reading the DNS records back.
// Bounces and complaints stay in Resend; send-time refusals map to the
// shared outcomes below.

const API_URL = "https://api.resend.com";
const RETURN_PATH_PREFIX = "send";

function isConfigured() {
	return Boolean(process.env.RESEND_API_KEY);
}

async function api(path, { method = "GET", body } = {}) {
	let response;
	try {
		response = await fetch(`${API_URL}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
				...(body ? { "Content-Type": "application/json" } : {}),
			},
			...(body ? { body: JSON.stringify(body) } : {}),
			signal: AbortSignal.timeout(15_000),
		});
	} catch (error) {
		throw providerError(SEND_OUTCOMES.unavailable, `Resend didn't answer: ${error.message}`);
	}
	const data = await response.json().catch(() => null);
	if (!response.ok) {
		const message = data?.message || `Resend answered ${response.status}`;
		const error = new Error(message);
		error.status = response.status;
		throw error;
	}
	return data;
}

const TENANT = { tenantName: "resend", tenantStatus: "ACTIVE" };

function getTenant() {
	return isConfigured() ? TENANT : null;
}

async function provisionTenant() {
	return getTenant();
}

async function ensureTenant() {
	return getTenant();
}

async function suspendTenant() {}

async function resumeTenant() {
	return false;
}

function describeTenant() {
	return isConfigured() ? { id: "resend", status: "ACTIVE", detail: "api.resend.com" } : null;
}

async function removeTenant() {}

function getMailFromDomain(domain) {
	return `${RETURN_PATH_PREFIX}.${domain}`;
}

// Nothing to create through the API (the sending key can't): the
// domain is added in Resend's dashboard, and readDomain reports the
// DNS records it needs, the same records Resend lists there.
async function addDomain() {
	return { providerDomainId: null };
}

async function removeDomain() {}

// The records Resend asks for, in the shape the domains page shows:
// a DKIM key under resend._domainkey and two CNAMEs (send, rsend)
// carrying the return path. The DKIM value itself only exists in
// Resend's dashboard, so the record here is a placeholder the check
// fills from DNS once the real one is published.
function domainRecords(domain) {
	const mailFrom = getMailFromDomain(domain);
	return [
		{ purpose: "dkim", type: "TXT", name: `resend._domainkey.${domain}`, value: "p=… (copy the full value from Resend)" },
		{ purpose: "mail-from", type: "CNAME", name: mailFrom, value: "send.forge.rmta.net" },
		{ purpose: "mail-from", type: "CNAME", name: `rsend.${domain}`, value: "rsend-apne1.forge.rmta.net" },
	];
}

// Verified by reading the DNS records back: the DKIM TXT under
// resend._domainkey and the two return-path CNAMEs. The records it
// reports carry the values actually found in DNS: MailCheap's own
// DNS look compares each listed record against the live answer word
// for word, so the DKIM record must list the published key itself,
// not the placeholder — otherwise it reads as "doesn't match"
// forever even with the right key in DNS.
async function readDomain({ domain }) {
	try {
		const resolver = new Resolver();
		resolver.setServers(["1.1.1.1", "8.8.8.8"]);
		const mailFrom = getMailFromDomain(domain.domain);
		const [sendCname, rsendCname, dkimTxt] = await Promise.all([
			resolver.resolveCname(mailFrom).catch(() => []),
			resolver.resolveCname(`rsend.${domain.domain}`).catch(() => []),
			resolver.resolveTxt(`resend._domainkey.${domain.domain}`).catch(() => []),
		]);
		const hasSend = sendCname.some((name) => name.includes("forge.rmta.net"));
		const hasRsend = rsendCname.some((name) => name.includes("forge.rmta.net"));
		const liveDkim = dkimTxt.map((parts) => parts.join("")).find((text) => text.includes("p="));
		const hasDkim = Boolean(liveDkim);
		const records = domainRecords(domain.domain).map((record) =>
			record.purpose === "dkim" && liveDkim ? { ...record, value: liveDkim } : record,
		);
		return {
			verified: hasSend && hasRsend && hasDkim,
			dkimStatus: hasDkim ? "SUCCESS" : "PENDING",
			mailFromStatus: hasSend && hasRsend ? "SUCCESS" : "PENDING",
			records,
		};
	} catch (error) {
		return { error: error.message };
	}
}

function getSendLane() {
	return { name: "resend", rate: LIMITS.sendRatePerSecond };
}

// Resend's refusals become the shared outcomes: a rate limit is a
// retry, a refused key is the credential outcome, an unverified from
// domain is the domain outcome, a hard refusal fails the one email.
function outcomeFor(error) {
	const status = error?.status;
	if (!status) return SEND_OUTCOMES.unavailable;
	if (status === 429) return SEND_OUTCOMES.throttled;
	if (status === 401 || status === 403) {
		return /domain/i.test(error.message) ? SEND_OUTCOMES.domainUnverified : SEND_OUTCOMES.credentialRefused;
	}
	if (status === 422 && /verif/i.test(error.message)) return SEND_OUTCOMES.domainUnverified;
	if (status >= 500) return SEND_OUTCOMES.unavailable;
	return SEND_OUTCOMES.failed;
}

async function deliver({ email, headers, tags }) {
	try {
		const data = await api("/emails", {
			method: "POST",
			body: {
				from: email.from,
				to: [email.to],
				subject: email.subject,
				...(email.html && { html: email.html }),
				...(email.text && { text: email.text }),
				...(email.replyTo && { reply_to: email.replyTo }),
				...(headers && { headers }),
				...(tags?.length && { tags }),
			},
		});
		return { providerMessageId: data?.id ?? null };
	} catch (error) {
		if (error?.outcome) throw error;
		throw providerError(outcomeFor(error), error.message);
	}
}

async function sendEmail({ message, email, feedbackId }) {
	if (!isSendingEnabled()) throw new Error("Sending is off (SENDING_ENABLED is not true)");
	const headers = {
		...email.headers,
		"Feedback-ID": feedbackId,
		"X-MailCheap-Message-Id": String(message._id),
		"X-MailCheap-Account-Id": String(message.accountId),
		...(message.campaignId ? { "X-MailCheap-Campaign-Id": String(message.campaignId) } : {}),
	};
	const tags = [
		{ name: "message_id", value: String(message._id) },
		{ name: "account_id", value: String(message.accountId) },
		{ name: "kind", value: String(message.kind) },
		...(message.campaignId ? [{ name: "campaign_id", value: String(message.campaignId) }] : []),
	];
	return deliver({ email, headers, tags });
}

// MailCheap's own emails on a server whose provider is Resend (the
// platform mailer normally calls Resend itself before reaching here).
async function sendPlatformEmail({ from, to, subject, text, html, headers, replyTo }) {
	return deliver({ email: { from, to, subject, text, html, replyTo }, headers: headers ?? {} });
}

export const resendProvider = Object.freeze({
	id: "resend",
	name: "Resend",
	returnPathPrefix: RETURN_PATH_PREFIX,
	isConfigured,
	sendPlatformEmail,
	getTenant,
	provisionTenant,
	ensureTenant,
	suspendTenant,
	resumeTenant,
	describeTenant,
	removeTenant,
	getMailFromDomain,
	addDomain,
	readDomain,
	removeDomain,
	getSendLane,
	sendEmail,
});
