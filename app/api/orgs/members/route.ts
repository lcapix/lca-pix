// GET, POST /api/orgs/members: who belongs to the current organisation and in
// which role (V2 Phase 8), and inviting a person by email (doc 15 R6.6, gap 8):
// an admin, the accountant (the books, not the organisation) or a member. The
// owner or an admin; only the owner invites an admin.
//
// POST answers the same 202 "Invitation sent" whatever the address (an account
// or none), and the email goes after the reply: nothing here tells the inviter
// who has an LCAPIX account. The person joins only by accepting from the email
// (POST /api/invitations/accept). Someone already in the organisation gets 409:
// the inviter can see the member list anyway.

import { NextRequest, NextResponse } from 'next/server';
import { RATE_LIMITS, enforceRateLimit, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { internalError, readJson } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { ensureOrg } from '@/lib/org';
import { listMembers, MemberError } from '@/lib/org-members';
import { invitationEmail, invite } from '@/lib/org-invitations';
import { EMAIL_NOT_SET_UP, appUrl, deliver, getMailer } from '@/lib/email';
import { queryOne } from '@/lib/db-helpers';
import { noteRefusal } from '@/lib/security-events';
import { parseBody } from '@/lib/ledger/requests';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

const Body = z.object({ email: z.string().trim().min(3).max(100), org_role: z.enum(['admin', 'accountant', 'member']) }).strict();
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const ONLY = "Only the organisation's owner or an admin manages its people";

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    return NextResponse.json({ success: true, members: await listMembers(org.org_id) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('org members', 'Could not read the members', error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    // Each address invited counts (doc 15 gap 8, R6.3): 200 an hour per person, as on a project's people.
    const limited = await enforceRateLimit(RATE_LIMITS.memberLookups, [userId]);
    if (limited) return limited;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const email = parsed.data.email;
    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: 'Enter an email like name@company.com.', field: 'email' }, { status: 400 });

    const mailer = getMailer();
    const base = appUrl(request);
    if (!mailer || !base) return NextResponse.json({ error: EMAIL_NOT_SET_UP }, { status: 503 });
    // At most 5 emails an hour to one address, whoever sends them (R6.5's limit), failing closed.
    let refusal: Promise<void> = Promise.resolve();
    const note = (policy: RateLimitPolicy) => (r: RateLimitResult) => { refusal = noteRefusal(policy, r, { userId, request }); };
    const flooded = await enforceRateLimit(RATE_LIMITS.emailTo, [email.toLowerCase()], undefined, note(RATE_LIMITS.emailTo));
    await refusal;
    if (flooded) return flooded;

    const { raw, invitation } = await invite(org.org_id, { userId, role: org.org_role }, parsed.data, request);
    const me = await queryOne<any>('SELECT full_name, username FROM account WHERE id = ?', [userId]);
    deliver(mailer, invitationEmail(invitation.email, base, raw, { orgName: org.org_name, inviterName: me?.full_name ?? me?.username, role: invitation.org_role }));
    return NextResponse.json(
      { success: true, invitation, message: `Invitation sent to ${invitation.email}. They join when they accept it; the link works for 7 days.` },
      { status: 202 },
    );
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof MemberError) return NextResponse.json({ error: error.message }, { status: error.status });
    return internalError('org members', 'Could not send the invitation', error);
  }
}
