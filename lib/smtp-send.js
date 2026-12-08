import "server-only";
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

// Minimal SMTP submission client for the self-hosted mail server
// (Sujon's addition, 2026-11-21). No dependencies: it speaks just
// enough SMTP to hand one message to our own server on port 587
// (STARTTLS) or 465 (implicit TLS) with AUTH PLAIN. The server
// itself does DKIM signing and delivery; this file only submits.
//
// Env: SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASS,
// SMTP_SECURE ("true" forces implicit TLS; default: TLS on 465).

const TIMEOUT_MS = 30_000;

function encodeHeaderText(value) {
	const text = String(value ?? "");
	// RFC 2047 encoded-word when the header is not plain ASCII.
	return /^[\x20-\x7e]*$/.test(text)
		? text
		: `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function base64Block(text) {
	const b64 = Buffer.from(String(text ?? ""), "utf8").toString("base64");
	return b64.replace(/.{76}(?=.)/g, "$&\r\n");
}

function buildMime({ from, to, replyTo, subject, html, text, headers, messageId, date }) {
	const boundary = `mc-${messageId.replace(/[^a-zA-Z0-9]/g, "")}`;
	const lines = [
		`From: ${from}`,
		`To: ${to}`,
		...(replyTo ? [`Reply-To: ${replyTo}`] : []),
		`Subject: ${encodeHeaderText(subject)}`,
		`Date: ${date}`,
		`Message-ID: <${messageId}>`,
		"MIME-Version: 1.0",
		...Object.entries(headers ?? {}).map(([name, value]) => `${name}: ${encodeHeaderText(value)}`),
		`Content-Type: multipart/alternative; boundary="${boundary}"`,
		"",
		`--${boundary}`,
		'Content-Type: text/plain; charset="UTF-8"',
		"Content-Transfer-Encoding: base64",
		"",
		base64Block(text ?? ""),
		`--${boundary}`,
		'Content-Type: text/html; charset="UTF-8"',
		"Content-Transfer-Encoding: base64",
		"",
		base64Block(html ?? ""),
		`--${boundary}--`,
		"",
	];
	return lines.join("\r\n");
}

// One connection, one message. Resolves with the server's final
// reply text; rejects with an Error carrying the SMTP code.
export async function submitSmtp({ from, to, replyTo, subject, html, text, headers, messageId }) {
	const host = process.env.SMTP_HOST;
	const user = process.env.SMTP_USER;
	const pass = process.env.SMTP_PASS;
	const port = Number(process.env.SMTP_PORT || 587);
	if (!host || !user || !pass) throw new Error("SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS)");

	const id = messageId || `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}@${envelopeAddress(from).split("@")[1] || host}`;
	const mime = buildMime({
		from,
		to,
		replyTo,
		subject,
		html,
		text,
		headers,
		messageId: id,
		date: new Date().toUTCString(),
	});

	const implicitTls = process.env.SMTP_SECURE === "true" || port === 465;
	let socket = implicitTls
		? tlsConnect({ host, port, servername: host })
		: netConnect({ host, port });
	socket.setTimeout(TIMEOUT_MS);

	let buffer = "";
	let waiter = null;
	const pending = [];
	socket.on("data", (chunk) => {
		buffer += chunk.toString("utf8");
		let idx;
		while ((idx = buffer.indexOf("\r\n")) >= 0) {
			const line = buffer.slice(0, idx);
			buffer = buffer.slice(idx + 2);
			if (waiter && /^\d{3}[ ]/.test(line)) {
				const done = waiter;
				waiter = null;
				done({ code: Number(line.slice(0, 3)), line, lines: [...pending, line] });
				pending.length = 0;
			} else if (/^\d{3}-/.test(line)) {
				pending.push(line);
			}
		}
	});

	const readReply = () =>
		new Promise((resolve, reject) => {
			waiter = resolve;
			socket.once("timeout", () => reject(new Error("SMTP timed out")));
			socket.once("error", reject);
		});
	const send = (command) => socket.write(`${command}\r\n`);
	const command = async (text, expect) => {
		send(text);
		const reply = await readReply();
		if (expect && reply.code !== expect) {
			throw Object.assign(new Error(`SMTP ${text.split(" ")[0]} failed: ${reply.line}`), { smtpCode: reply.code });
		}
		return reply;
	};

	try {
		const greeting = await readReply();
		if (greeting.code !== 220) {
			throw Object.assign(new Error(`SMTP greeting failed: ${greeting.line}`), { smtpCode: greeting.code });
		}

		const ehloName = envelopeAddress(from).split("@")[1] || "mail.thealgorithmai.com";
		await command(`EHLO ${ehloName}`, 250);

		if (!implicitTls) {
			await command("STARTTLS", 220);
			socket = tlsConnect({ socket, servername: host });
			// Re-wire the data pump on the upgraded socket.
			let buf2 = "";
			socket.on("data", (chunk) => {
				buf2 += chunk.toString("utf8");
				let i;
				while ((i = buf2.indexOf("\r\n")) >= 0) {
					const line = buf2.slice(0, i);
					buf2 = buf2.slice(i + 2);
					if (waiter && /^\d{3}[ ]/.test(line)) {
						const done = waiter;
						waiter = null;
						done({ code: Number(line.slice(0, 3)), line, lines: [...pending, line] });
						pending.length = 0;
					} else if (/^\d{3}-/.test(line)) {
						pending.push(line);
					}
				}
			});
			socket.setTimeout(TIMEOUT_MS);
			await command(`EHLO ${ehloName}`, 250);
		}

		const auth = Buffer.from(`\0${user}\0${pass}`, "utf8").toString("base64");
		await command(`AUTH PLAIN ${auth}`, 235);
		await command(`MAIL FROM:<${envelopeAddress(from)}>`, 250);
		await command(`RCPT TO:<${envelopeAddress(to)}>`, 250);
		await command("DATA", 354);
		const stuffed = mime.replace(/\r\n\./g, "\r\n..");
		socket.write(`${stuffed}\r\n.\r\n`);
		const final = await readReply();
		if (final.code !== 250) {
			throw Object.assign(new Error(`SMTP DATA failed: ${final.line}`), { smtpCode: final.code });
		}
		try {
			send("QUIT");
		} catch {}
		return { messageId: id, reply: final.line };
	} finally {
		socket.destroy();
	}
}

// "Name <a@b>" or a bare address -> the bare address.
function envelopeAddress(value) {
	const match = String(value).match(/<([^>]+)>/);
	return (match ? match[1] : String(value)).trim();
}
