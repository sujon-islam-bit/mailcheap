import { BUTTON_PROBLEM, BUTTON_START_PATTERN, EMAIL_BUTTON_CLASS, getEmailButtonHtml, readButton, readButtonAlign } from "./buttons.js";
import { EMAIL_BOX_TAG, calloutExtension, inlineCalloutStyles } from "./callouts.js";
import { beforeLastTagEnd, cleanBlockHtml, cleanRichHtml, expandHtmlBlocks, replaceElements } from "./clean-html.js";
import { createMarkdownParser } from "./markdown.js";
import { withAllSections } from "./sections.js";
import { getEmailTheme, resolveTheme } from "./themes.js";

export const UNSUBSCRIBE_PLACEHOLDER = "{{unsubscribe_url}}";
// Generated HTML prints these instead of its own copy, so editing the campaign changes the email too.
export const SUBJECT_PLACEHOLDER = "{{subject}}";
export const PREVIEW_TEXT_PLACEHOLDER = "{{preview_text}}";
// Parts only the email needs, like a headline the archive page already shows. One can't contain an
// element with its own tag name.
const EMAIL_ONLY_ELEMENT = {
	start: /<([a-z][a-z0-9]*)\b[^>]*>/gi,
	end: /<\/([a-z][a-z0-9]*)>/gi,
	accepts: ([tag]) => /\sdata-email-only\b/i.test(tag),
};
const HIDDEN_ELEMENT = { start: /<(style|script|head)/gi, end: /<\/(style|script|head)>/gi };
const PREHEADER_ELEMENT = { start: /<(div)\b[^>]*>/gi, end: /<\/(div)>/gi, accepts: ([tag]) => /\bdata-preheader\b/i.test(tag) };
const LINK_HREF_PATTERN = /^<a\s[^>]*href="([^"]+)"/i;
const LINK_ELEMENT = { start: /<(a)\s[^>]*>/gi, end: /<\/(a)>/gi, accepts: ([tag]) => LINK_HREF_PATTERN.test(tag), replace: linkText };
const BUTTON_END_PATTERN = /<\/(div)>/gi;
const FONT_STACK = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const AUTHOR_IMAGE_PATTERN = /^https:\/\/[^\s"'<>]+$/;
const DEFAULT_EMAIL_THEME = getEmailTheme(resolveTheme(null));
const DARK_MODE_QUERY = "@media (prefers-color-scheme: dark)";
// What's painted inline, which mail apps in dark mode repaint in the theme's dark colors (darkModeStyles).
const DARK = {
	page: "email-page",
	text: "email-text",
	muted: "email-muted",
	faint: "email-faint",
	rule: "email-rule",
	box: "email-box",
};

const parseMarkdown = createMarkdownParser(calloutExtension({ isEmail: true }));

export function escapeHtml(value) {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function stripTags(html) {
	return beforeLastTagEnd(html, (part) => part.replace(/<[^>]+>/g, ""));
}

function linkText([tag], label) {
	const href = LINK_HREF_PATTERN.exec(tag)[1];
	const text = stripTags(label).trim();
	return !text || text === href ? href : `${text} (${href})`;
}

export function htmlToText(html) {
	const visible = beforeLastTagEnd(replaceElements(String(html ?? ""), HIDDEN_ELEMENT), (part) =>
		replaceElements(replaceElements(part, PREHEADER_ELEMENT), LINK_ELEMENT)
	);
	const blocks = visible
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)>/gi, "\n\n");
	return stripTags(beforeLastTagEnd(blocks, (part) => part.replace(/<li[^>]*>/gi, "• ")))
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		// Starting only at the first space of a run, so a long run not ending a line is read once.
		.replace(/(?<![ \t])[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

// The editor saves "<p></p>" for an empty document, so content means words or a picture, an HTML block's included.
export function hasContent(body) {
	const html = expandHtmlBlocks(body);
	return /<img\b/i.test(html) || htmlToText(html).length > 0;
}

function hasText(html) {
	return stripTags(html).replace(/&nbsp;|\u00a0/g, " ").trim().length > 0;
}

// Each button of an issue's HTML (lib/buttons.js) through draw({ href, label, align }). A <div> marked as one that holds
// anything but one link stays as it is.
function replaceButtons(html, draw) {
	return replaceElements(html, {
		start: BUTTON_START_PATTERN,
		end: BUTTON_END_PATTERN,
		replace: (tag, content) => {
			const button = readButton(content);
			return button ? draw({ ...button, align: readButtonAlign(tag[2]) }) : `${tag[0]}${content}</div>`;
		},
	});
}

// A button without text has nothing to show.
function drawButtons(html, theme) {
	return replaceButtons(html, (button) => (hasText(button.label) ? getEmailButtonHtml(button, theme) : ""));
}

// A button readers couldn't use, without text or a link, holds the issue: what to do about it, or null. body: the
// editor's HTML or Markdown, whose buttons are its HTML. Those in a section count, whoever sees them.
export function findButtonProblem(body) {
	const html = String(body ?? "");
	if (!/data-button/i.test(html)) return null;
	let isBroken = false;
	replaceButtons(cleanRichHtml(withAllSections(html)), (button) => {
		isBroken ||= !button.href || !hasText(button.label);
		return "";
	});
	return isBroken ? BUTTON_PROBLEM : null;
}

// Some clients drop <style>, so editor content carries its layout inline. Images sit where the editor
// put them, centered unless aligned left or right, and the paragraph the editor puts inside each list
// item loses its margin. Buttons are drawn, and HTML blocks come in last, with their own styles.
function richEmailBody(html, theme) {
	const body = inlineCalloutStyles(cleanRichHtml(html))
		.replaceAll("<li><p>", '<li><p style="margin:0;">')
		.replace(/<img\b([^>]*)>/gi, (_, attributes) => {
			const align = attributes.match(/\sdata-align="(left|right)"/)?.[1];
			const margin = theme.emailStyle === "rundown" ? "12px auto" : (IMAGE_MARGINS[align] ?? IMAGE_MARGINS.center);
			const kept = attributes.replace(/\sdata-align="[^"]*"/, "");
			return `<img style="display:block;max-width:100%;height:auto;margin:${margin};border-radius:${theme.radius.image}px;"${kept}>`;
		});
	return expandHtmlBlocks(drawButtons(body, theme));
}

const IMAGE_MARGINS = { left: "24px auto 24px 0", center: "24px auto", right: "24px 0 24px auto" };
// The built-in confirmation and last-chance buttons as they were before the editor, which the copies owners edited in
// Markdown still have (lib/confirmation-content.js).
const BUTTON_STYLE_PATTERN = /(<a\s[^>]*style="display:inline-block;)background:#18181b;color:#ffffff;([^"]*?)border-radius:\d+px;/gi;

// Boxes and buttons are written in MailCheap's colors: a theme repaints them, and a box takes its dark mode's class.
function themeInlineStyles(html, theme) {
	const isRundown = theme.emailStyle === "rundown";
	const box = isRundown
		? `<div class="${DARK.box}" style="margin:16px 0;padding:18px 18px ${Math.max(0, 18 - theme.gap)}px;border:2px solid #111111;border-radius:12px;background:#ffffff;">`
		: `<div class="${DARK.box}" style="margin:24px 0;padding:24px 24px ${Math.max(0, 24 - theme.gap)}px;border-radius:${theme.radius.box}px;background:${theme.surface};">`;
	const withConfirm = isRundown
		? html.replace(/<div[^>]*data-callout="confirm"[^>]*>/gi, '<div style="margin:16px 0;padding:18px;border:1px solid #bfdbfe;border-radius:12px;background:#eff6ff;color:#111111;">')
		: html;
	const boxed = (isRundown
		? withConfirm.replace(/<input[^>]*type="checkbox"[^>]*>/gi, "").replace(/[☐□☑]/g, '<span style="color:#2563eb;font-weight:800;">✓</span>')
		: html
	).replaceAll(EMAIL_BOX_TAG, box);
	if (!isRundown && theme.isDefault) return boxed;
	return boxed.replace(
		BUTTON_STYLE_PATTERN,
		(_, start, middle) =>
			isRundown
				? `${start}background:#2563eb;color:#ffffff;${middle}border-radius:8px;`
				: `${start}background:${theme.button};color:${theme.buttonText};${middle}border-radius:${theme.radius.button}px;`
	);
}

// The footer's first sentence, which the campaign editor shows under the issue too (components/FooterEmail.jsx).
export function getFooterReason(name) {
	return `You're receiving this because you subscribed to ${name || "this newsletter"}.`;
}


// Step headings read as big bold black headlines, inline so mail apps keep them.
const STEP_HEADING_STYLE = "font-size:28px;line-height:1.15;font-weight:800;color:#000000;letter-spacing:-0.02em;margin:22px 0 8px;";
function styleStepHeadings(html) {
	return html
		.replace(/<p\b[^>]*>(?:<strong>)?(Step \d+:[^<\u2014\u2013]{2,70}?)(?:<\/strong>)?(?:\s*[\u2014\u2013-]\s*([\s\S]*?))?<\/p>/gi,
			(_, heading, rest) => `<h3 style="${STEP_HEADING_STYLE}">${heading.trim()}</h3>${rest?.trim() ? `<p>${rest.trim()}</p>` : ""}`)
		.replace(/<h3(\s[^>]*)?>/gi, (tag, attrs = "") =>
			/\bstyle="/i.test(attrs) ? tag.replace(/style="[^"]*"/i, `style="${STEP_HEADING_STYLE}"`) : `<h3${attrs} style="${STEP_HEADING_STYLE}">`);
}

function footerHtml({ newsletter, unsubscribeUrl, theme, baseUrl = "" }) {
	const address = newsletter?.postalAddress
		? `<br>${escapeHtml(newsletter.postalAddress)}`
		: "";
	if (theme.emailStyle !== "rundown") {
		return `<tr><td align="center" class="${DARK.muted} ${DARK.rule}" style="padding:20px 0 0;font-size:12px;line-height:1.5;color:${theme.muted};border-top:1px solid ${theme.border};text-align:center;">
${getFooterReason(escapeHtml(newsletter?.name))} <a class="${DARK.muted}" href="${unsubscribeUrl}" style="color:${theme.muted};text-decoration:underline;">Unsubscribe</a>${address}
</td></tr>`;
	}
	const socialNames = { "instagram.com": "Instagram", "x.com": "X", "twitter.com": "X", "facebook.com": "Facebook", "youtube.com": "YouTube", "linkedin.com": "LinkedIn", "threads.net": "Threads", "tiktok.com": "TikTok" };
	const social = (newsletter?.socialLinks ?? [])
		.filter((link) => /^https:\/\//.test(link))
		.map((link) => {
			const host = new URL(link).hostname.replace(/^www\./, "");
			return `<a href="${escapeHtml(link)}" style="color:#ffffff;text-decoration:underline;">${escapeHtml(socialNames[host] ?? host)}</a>`;
		})
		.join(" · ");
	const footerLogo = newsletter?.name === "The Algorithm AI" ? `<img src="${baseUrl ? String(baseUrl).replace(/\/$/, "") : ""}/logos/algorithm-ai-email.png" alt="The Algorithm AI" height="28" style="display:block;height:28px;width:auto;max-width:220px;margin:0 auto 8px;border:0;">` : "";
	// Unsubscribe sits above the reason/address: Gmail trims that repeated block as quoted text.
	return `<tr><td style="padding:14px 18px;font-size:13px;line-height:1.45;color:#ffffff;background:#111111;border-radius:12px;text-align:center;">
${footerLogo}${social ? `${social}<br>` : ""}<a href="${unsubscribeUrl}" style="color:#ffffff;text-decoration:underline;">Unsubscribe</a><br><span style="font-size:12px;color:#d4d4d8;">${getFooterReason(escapeHtml(newsletter?.name))}${address}</span>
</td></tr>`;
}

function footerText({ newsletter, unsubscribeUrl }) {
	return [
		`Unsubscribe: ${unsubscribeUrl}`,
		getFooterReason(newsletter?.name),
		newsletter?.postalAddress,
	]
		.filter(Boolean)
		.join("\n");
}

function preheaderHtml(previewText) {
	if (!previewText) return "";
	// Padding characters stop clients from pulling body text into the inbox preview.
	return `<div style="display:none;max-height:0;overflow:hidden;opacity:0;" data-preheader>${escapeHtml(previewText)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>`;
}

function readOnlineLink(webUrl, color = "#a1a1aa") {
	return `<a class="${DARK.faint}" href="${escapeHtml(webUrl)}" style="color:${color};text-decoration:none;">Read online</a>`;
}

// "By <name>", after their picture when they have one: an author's email never shows (lib/author-rules.js).
function bylineHtml(author, color) {
	const image = AUTHOR_IMAGE_PATTERN.test(author.imageUrl ?? "")
		? `<img src="${escapeHtml(author.imageUrl)}" width="24" height="24" alt="" style="display:inline-block;width:24px;height:24px;border:0;border-radius:12px;object-fit:cover;vertical-align:middle;margin-right:8px;">`
		: "";
	return `${image}<span class="${DARK.muted}" style="color:${color};vertical-align:middle;">By ${escapeHtml(author.name)}</span>`;
}

// The row above the content: the byline on the left, the link to the issue's page on the right.
function topRowHtml({ webUrl, author, theme }) {
	if (!author) {
		return webUrl ? `<tr><td align="right" style="padding:0 0 24px;font-size:12px;line-height:1;">${readOnlineLink(webUrl, theme.faint)}</td></tr>\n` : "";
	}
	const readOnline = webUrl
		? `<td align="right" valign="middle" style="font-size:12px;line-height:24px;white-space:nowrap;padding-left:16px;">${readOnlineLink(webUrl, theme.faint)}</td>`
		: "";
	return `<tr><td style="padding:0 0 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="left" valign="middle" style="font-size:14px;line-height:24px;">${bylineHtml(author, theme.muted)}</td>${readOnline}</tr></table></td></tr>\n`;
}

function fillFields(html, { subject, previewText }) {
	return html
		.replaceAll(SUBJECT_PLACEHOLDER, escapeHtml(subject))
		.replaceAll(PREVIEW_TEXT_PLACEHOLDER, escapeHtml(previewText));
}

// Web fonts sit in @media screen, which Outlook on Windows skips: it would otherwise drop the fallbacks for Times New
// Roman. It gets its own fonts instead, in a block only it reads.
function headStyles(theme) {
	const { fonts, gap } = theme;
	const heading = [
		fonts.heading && ` font-family: ${fonts.heading};`,
		theme.headingWeight && ` font-weight: ${theme.headingWeight};`,
		theme.headingTracking && ` letter-spacing: ${theme.headingTracking};`,
	].join("");
	const outlook = fonts.outlookBody
		? `\n<!--[if mso]><style>body, table, td, p, a, li, blockquote { font-family: ${fonts.outlookBody} !important; } h1, h2, h3 { font-family: ${fonts.outlookHeading} !important; }</style><![endif]-->`
		: "";
	return `<style>
${fonts.faces ? `@media screen { ${fonts.faces} }\n` : ""}.body a { color: ${theme.link}; }
.body img { max-width: 100%; height: auto; border-radius: ${theme.radius.image}px; }
.body h1, .body h2, .body h3 { line-height: 1.3; margin: ${gap * 2}px 0 ${Math.round(gap * 0.75)}px; color: ${theme.heading};${heading} }
.body p, .body ul, .body ol { margin: 0 0 ${gap}px; }
.body blockquote { margin: 0 0 ${gap}px; padding-left: 16px; border-left: 3px solid ${theme.border}; color: ${theme.quote}; }
.body code { font-family: ui-monospace, Menlo, monospace; font-size: 14px; background: ${theme.surface}; padding: 2px 4px; border-radius: 4px; }
.body hr { border: 0; border-top: ${theme.emailStyle !== "rundown" ? `1px solid ${theme.border}` : "2px solid #111111"}; margin: ${gap * 2}px 0; }
${theme.emailStyle !== "rundown" ? "" : `.body h1 { font-size: 32px; }
.body h2 { background: #000000; color: #ffffff; padding: 11px 16px; margin: 18px -20px 12px; text-align: center; text-transform: uppercase; letter-spacing: 0.04em; border-radius: 0; font-size: 16px; line-height: 1.35; }
.body ul, .body ol { padding-left: 20px; }
.body li { margin: 0 0 6px; }
.body li p { margin: 0; }
.body img { display: block; width: 100%; margin: 12px auto; border-radius: 12px; }
.body h3 { font-size: 28px; line-height: 1.15; font-weight: 800; color: #000000; letter-spacing: -0.02em; margin: 22px 0 8px; }
.body a { text-decoration: underline; }`}
</style>${outlook}`;
}

// Mail apps that follow a reader's dark mode, like Apple Mail and Outlook, paint the theme's dark colors over the light
// ones, which only !important replaces where they're written inline, and give pictures the website's white backdrop.
// Gmail reads none of it and darkens the light colors itself. An HTML block keeps the colors written in it, as on the
// website. A <style> of its own, so an app that drops what it can't read keeps the email's other styles.
function darkModeStyles({ dark, emailStyle }) {
	const isRundown = emailStyle === "rundown";
	return `<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
${DARK_MODE_QUERY} {
.${DARK.page} { background: ${dark.background} !important; }
.${DARK.text} { color: ${dark.text} !important; }
.${DARK.muted} { color: ${dark.muted} !important; }
.${DARK.faint} { color: ${dark.faint} !important; }
.${DARK.rule} { border-color: ${dark.border} !important; }
${isRundown ? `.${DARK.box} { background: #ffffff !important; }
.email-boxbody { background: #ffffff !important; color: #111111 !important; }
.body h2 { background: #000000 !important; color: #ffffff !important; }` : `.${DARK.box} { background: ${dark.surface} !important; }`}
${isRundown ? `.${EMAIL_BUTTON_CLASS}, .${EMAIL_BUTTON_CLASS} a { background: #2563eb !important; color: #ffffff !important; }` : `.${EMAIL_BUTTON_CLASS}, .${EMAIL_BUTTON_CLASS} a { background: ${dark.button} !important; color: ${dark.buttonText} !important; }`}
${isRundown ? ".body a { color: #2563eb; }" : `.body a { color: ${dark.link}; }`}
${isRundown ? ".body h1, .body h3 { color: #111111; }" : `.body h1, .body h2, .body h3 { color: ${dark.heading}; }`}
.body blockquote { border-left-color: ${dark.border}; color: ${dark.quote}; }
.body code { background: ${dark.surface}; }
.body hr { border-top-color: ${dark.border}; }
.body img { background: #ffffff; }
}
</style>`;
}

// The email as a mail app in mode shows it, for previews: its dark colors always apply, or never.
export function withEmailMode(html, mode) {
	return html.replaceAll(DARK_MODE_QUERY, mode === "dark" ? "@media all" : "@media not all");
}

function resolveLogo(newsletter, baseUrl) {
	// The Algorithm AI's banner wins over its square imageUrl (the old "A" mark) in the Rundown masthead.
	const logo = newsletter?.name === "The Algorithm AI" ? "/logos/algorithm-ai-email.png" : newsletter?.imageUrl || "";
	if (!logo) return "";
	if (/^https:\/\//.test(logo)) return logo;
	return baseUrl ? `${String(baseUrl).replace(/\/$/, "")}${logo.startsWith("/") ? logo : `/${logo}`}` : logo;
}

function wrapMarkdownBody({ bodyHtml, subject, previewText, footer, webUrl, author, theme, newsletterName = "", newsletterLogo = "", isWebVersion = false }) {
	// Normal style opens with the brand's black banner and tagline, like a masthead; Rundown keeps its own.
	const normalBanner = !isWebVersion && theme.emailStyle !== "rundown" && newsletterName === "The Algorithm AI" && newsletterLogo
		? `<tr><td align="center" style="padding:30px 24px 26px;background:#000000;border-radius:8px;color:#ffffff;"><img src="${escapeHtml(newsletterLogo)}" alt="The Algorithm AI" height="48" style="display:block;height:48px;width:auto;max-width:340px;margin:0 auto;border:0;"><div style="margin-top:14px;font-family:${theme.fonts.body};font-size:16px;line-height:1.4;font-weight:600;color:#ffffff;">AI news, <span style="color:#4d8dff;">without the noise.</span></div></td></tr><tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>`
		: "";
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
${headStyles(theme)}
${darkModeStyles(theme)}
</head>
<body class="${DARK.page}" style="margin:0;padding:0;background:${theme.background};">
${preheaderHtml(previewText)}
<table role="presentation" class="${DARK.page}" width="100%" cellpadding="0" cellspacing="0" style="background:${theme.background};">
<tr><td align="${theme.align}" style="padding:${theme.padding};">
<table role="presentation" class="${DARK.text}" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${theme.fonts.body};font-size:16px;line-height:${theme.lineHeight};color:${theme.text};">
${normalBanner}${isWebVersion || theme.emailStyle !== "rundown" ? "" : `<tr><td align="center" style="padding:20px 24px;background:#000000;border-radius:12px;color:#ffffff;font-size:26px;font-weight:800;letter-spacing:-0.02em;">${newsletterLogo ? `<img src="${escapeHtml(newsletterLogo)}" alt="${escapeHtml(newsletterName || "Newsletter")}" height="44" style="display:block;height:44px;width:auto;max-width:320px;margin:0 auto;border:0;">` : escapeHtml(newsletterName || "Newsletter")}</td></tr><tr><td style="height:12px;font-size:0;line-height:0;">&nbsp;</td></tr>`}${topRowHtml({ webUrl, author, theme })}${theme.emailStyle !== "rundown" ? `<tr><td class="body">${bodyHtml}</td></tr>` : `<tr><td class="body email-boxbody" style="padding:20px 20px 8px;border:2px solid #111111;border-radius:12px;background:#ffffff;color:#111111;">${bodyHtml}</td></tr>`}
${footer ? `${theme.emailStyle !== "rundown" ? "" : `<tr><td style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>`}${footer}` : ""}
</table>
</td></tr>
</table>
</body>
</html>`;
}

// The editor's preview of an HTML block (components/BlockHtml.jsx): cleaned as emails clean it, in the newsletter's
// email design. null when nothing of it is left.
export function renderBlockPreview(html, newsletter) {
	const block = cleanBlockHtml(html);
	if (!block) return null;
	const theme = getEmailTheme(resolveTheme(newsletter?.theme));
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light">
<base target="_blank">
${headStyles(theme)}
</head>
<body style="margin:0;background:${theme.background};font-family:${theme.fonts.body};font-size:16px;line-height:${theme.lineHeight};color:${theme.text};">
<div class="body" style="display:flow-root;">${themeInlineStyles(block, theme)}</div>
</body>
</html>`;
}

// Generated HTML (an issue built by another app) keeps its own design, theme aside, and gets the footer appended.
function withFooter({ html, newsletter, unsubscribeUrl, previewText, webUrl, author }) {
	const footer = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:0 20px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${FONT_STACK};">${footerHtml({ newsletter, unsubscribeUrl, theme: DEFAULT_EMAIL_THEME })}</table></td></tr></table>`;
	// Its column width is unknown, so the byline and the link sit centered above it.
	const byline = author
		? `<div style="padding:12px 16px 0;text-align:center;font-family:${FONT_STACK};font-size:13px;line-height:24px;">${bylineHtml(author, DEFAULT_EMAIL_THEME.muted)}</div>`
		: "";
	const readOnline = webUrl
		? `<div style="padding:${author ? 4 : 12}px 16px 0;text-align:center;font-family:${FONT_STACK};font-size:12px;line-height:1.4;">${readOnlineLink(webUrl)}</div>`
		: "";
	const top = `${preheaderHtml(previewText)}${byline}${readOnline}`;
	// Only a <body before the last ">" can match; when one does, so does the first, where the replace stops.
	const hasBody = /<body[^>]*>/i.test(html.slice(0, html.lastIndexOf(">") + 1));
	const withTop = hasBody ? html.replace(/<body[^>]*>/i, (match) => `${match}${top}`) : `${top}${html}`;
	if (withTop.includes(UNSUBSCRIBE_PLACEHOLDER)) return withTop;
	return /<\/body>/i.test(withTop) ? withTop.replace(/<\/body>/i, `${footer}</body>`) : `${withTop}${footer}`;
}

// HTML issues built elsewhere may rely on their own site's CSS to keep images inside the column.
export function withResponsiveImages(html) {
	const style = "<style>img{max-width:100%;height:auto}</style>";
	return beforeLastTagEnd(html, (part) => part.replace(/<head([^>]*)>/i, (head) => `${head}${style}`));
}

export function renderEmail({
	format = "markdown",
	markdown: source = "",
	html = "",
	subject = "",
	previewText = "",
	newsletter,
	unsubscribeUrl = UNSUBSCRIBE_PLACEHOLDER,
	// The issue's archive page, linked at the top of the email.
	webUrl = null,
	// Public archive pages: same design, no subscriber footer.
	isWebVersion = false,
	// Where the theme's fonts are served from: the app's URL in sent emails, the page's own host in previews.
	fontBaseUrl = "",
	// The byline, { name, imageUrl }, when the issue's author shows in emails (getAuthorByline). Pages show their own.
	author = null,
}) {
	const readOnlineUrl = isWebVersion ? null : webUrl;
	const byline = isWebVersion || !author?.name ? null : author;
	if (format === "html") {
		const filled = fillFields(html, { subject, previewText });
		const rendered = isWebVersion
			? beforeLastTagEnd(filled, (part) => replaceElements(part, EMAIL_ONLY_ELEMENT))
			: withFooter({ html: filled, newsletter, unsubscribeUrl, previewText, webUrl: readOnlineUrl, author: byline });
		const text = htmlToText(rendered.replaceAll(UNSUBSCRIBE_PLACEHOLDER, unsubscribeUrl));
		return { html: rendered, text, bytes: byteLength(rendered) };
	}

	const baseTheme = getEmailTheme(resolveTheme(newsletter?.theme), fontBaseUrl);
	const theme =
		baseTheme.emailStyle !== "rundown"
			? baseTheme
			: { ...baseTheme, background: "#ffffff", text: "#111111", heading: "#111111", muted: "#52525b", faint: "#71717a", border: "#111111", surface: "#ffffff", quote: "#27272a", link: "#2563eb", button: "#2563eb", buttonText: "#ffffff", gap: 12, lineHeight: 1.55, padding: "20px 12px", radius: { ...baseTheme.radius, image: 8, box: 12, button: 8 } };
	let bodyHtml = themeInlineStyles(format === "rich" ? richEmailBody(html, theme) : drawButtons(parseMarkdown(source), theme), theme);
	if (theme.emailStyle === "rundown") bodyHtml = styleStepHeadings(bodyHtml);
	// A saved hero of the old square mark would duplicate the masthead banner.
	if (newsletter?.name === "The Algorithm AI") {
		if (newsletter?.imageUrl) {
			bodyHtml = bodyHtml.replace(/<img\b[^>]*>/gi, (tag) => (tag.includes(escapeHtml(newsletter.imageUrl)) || tag.includes(newsletter.imageUrl) ? "" : tag));
		}
		const base = fontBaseUrl ? String(fontBaseUrl).replace(/\/$/, "") : "";
		const gif = (file, alt) => `<p><img src="${base}/welcome/${file}" alt="${alt}" style="display:block;max-width:100%;height:auto;margin:12px auto;border-radius:8px;"></p>`;
		// Saved welcome callouts become the animated instruction GIFs.
		bodyHtml = bodyHtml
			.replaceAll("thealgorithma i", "thealgorithmai")
			.replaceAll("thealgorithma.com", "thealgorithmai.com")
			.replace(/<div\b[^>]*>(?:(?!<\/div>)[\s\S])*?Promotions \/ Spam(?:(?!<\/div>)[\s\S])*?<\/div>/i, gif("gmail-primary.gif", "Move this email to Primary"))
			.replace(/<div\b[^>]*>(?:(?!<\/div>)[\s\S])*?Contacts → Add(?:(?!<\/div>)[\s\S])*?<\/div>/i, gif("gmail-contacts.gif", "Add the sender to contacts"))
			// Follow links live in the footer only.
			.replace(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?Follow along:(?:(?!<\/p>)[\s\S])*?<\/p>/i, "");
	}
	const footer = isWebVersion ? "" : footerHtml({ newsletter, unsubscribeUrl, theme, baseUrl: fontBaseUrl });
	const rendered = wrapMarkdownBody({ bodyHtml, subject, previewText, footer, webUrl: readOnlineUrl, author: byline, theme, newsletterName: newsletter?.name, newsletterLogo: resolveLogo(newsletter, fontBaseUrl), isWebVersion });
	const readOnlineText = readOnlineUrl ? `Read online: ${readOnlineUrl}\n\n` : "";
	const bylineText = byline ? `By ${byline.name}\n\n` : "";
	const text = isWebVersion
		? htmlToText(bodyHtml)
		: `${readOnlineText}${bylineText}${htmlToText(bodyHtml)}\n\n${footerText({ newsletter, unsubscribeUrl })}`;
	return { html: rendered, text, bytes: byteLength(rendered) };
}

function byteLength(value) {
	return new TextEncoder().encode(value).length;
}
