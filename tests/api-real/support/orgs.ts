/**
 * Joining an organisation the way a person does (doc 15 R6.6): its owner or an admin invites them by email, and they
 * accept from the link in that email while signed in as themselves. Accepting makes it the organisation they act for.
 */
import { api, expectStatus } from './api';
import { lastEmail, linkToken } from './mail';
import type { TestUser } from './users';

export type InvitedRole = 'admin' | 'accountant' | 'member';

/** The newest invitation email's token for this address. */
export async function invitationTokenFor(email: string): Promise<string> {
  return linkToken(await lastEmail(email, 'org_invitation'));
}

/** `inviter` invites `user` into the organisation they act for, as `role`, and `user` accepts: the organisation joined. */
export async function inviteAndAccept(inviter: Pick<TestUser, 'token'>, user: TestUser, role: InvitedRole) {
  expectStatus(await api.post('/api/orgs/members', { token: inviter.token, json: { email: user.email, org_role: role } }), 202, `invite ${role}`);
  const token = await invitationTokenFor(user.email);
  return expectStatus(await api.post('/api/invitations/accept', { token: user.token, json: { token } }), 200, `accept ${role}`).json.org as {
    org_id: number;
    org_name: string;
    org_role: string;
  };
}
