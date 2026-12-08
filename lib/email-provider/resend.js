import "server-only";
import { LIMITS, isSendingEnabled } from "@/lib/config";
import { providerError, SEND_OUTCOMES } from "@/lib/email-provider/outcomes";

// Sending through Resend (Sujon's addition, 2026-12-09): the Lark SMTP
// channel's antispam refused every app-submitted message, so customer
// email moves to the Resend account the server already holds a key for
// (platform mail has used it since November). One account, no tenant to
// provision: the tenant calls answer for the account itself. Domains
// are created and read back through Resend's API, which hands out the
// DNS records the domains page shows. Bounces and complaints stay in
// Resend; send-time refusals map to the shared outcomes below.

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

async function findDomain(name) {
	const data = await api("/domains");
	return (data?.data ?? []).find((entry) => entry.name === name) ?? null;
}

// Resend creates the domain and its DKIM key; the records it returns
// are the ones the domains page shows and readDomain checks back.
async function addDomain({ domain }) {
	const existing = await findDomain(domain.domain);
	if (existing) return { providerDomainId: existing.id };
	const created = await api("/domains", { method: "POST", body: { name: domain.domain } });
	return { providerDomainId: created?.id ?? null };
}

async function removeDomain({ domain }) {
	const existing = await findDomain(domain.domain);
	if (existing) await api(`/domains/${existing.id}`, { method: "DELETE" }).catch(() => {});
}

// Resend's record names come back short ("resend._domainkey"); the
// domains page shows full hosts, like SES's records do.
function fullName(name, domain) {
	return name === domain || name.endsWith(`.${domain}`) ? name : `${name}.${domain}`;
}

function mapRecords(records, domain) {
	return (records ?? []).map((record) => ({
		purpose: record.record === "DKIM" ? "dkim" : "mail-from",
		type: record.type,
		name: fullName(record.name, domain),
		value: record.type === "MX" ? `${record.priority ?? 10} ${record.value}` : record.value,
	}));
}

function recordStatus(records, kind) {
	const matching = (records ?? []).filter((record) => record.record === kind);
	if (!matching.length) return null;
	return matching.every((record) => record.status === "verified") ? "SUCCESS" : "PENDING";
}

async function readDomain({ domain }) {
	try {
		const existing = await findDomain(domain.domain);
		if (!existing) return { missing: true };
		const detail = await api(`/domains/${existing.id}`);
		return {
			verified: detail.status === "verified",
			dkimStatus: recordStatus(detail.records, "DKIM"),
			mailFromStatus: recordStatus(detail.records, "SPF"),
			records: mapRecords(detail.records, domain.domain),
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
