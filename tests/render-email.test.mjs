import assert from "node:assert/strict";
import { test } from "node:test";
import { getPresendChecks } from "../lib/presend-checks.js";
import { UNSUBSCRIBE_PLACEHOLDER, renderEmail } from "../lib/render-email.js";

const newsletter = { name: "Jane Doe", postalAddress: "1 Main St, Paris" };

test("markdown emails get a footer with the unsubscribe placeholder and address", () => {
	const { html, text, bytes } = renderEmail({
		markdown: "# Hello\n\nA [link](https://example.com).",
		subject: "Hi",
		previewText: "Preview",
		newsletter,
	});
	assert.match(html, /<h1>Hello<\/h1>/);
	assert.ok(html.includes(UNSUBSCRIBE_PLACEHOLDER));
	assert.ok(html.includes("1 Main St, Paris"));
	assert.match(html, /<td align="center"[^>]*text-align:center;[^>]*>\s*You're receiving this/);
	assert.ok(text.includes("link (https://example.com)"));
	assert.ok(text.includes(`Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`));
	assert.ok(bytes > 0);
});

test("per-recipient unsubscribe URLs replace the placeholder in text", () => {
	const { html, text } = renderEmail({
		markdown: "Hi",
		newsletter,
		unsubscribeUrl: "https://mail.example.com/unsubscribe?token=abc",
	});
	assert.ok(html.includes("https://mail.example.com/unsubscribe?token=abc"));
	assert.ok(!text.includes(UNSUBSCRIBE_PLACEHOLDER));
});

test("HTML emails keep their design and get the footer before </body>", () => {
	const { html } = renderEmail({
		format: "html",
		html: "<html><body><p>Issue</p></body></html>",
		previewText: "This week",
		newsletter,
	});
	assert.match(html, /<body><div style="display:none/);
	assert.ok(html.indexOf(UNSUBSCRIBE_PLACEHOLDER) < html.indexOf("</body>"));
});

test("HTML emails with their own unsubscribe link are not changed", () => {
	const source = `<html><body><a href="${UNSUBSCRIBE_PLACEHOLDER}">Leave</a></body></html>`;
	assert.equal(renderEmail({ format: "html", html: source, newsletter }).html, source);
});

test("web version has no subscriber footer", () => {
	const { html } = renderEmail({ markdown: "Hello", subject: "Hi", newsletter, isWebVersion: true });
	assert.ok(!html.includes(UNSUBSCRIBE_PLACEHOLDER));
	assert.ok(!html.includes("You're receiving this"));
});

test("emails link to their web version at the top, the web version doesn't", () => {
	const webUrl = "https://news.example.com/p/issue-12";
	const markdownEmail = renderEmail({ markdown: "Hello", subject: "Hi", newsletter, webUrl });
	assert.ok(markdownEmail.html.indexOf(`href="${webUrl}"`) < markdownEmail.html.indexOf("Hello"));
	assert.ok(markdownEmail.html.includes(">Read online</a>"));
	assert.ok(markdownEmail.text.startsWith(`Read online: ${webUrl}\n\nHello`));

	const htmlEmail = renderEmail({
		format: "html",
		html: "<html><body><p>Issue</p></body></html>",
		previewText: "This week",
		newsletter,
		webUrl,
	});
	assert.match(htmlEmail.html, /<body><div style="display:none[^]*?<\/div><div[^>]*><a class="email-faint" href="https:\/\/news\.example\.com\/p\/issue-12"/);
	assert.ok(htmlEmail.text.startsWith(`Read online (${webUrl})`), "the hidden preview text stays out of the text part");
	assert.ok(!htmlEmail.text.includes("&zwnj;"));

	assert.ok(!renderEmail({ markdown: "Hello", newsletter, webUrl, isWebVersion: true }).html.includes("Read online"));
	assert.ok(!renderEmail({ markdown: "Hello", newsletter }).html.includes("Read online"));
});

test("generated HTML prints the subject and preview text, and email-only parts stay out of the web version", () => {
	const source =
		"<html><head><title>{{subject}}</title></head><body><table>" +
		"<tr data-email-only><td><h1>{{subject}}</h1><p>{{preview_text}}</p></td></tr>" +
		"<tr><td>Body</td></tr></table></body></html>";
	const values = { format: "html", html: source, subject: "Tools & <b>tricks</b>", previewText: "Week 12", newsletter };

	const email = renderEmail(values).html;
	assert.ok(email.includes("<h1>Tools &amp; &lt;b&gt;tricks&lt;/b&gt;</h1><p>Week 12</p>"));
	assert.ok(!email.includes("{{subject}}") && !email.includes("{{preview_text}}"));

	const web = renderEmail({ ...values, isWebVersion: true }).html;
	assert.ok(!web.includes("<h1>"), "the archive page shows the title itself");
	assert.ok(web.includes("<title>Tools &amp; &lt;b&gt;tricks&lt;/b&gt;</title>"));
	assert.ok(web.includes("<td>Body</td>"));
});

test("presend checks block on missing essentials and sending off", () => {
	const campaign = { subject: "", previewText: "", body: "" };
	const rendered = renderEmail({ markdown: "", newsletter: {} });
	const { blocking } = getPresendChecks({
		campaign,
		newsletter: {},
		rendered,
		senderProblem: "example.com isn't verified yet",
		isSendingEnabled: false,
	});
	assert.deepEqual(
		blocking.map(({ id }) => id),
		["subject", "author", "content", "address", "domain", "sending"]
	);
});

test("presend checks pass when everything is ready", () => {
	const campaign = { subject: "Hello", previewText: "Hi", body: "Text", authorId: "000000000000000000000001", testSentAt: new Date() };
	const rendered = renderEmail({ markdown: campaign.body, newsletter });
	const { checks, blocking } = getPresendChecks({
		campaign,
		newsletter,
		rendered,
		senderProblem: null,
		isSendingEnabled: true,
	});
	assert.equal(blocking.length, 0);
	assert.ok(checks.every(({ isOk }) => isOk));
});

test("emails render Rundown-style: black masthead, bordered box, section bar, blue button, dark footer", () => {
	const { html } = renderEmail({
		markdown: "Welcome in.\n\n## Action plan\n\n- ☐ Drag to Primary\n\n:::box\nInside\n:::\n\n<div data-button=\"\"><a href=\"https://example.com\">Follow</a></div>",
		subject: "Welcome",
		newsletter: { name: "The Algorithm AI", imageUrl: "https://example.com/old-a-logo.png", postalAddress: "1 Main St", theme: { emailStyle: "rundown" } },
	});
	assert.match(html, /background:#000000;border-radius:12px/);
	assert.ok(html.includes("/logos/algorithm-ai-email.png"), "brand logo in black header");
	assert.ok(!html.includes("old-a-logo.png"), "square imageUrl does not override the banner");
	assert.ok(!html.includes("☐"), "no checkbox squares");
	assert.ok(html.includes("✓</span> Drag to Primary"));
	assert.match(html, /\.body h2 \{[^}]*margin: 18px -20px 12px/);
	assert.ok(!html.includes('width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"'), "button not full width");
	assert.match(html, /class="body email-boxbody" style="[^"]*border:2px solid #111111/);
	assert.match(html, /\.body h2 \{ background: #000000; color: #ffffff;/);
	assert.match(html, /border:2px solid #111111;border-radius:12px;background:#ffffff;">\s*<p>Inside<\/p>/);
	assert.match(html, /background:#111111;border-radius:12px;text-align:center;/);
});

test("normal is the default: no masthead, box or section bar", () => {
	const { html } = renderEmail({
		markdown: "Welcome in.\n\n## Action plan",
		subject: "Welcome",
		newsletter: { name: "Field notes", postalAddress: "1 Main St", theme: {} },
	});
	assert.ok(!html.includes("email-boxbody"));
	assert.ok(!html.includes(".body h2 { background: #000000"));
	assert.match(html, /<td class="body"><p>Welcome in\.<\/p>/);
});

test("normal Algorithm email opens with the black logo banner and tagline", () => {
	const { html } = renderEmail({
		markdown: "Hey, welcome aboard.",
		subject: "Welcome",
		newsletter: { name: "The Algorithm AI", imageUrl: "https://example.com/old-a-logo.png", postalAddress: "1 Main St", theme: { emailStyle: "normal" } },
	});
	assert.match(html, /padding:30px 24px 26px;background:#000000;border-radius:8px/);
	assert.ok(html.includes("/logos/algorithm-ai-email.png"), "new logo in the banner");
	assert.ok(!html.includes("old-a-logo.png"), "old logo nowhere");
	assert.ok(html.includes('AI news, <span style="color:#4d8dff;">without the noise.</span>'));
	assert.ok(html.indexOf("without the noise.") < html.indexOf("Hey, welcome aboard."), "banner before the body");
	assert.ok(!html.includes("email-boxbody"), "still normal, no Rundown box");
});

test("saved Algorithm welcome: GIF steps, no body Follow, clean footer names", () => {
	const { html } = renderEmail({
		format: "rich",
		html: `<p>Step 1</p><div data-callout=""><p>Promotions / Spam → Primary</p></div><p>Step 2</p><div data-callout=""><p>Contacts → Add news@thealgorithma i.com</p></div><p>Follow along: Instagram @thealgorithm.ai · X @thealgorithmai</p>`,
		subject: "Welcome",
		newsletter: { name: "The Algorithm AI", imageUrl: "https://example.com/old-a.png", postalAddress: "1 Main St", socialLinks: ["https://www.instagram.com/thealgorithm.ai", "https://x.com/thealgorithmai"], theme: { emailStyle: "rundown" } },
	});
	assert.ok(html.includes("/welcome/gmail-primary.gif"));
	assert.ok(html.includes("/welcome/gmail-contacts.gif"));
	assert.ok(!html.includes("Follow along:"));
	assert.ok(!html.includes("thealgorithma i"));
	assert.match(html, />Instagram<\/a> · <a[^>]*>X<\/a>/);
});

test("footer is tight and unsubscribe sits above the block Gmail trims as quoted text", () => {
	const { html, text } = renderEmail({
		markdown: "Welcome in.",
		subject: "Welcome",
		newsletter: { name: "The Algorithm AI", postalAddress: "1 Main St", socialLinks: ["https://www.instagram.com/thealgorithm.ai"], theme: { emailStyle: "rundown" } },
	});
	assert.match(html, /padding:14px 18px;font-size:13px;line-height:1\.45/);
	assert.ok(html.indexOf(">Unsubscribe</a>") < html.indexOf("You're receiving this"), "unsubscribe before reason/address");
	assert.ok(!text.includes("\n—\n"), "no signature delimiter in the text footer");
	assert.ok(text.indexOf("Unsubscribe:") < text.indexOf("You're receiving this"));
});

test("Rundown step headings are big bold black headlines", () => {
	const { html } = renderEmail({
		format: "rich",
		html: `<p>Step 1: Move us to Primary 📥</p><p>Drag it.</p><p>Step 2: Save our address ✅ — add us to contacts.</p><h3>Step 3: Grab your free PDF</h3>`,
		subject: "Welcome",
		newsletter: { name: "The Algorithm AI", postalAddress: "1 Main St", theme: { emailStyle: "rundown" } },
	});
	assert.equal((html.match(/<h3 style="font-size:28px;line-height:1\.15;font-weight:800;color:#000000;/g) ?? []).length, 3);
	assert.ok(html.includes(">Step 1: Move us to Primary 📥</h3>"));
	assert.ok(html.includes("<p>add us to contacts.</p>"));
});
