import "server-only";
import { Resolver } from "node:dns/promises";
import { LIMITS, isSendingEnabled } from "@/lib/config";
import { providerError, SEND_OUTCOMES } from "@/lib/email-provider/outcomes";
import { submitSmtp } from "@/lib/smtp-send";

// Sending through our own mail server (Sujon's addition, 2026-11-21):
// no provider account, no tenant to provision — the server is set up
// once by hand (SMTP_HOST, SMTP_USER, SMTP_PASS) and signs with its
// own DKIM key. The account's tenant here is that one server, so the
// tenant calls answer for it without storing anything. The server
// sends no events back, so bounces land in the return-path mailbox
// instead of arriving as webhooks; send-time refusals still map to
// the shared outcomes below.

const RETURN_PATH_PREFIX = "bounce";

function isConfigured() {
	return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

const TENANT = { tenantName: "smtp", tenantStatus: "ACTIVE" };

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
	return isConfigured() ? { id: "smtp", status: "ACTIVE", detail: process.env.SMTP_HOST } : null;
}

async function removeTenant() {}

function getMailFromDomain(domain) {
	return `${RETURN_PATH_PREFIX}.${domain}`;
}

async function addDomain() {
	// Nothing to create at a provider: the domain is added on the mail
	// server itself, and readDomain reports the DNS records it needs.
	return { providerDomainId: null };
}

async function removeDomain() {}

function dkimSelector() {
	return process.env.SMTP_DKIM_SELECTOR || "mail";
}

function domainRecords(domain) {
	const host = process.env.SMTP_HOST;
	const mailFrom = getMailFromDomain(domain);
	const records = [
		{ purpose: "mail-from", type: "MX", name: mailFrom, value: `10 ${host}` },
		{ purpose: "mail-from", type: "TXT", name: mailFrom, value: "v=spf1 mx ~all" },
	];
	if (process.env.SMTP_DKIM_PUBLIC_KEY) {
		records.unshift({
			purpose: "dkim",
			type: "TXT",
			name: `${dkimSelector()}._domainkey.${domain}`,
			value: `v=DKIM1; k=rsa; p=${process.env.SMTP_DKIM_PUBLIC_KEY}`,
		});
	}
	return records;
}

// Verified by reading the DNS records back, the same records the
// domains page shows: the DKIM TXT (when a key is configured) and
// the return path's MX.
async function readDomain({ domain }) {
	try {
		const resolver = new Resolver();
		resolver.setServers(["1.1.1.1", "8.8.8.8"]);
		const mailFrom = getMailFromDomain(domain.domain);
		const [mx, dkimTxt] = await Promise.all([
			resolver.resolveMx(mailFrom).catch(() => []),
			process.env.SMTP_DKIM_PUBLIC_KEY
				? resolver.resolveTxt(`${dkimSelector()}._domainkey.${domain.domain}`).catch(() => [])
				: Promise.resolve(null),
		]);
		const hasMx = mx.length > 0;
		const hasDkim = dkimTxt === null ? null : dkimTxt.some((parts) => parts.join("").includes("DKIM1"));
		return {
			verified: hasMx && hasDkim !== false,
			dkimStatus: hasDkim === null ? null : hasDkim ? "SUCCESS" : "PENDING",
			mailFromStatus: hasMx ? "SUCCESS" : "PENDING",
			records: domainRecords(domain.domain),
		};
	} catch (error) {
		return { error: error.message };
	}
}

// Our own server has no per-plan rate of its own; the shared send
// rate applies, and a new server's reputation argues for keeping it
// low in the environment while it warms up.
function getSendLane() {
	return { name: "smtp", rate: LIMITS.sendRatePerSecond };
}

// SMTP refusals become the shared outcomes: a busy server or a
// greylist is a retry, a refused login is the credential outcome,
// a hard recipient refusal fails the one email.
function outcomeFor(error) {
	const code = error?.smtpCode;
	if (!code) return SEND_OUTCOMES.unavailable;
	if (code === 530 || code === 535) return SEND_OUTCOMES.credentialRefused;
	if (code >= 400 && code < 500) return SEND_OUTCOMES.throttled;
	return SEND_OUTCOMES.failed;
}

async function deliver({ email, headers }) {
	try {
		const { messageId } = await submitSmtp({ ...email, headers });
		return { providerMessageId: messageId };
	} catch (error) {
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
	return deliver({ email, headers });
}

// MailCheap's own emails (sign-in codes, alerts) on a server without
// Resend: same submission, and like SES they go before sending is on.
async function sendPlatformEmail({ from, to, subject, text, html, headers, replyTo }) {
	return deliver({ email: { from, to, subject, text, html, replyTo }, headers: headers ?? {} });
}

export const smtpProvider = Object.freeze({
	id: "smtp",
	name: "Own SMTP server",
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
