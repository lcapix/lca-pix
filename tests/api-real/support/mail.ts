/**
 * The emails a test caused (doc 15 R6.5): lib/email.ts writes each to the outbox folder setup.ts made for this run.
 * Sending happens after a route answers, so every read waits for those sends first (settleMail).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { settleMail, type EmailPurpose } from '@/lib/email';

export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  purpose: EmailPurpose;
  links: string[];
  sent_at: string;
  file: string;
}

/** Every email sent to this address so far, oldest first. */
export async function emailsTo(to: string): Promise<SentEmail[]> {
  await settleMail();
  const dir = process.env.MAIL_OUTBOX_DIR as string;
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  return files
    .map((f) => ({ ...JSON.parse(readFileSync(path.join(dir, f), 'utf8')), file: f }) as SentEmail)
    .filter((e) => e.to.toLowerCase() === to.toLowerCase());
}

/** The newest email of this kind to this address; fails the test when there is none. */
export async function lastEmail(to: string, purpose: EmailPurpose): Promise<SentEmail> {
  const found = (await emailsTo(to)).filter((e) => e.purpose === purpose);
  if (!found.length) throw new Error(`no ${purpose} email to ${to}`);
  return found[found.length - 1];
}

/** The token in an email's link (?token=...). */
export function linkToken(email: SentEmail): string {
  const link = email.links.find((l) => l.includes('token='));
  if (!link) throw new Error(`no link with a token in the ${email.purpose} email`);
  return new URL(link).searchParams.get('token') as string;
}
