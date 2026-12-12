import { formatSentence } from "./format.js";
import { hasEmailBody, htmlParagraph } from "./newsletter-emails.js";

// Where the settings form starts a welcome email switched on with no subject and no content, in the editor's HTML. Only
// a prefill: saved welcome emails go out as they are (lib/sending-rules.js). welcome: as the form has it, { subject,
// previewText, format, content }. Rundown style starts from the full welcome structure: confirm box, steps with
// instruction pictures, follow buttons and an action plan, in the newsletter's own words once edited.
export function prefillWelcome(welcome, newsletter) {
	if (welcome.subject.trim() || hasEmailBody(welcome)) return welcome;
	const name = newsletter?.name?.trim() || "the newsletter";
	if (newsletter?.theme?.emailStyle === "rundown") {
		return { ...welcome, subject: "🎉 You're in! 3 quick steps", format: "rich", content: rundownWelcome(name, newsletter) };
	}
	const intro = [`Thanks for joining ${name}.`, formatSentence(newsletter?.description)].filter(Boolean).join(" ");
	return {
		...welcome,
		subject: `Welcome to ${name}`,
		format: "rich",
		content: [
			...(newsletter?.imageUrl ? [`<p><img src="${newsletter.imageUrl}" alt=""></p>`] : []),
			htmlParagraph(intro),
			htmlParagraph("The next issue lands in your inbox. Hit reply to say hi."),
		].join(""),
	};
}

function rundownWelcome(name, newsletter) {
	const base = newsletter?.appUrl ? String(newsletter.appUrl).replace(/\/$/, "") : "";
	return [
		htmlParagraph(`Hey, welcome aboard. 👋 Glad you're here — ${name} sorts the noise into a sharp five-minute read.`),
		`<div data-callout="confirm"><p><strong>You're subscribed.</strong> Three tiny setup moves below make sure every issue actually reaches you.</p></div>`,
		`<h2>Confirm your inbox</h2>`,
		`<h3>Step 1: Move us to Primary 📥</h3>`,
		htmlParagraph("If this landed in Promotions or Spam, drag it to Primary and star it."),
		`<p><img src="${base}/welcome/gmail-primary.gif" alt="Move this email to Primary"></p>`,
		`<h3>Step 2: Save our address ✅</h3>`,
		htmlParagraph("Add the sender to your contacts so nothing gets filtered."),
		`<p><img src="${base}/welcome/gmail-contacts.gif" alt="Add the sender to contacts"></p>`,
		`<h3>Step 3: Grab your free PDF</h3>`,
		htmlParagraph("100+ AI tools worth knowing about, in one free download."),
		`<div data-button=""><a href="https://newsletter.thealgorithmai.com/100-plus-ai-tools.pdf">Download the 100+ AI Tools PDF</a></div>`,
		`<h2>Your action plan</h2>`,
		`<div data-callout=""><ul><li>✓ Drag this email to Primary</li><li>✓ Save our address in contacts</li><li>✓ Download the free 100+ AI tools PDF</li></ul></div>`,
		htmlParagraph("See you in the next issue."),
		htmlParagraph(`— ${name}`),
	].join("");
}
