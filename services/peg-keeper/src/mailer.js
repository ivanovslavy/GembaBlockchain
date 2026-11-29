// Alert mail for the peg keeper — the same relay and sender as the other chain listeners on .162:
// mail.gembamail.com:587 as testnet@gembachain.io → alerts@gembamail.com. Credentials only from the environment
// (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, MAIL_TO); never logged. No SMTP_HOST → mail off (logged).
// Rules: mail when ALERT_AFTER (3) cycles in a row had errors; then at most one reminder per ALERT_REPEAT_MIN (60);
// one "recovered" mail when a clean cycle follows. A mail failure is logged and never stops the keeper.
import nodemailer from "nodemailer";
import os from "node:os";

const env = process.env;
const after = Number(env.ALERT_AFTER || 3);
const repeatMs = Number(env.ALERT_REPEAT_MIN || 60) * 60_000;
let transport = null, alerting = false, lastSent = 0;

function tx() {
  if (!env.SMTP_HOST) return null;
  if (!transport) {
    const port = Number(env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } });
  }
  return transport;
}

async function send(subject, text) {
  const t = tx();
  if (!t) { console.error(`mail off (no SMTP_HOST) — NOT sent: ${subject}`); return; }
  try {
    await t.sendMail({ from: env.MAIL_FROM || env.SMTP_USER, to: env.MAIL_TO || "alerts@gembamail.com", subject, text });
    console.log(`mail sent: ${subject}`);
  } catch (e) { console.error(`🔴 mail FAILED (${subject}): ${e.message}`); }
}

const body = (r) => [
  `Host: ${os.hostname()} · service gemba-peg-keeper · peg ${env.PEG}`,
  `Time: ${r.at}`, `Cycles in a row with errors: ${r.consecutiveFailingCycles}`, "",
  "Errors:", ...(r.errors || []).map((e) => `  - ${e}`), "",
  `Rate: ${JSON.stringify(r.rate || null)}`, `GembaPeg GMB reserve: ${r.gmbReserve ?? "?"} · keeper gas: ${r.gas ?? "?"} GMB`,
  "", "Status: /opt/gemba-peg-keeper/data/status.json · logs: journalctl -u gemba-peg-keeper",
].join("\n");

/** Call once per cycle with the cycle report. */
export async function alertOnReport(r) {
  const failing = (r.errors || []).length > 0;
  if (failing && r.consecutiveFailingCycles >= after && (!alerting || Date.now() - lastSent >= repeatMs)) {
    await send(`[GembaChain peg keeper] ERROR: ${r.errors[0]}`.slice(0, 180), body(r));
    alerting = true; lastSent = Date.now();
  } else if (!failing && alerting) {
    await send("[GembaChain peg keeper] recovered", `The peg keeper is healthy again (${r.at}).\n\n` + body(r));
    alerting = false;
  }
}

/** SMTP login check only — sends nothing. */
export async function verifyMail() { const t = tx(); if (!t) return "mail off (no SMTP_HOST)"; await t.verify(); return "smtp login ok"; }
