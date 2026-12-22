/**
 * Sends email to me, and only me, through Resend.
 *
 * Resend's shared address can only write to the account's owner. So even a leaked key
 * couldn't be used to email anyone else in my name.
 */
import type { Context } from "@netlify/functions";
import { EMAIL } from "../../src/config.ts";

interface Email {
  subject: string;
  text: string;
  /** Where my reply goes. */
  replyTo?: string;
}

export async function emailMe({ subject, text, replyTo }: Email, context: Context) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY isn't set.");

  const isPreview = context.deploy?.context !== "production";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "chrisrusselljr.com <onboarding@resend.dev>",
      to: EMAIL,
      subject: isPreview ? `[Preview] ${subject}` : subject,
      text,
      reply_to: replyTo,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}.`);
}
