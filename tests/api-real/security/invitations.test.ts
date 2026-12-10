/**
 * Joining an organisation by invitation (doc 15 R6.6, gap 8), through the routes against the real database.
 *
 * Inviting answers the same for every address (a password account, a Google account, a switched-off account, no
 * account), so it says nothing about who has an LCAPIX account; nobody joins until they accept; accepting needs both
 * the emailed link and a sign-in with the invited email; a link ends once (accepted, declined, cancelled, replaced or
 * a week old); only the owner invites or cancels an admin; the security log tells both sides.
 */
import { describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { sql, sqlOne } from '../support/db';
import { googleCallback } from '../support/google';
import { emailsTo, lastEmail, linkToken } from '../support/mail';
import { inviteAndAccept, invitationTokenFor } from '../support/orgs';
import { createUser, deactivate, uniqueEmail, type TestUser } from '../support/users';

const invite = (from: TestUser, email: string, org_role: 'admin' | 'accountant' | 'member' = 'member') =>
  api.post('/api/orgs/members', { token: from.token, json: { email, org_role } });
const accept = (token: string, as?: TestUser) => api.post('/api/invitations/accept', { token: as?.token, json: { token } });
const peek = (token: string) => api.post('/api/invitations/peek', { json: { token } });
const decline = (token: string) => api.post('/api/invitations/decline', { json: { token } });
const pending = async (u: TestUser) => expectStatus(await api.get('/api/orgs/invitations', { token: u.token }), 200, 'invitations').json.invitations as any[];
const members = async (u: TestUser) => expectStatus(await api.get('/api/orgs/members', { token: u.token }), 200, 'members').json.members as any[];
const currentOrg = async (u: TestUser) => expectStatus(await api.get('/api/orgs', { token: u.token }), 200, 'orgs').json.current;
const log = async (u: TestUser) => expectStatus(await api.get('/api/auth/security-events', { token: u.token }), 200, 'log').json.events as any[];

describe('inviting says nothing about who has an account', () => {
  it('a password account, a Google account, a switched-off account and no account all get the same 202, and each an email', async () => {
    const owner = await createUser('invowner1', { company: 'Invitation Plating' });
    const withPassword = await createUser('invpw');
    const googleEmail = uniqueEmail('invgoogle');
    await googleCallback({ email: googleEmail });
    const off = await createUser('invoff');
    await deactivate(off);
    const nobody = uniqueEmail('invnobody');

    const answers = [];
    for (const email of [withPassword.email, googleEmail, off.email, nobody]) {
      const r = expectStatus(await invite(owner, email), 202, email);
      answers.push({ keys: Object.keys(r.json).sort(), inv: Object.keys(r.json.invitation).sort(), message: r.json.message.replace(email, '<email>') });
    }
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect(answers[0].message).toBe('Invitation sent to <email>. They join when they accept it; the link works for 7 days.');
    for (const email of [withPassword.email, googleEmail, off.email, nobody]) {
      const mail = await lastEmail(email, 'org_invitation');
      expect(mail.subject).toMatch(/^Join .+ on LCAPIX$/);
      expect(mail.links.some((l) => new URL(l).pathname === '/invite')).toBe(true);
    }
    // Invited is not joined.
    expect((await members(owner)).map((m) => m.email)).toEqual([owner.email]);
    expect((await pending(owner)).map((i) => i.email).sort()).toEqual([withPassword.email, googleEmail, off.email, nobody].sort());
  });

  it('the table keeps only the link\'s SHA-256, never the token', async () => {
    const owner = await createUser('invowner2');
    const u = await createUser('invhash');
    expectStatus(await invite(owner, u.email), 202, 'invite');
    const token = await invitationTokenFor(u.email);
    const rows = await sql<any>('SELECT token_hash FROM org_invitations WHERE email = ?', [u.email]);
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});

describe('accepting needs the link and the invited account', () => {
  it('the link alone (no sign-in) is 401; another account is 403 and the invitation stays open; the right account joins once', async () => {
    const owner = await createUser('invowner3', { company: 'Accept Plating' });
    const joiner = await createUser('invjoiner');
    const other = await createUser('invother');
    const org = await currentOrg(owner);
    expectStatus(await invite(owner, joiner.email, 'accountant'), 202, 'invite');
    const token = await invitationTokenFor(joiner.email);

    const seen = expectStatus(await peek(token), 200, 'peek').json.invitation;
    expect(seen).toMatchObject({ org_name: org.org_name, org_role: 'accountant', email: joiner.email });

    expect((await accept(token)).status).toBe(401);
    const wrong = await accept(token, other);
    expect(wrong.status).toBe(403);
    expect(wrong.json.code).toBe('wrong_account');
    expect(wrong.json.error).toContain(joiner.email);
    expect((await pending(owner)).map((i) => i.email)).toEqual([joiner.email]);

    const joined = expectStatus(await accept(token, joiner), 200, 'accept').json.org;
    expect(joined).toEqual({ org_id: org.org_id, org_name: org.org_name, org_role: 'accountant' });
    // It is now the organisation they act for, in the invited role.
    expect(await currentOrg(joiner)).toMatchObject({ org_id: org.org_id, org_role: 'accountant' });
    expect((await members(owner)).find((m) => m.email === joiner.email)).toMatchObject({ org_role: 'accountant' });
    expect(await pending(owner)).toEqual([]);

    const again = await accept(token, joiner);
    expect(again.status).toBe(400);
    expect(again.json.code).toBe('link_dead');
    expect((await peek(token)).status).toBe(400);
  });

  it('the email matches without regard to case', async () => {
    const owner = await createUser('invowner4');
    const joiner = await createUser('invcase');
    expectStatus(await invite(owner, joiner.email.toUpperCase()), 202, 'invite in capitals');
    const token = linkToken(await lastEmail(joiner.email, 'org_invitation'));
    expectStatus(await accept(token, joiner), 200, 'accept');
  });

  it('someone already in the organisation is 409 (the inviter sees the member list anyway)', async () => {
    const owner = await createUser('invowner5');
    const joiner = await createUser('invtwice');
    await inviteAndAccept(owner, joiner, 'member');
    const r = await invite(owner, joiner.email, 'accountant');
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('They belong to this organisation already: change their role instead');
  });
});

describe('a link ends once', () => {
  it('inviting again replaces the open invitation: the old link is dead, the new one works, in the new role', async () => {
    const owner = await createUser('invowner6');
    const joiner = await createUser('invagain');
    expectStatus(await invite(owner, joiner.email, 'member'), 202, 'first');
    const first = await invitationTokenFor(joiner.email);
    expectStatus(await invite(owner, joiner.email, 'accountant'), 202, 'second');
    const second = await invitationTokenFor(joiner.email);
    expect(second).not.toBe(first);
    expect((await pending(owner)).map((i) => [i.email, i.org_role])).toEqual([[joiner.email, 'accountant']]);
    expect((await accept(first, joiner)).json.code).toBe('link_dead');
    expect(expectStatus(await accept(second, joiner), 200, 'second link').json.org.org_role).toBe('accountant');
  });

  it('cancelled: the link is dead and the list empty; cancelling twice is 404', async () => {
    const owner = await createUser('invowner7');
    const joiner = await createUser('invcancel');
    expectStatus(await invite(owner, joiner.email), 202, 'invite');
    const token = await invitationTokenFor(joiner.email);
    const [inv] = await pending(owner);
    expectStatus(await api.delete(`/api/orgs/invitations/${inv.invitation_id}`, { token: owner.token }), 200, 'cancel');
    expect(await pending(owner)).toEqual([]);
    expect((await accept(token, joiner)).json.code).toBe('link_dead');
    expect((await api.delete(`/api/orgs/invitations/${inv.invitation_id}`, { token: owner.token })).status).toBe(404);
  });

  it('a week old: not listed, and the link is dead', async () => {
    const owner = await createUser('invowner8');
    const joiner = await createUser('invold');
    expectStatus(await invite(owner, joiner.email), 202, 'invite');
    const token = await invitationTokenFor(joiner.email);
    const [inv] = await pending(owner);
    expect(new Date(inv.expires_at).getTime() - new Date(inv.created_at).getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    await sql(`UPDATE org_invitations SET created_at = created_at - interval '8 days', expires_at = expires_at - interval '8 days' WHERE invitation_id = ?`, [inv.invitation_id]);
    expect(await pending(owner)).toEqual([]);
    expect((await peek(token)).json.code).toBe('link_dead');
    expect((await accept(token, joiner)).json.code).toBe('link_dead');
  });

  it('a month after it ends or expires, the row and its address go when the organisation next invites', async () => {
    const owner = await createUser('invowner13');
    const [old1, old2, fresh] = [uniqueEmail('invold1'), uniqueEmail('invold2'), uniqueEmail('invfresh')];
    expectStatus(await invite(owner, old1), 202, 'old one');
    expectStatus(await invite(owner, old2), 202, 'old two');
    await sql(`UPDATE org_invitations SET created_at = now() - interval '40 days', expires_at = now() - interval '33 days' WHERE email = ?`, [old1]);
    await sql(`UPDATE org_invitations SET created_at = now() - interval '40 days', expires_at = now() - interval '33 days', cancelled_at = now() - interval '35 days' WHERE email = ?`, [old2]);
    expectStatus(await invite(owner, fresh), 202, 'a new one');
    const left = await sql<any>(`SELECT email FROM org_invitations WHERE email IN (?, ?, ?)`, [old1, old2, fresh]);
    expect(left.map((r) => r.email)).toEqual([fresh]);
  });

  it('declined with the link alone: nobody joins, the link is dead, and the inviter\'s log says so', async () => {
    const owner = await createUser('invowner9', { fullName: 'Owner Nine' });
    const joiner = await createUser('invdecline');
    const org = await currentOrg(owner);
    expectStatus(await invite(owner, joiner.email, 'accountant'), 202, 'invite');
    const token = await invitationTokenFor(joiner.email);
    expectStatus(await decline(token), 200, 'decline');
    expect((await decline(token)).json.code).toBe('link_dead');
    expect((await accept(token, joiner)).json.code).toBe('link_dead');
    expect((await members(owner)).map((m) => m.email)).toEqual([owner.email]);
    const declined = (await log(owner)).find((e) => e.kind === 'invitation.declined');
    expect(declined).toMatchObject({ about_you: true, organisation: org.org_name, details: { org_id: org.org_id, role: 'accountant', email: joiner.email } });
  });

  it('a made-up or malformed link is the same 400 link_dead everywhere', async () => {
    const u = await createUser('invfake');
    for (const token of ['x'.repeat(43), 'short', '']) {
      expect((await peek(token)).json.code).toBe('link_dead');
      expect((await accept(token, u)).json.code).toBe('link_dead');
      expect((await decline(token)).json.code).toBe('link_dead');
    }
  });
});

describe('who may invite and cancel', () => {
  it('only the owner invites or cancels an admin; an admin invites and cancels the rest; an accountant does neither', async () => {
    const owner = await createUser('invowner10');
    const admin = await createUser('invadmin');
    const accountant = await createUser('invacct');
    await inviteAndAccept(owner, admin, 'admin');
    await inviteAndAccept(owner, accountant, 'accountant');

    const adminInvite = await invite(admin, uniqueEmail('invadmin2'), 'admin');
    expect(adminInvite.status).toBe(403);
    expect(adminInvite.json.error).toBe('Only the owner makes an admin');
    expectStatus(await invite(admin, uniqueEmail('invmember'), 'member'), 202, 'admin invites a member');
    expectStatus(await invite(owner, uniqueEmail('invadmin3'), 'admin'), 202, 'owner invites an admin');
    const list = await pending(admin);
    const forAdmin = list.find((i) => i.org_role === 'admin');
    const forMember = list.find((i) => i.org_role === 'member');
    expect((await api.delete(`/api/orgs/invitations/${forAdmin.invitation_id}`, { token: admin.token })).status).toBe(403);
    expectStatus(await api.delete(`/api/orgs/invitations/${forMember.invitation_id}`, { token: admin.token }), 200, 'admin cancels a member invitation');

    expect((await invite(accountant, uniqueEmail('invbyacct'))).status).toBe(403);
    expect((await api.get('/api/orgs/invitations', { token: accountant.token })).status).toBe(403);
    expect((await api.delete(`/api/orgs/invitations/${forAdmin.invitation_id}`, { token: accountant.token })).status).toBe(403);
  });

  it('another organisation cannot see or cancel these invitations', async () => {
    const owner = await createUser('invowner11');
    const stranger = await createUser('invstranger');
    expectStatus(await invite(owner, uniqueEmail('invtarget')), 202, 'invite');
    const [inv] = await pending(owner);
    expect(await pending(stranger)).toEqual([]);
    expect((await api.delete(`/api/orgs/invitations/${inv.invitation_id}`, { token: stranger.token })).status).toBe(404);
    expect(await pending(owner)).toHaveLength(1);
  });

  it('at most 5 emails an hour reach one address, invitations included: the sixth is 429 and sends nothing', async () => {
    const target = uniqueEmail('invflood');
    const owners = [];
    for (let i = 0; i < 6; i++) owners.push(await createUser(`invflood${i}`));
    for (let i = 0; i < 5; i++) expectStatus(await invite(owners[i], target), 202, `invite ${i + 1}`);
    expect((await invite(owners[5], target)).status).toBe(429);
    expect((await emailsTo(target)).filter((e) => e.purpose === 'org_invitation')).toHaveLength(5);
    expect(await pending(owners[5])).toEqual([]);
  });
});

describe('the security log', () => {
  it('the inviter\'s invited and cancelled lines name the address typed; joining is in both logs', async () => {
    const owner = await createUser('invowner12', { fullName: 'Owner Twelve' });
    const joiner = await createUser('invlogjoin', { fullName: 'Joiner Twelve' });
    const gone = uniqueEmail('invloggone');
    const org = await currentOrg(owner);
    expectStatus(await invite(owner, gone), 202, 'invite');
    const [inv] = await pending(owner);
    expectStatus(await api.delete(`/api/orgs/invitations/${inv.invitation_id}`, { token: owner.token }), 200, 'cancel');
    await inviteAndAccept(owner, joiner, 'member');

    const mine = (await log(owner)).filter((e) => e.kind.startsWith('member.') || e.kind.startsWith('invitation.'));
    expect(mine.map((e) => [e.kind, e.about_you, e.other_person])).toEqual([
      ['invitation.accepted', true, 'Joiner Twelve'],
      ['member.invited', false, null],
      ['invitation.cancelled', false, null],
      ['member.invited', false, null],
    ]);
    expect(mine[2].details).toEqual({ org_id: org.org_id, role: 'member', email: gone });
    const theirs = (await log(joiner)).filter((e) => e.kind.startsWith('invitation.'));
    expect(theirs).toHaveLength(1);
    expect(theirs[0]).toMatchObject({ kind: 'invitation.accepted', about_you: false, other_person: 'Owner Twelve', details: { org_id: org.org_id, role: 'member', joined: true } });
    // The joining is audited as an org_members row made by the person who accepted.
    expect(await sqlOne(`SELECT user_id FROM audit_log WHERE table_name = 'org_members' AND record_id = ? AND action_type = 'create' ORDER BY log_id DESC LIMIT 1`, [joiner.id])).toEqual({ user_id: joiner.id });
  });
});
