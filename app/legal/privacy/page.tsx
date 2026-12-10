import { LegalShell } from '../legal-layout'
import { HOSTING, LEGAL_UPDATED, outsideAi } from '../facts'

export const metadata = { title: 'Privacy policy: LCAPIX' }
// Read at request time: the outside services listed are the ones this deployment's settings switch on.
export const dynamic = 'force-dynamic'

// Every statement of fact here traces to the code (checked 2026-12-10, doc 15 R6.12). The commitments in sections 6
// and 7 (the contact address and what is done on request) are Shreya's to confirm before launch.
export default function PrivacyPage() {
  const ai = outsideAi()
  return (
    <LegalShell eyebrow="PRIVACY" title="Privacy policy" effective={LEGAL_UPDATED}>
      <p>
        LCAPIX works out a plant&apos;s costs and environmental impacts from its own records. This policy says what
        data LCAPIX holds, what it is used for, who else handles it, and what you can do about it.
      </p>

      <h2>1. Data we hold</h2>
      <ul>
        <li>Your account: your name, your email address, and your password as a bcrypt hash (or your Google identity, if you sign in with Google).</li>
        <li>Your company&apos;s records: the files you add and what LCAPIX reads from them, and everything you enter.</li>
        <li>Your security log: when you signed in or out, from which address and browser, and changes to your password, second step and companies&apos; people.</li>
        <li>Server error reports, with email addresses masked and without request contents.</li>
      </ul>
      <p>LCAPIX runs no analytics and no advertising trackers, and its pages load no scripts from other sites.</p>

      <h2>2. What it is used for</h2>
      <ul>
        <li>Signing you in, and the emails that go with your account: confirming your address, resetting your password, telling you it was changed, and invitations to a company.</li>
        <li>Running the calculations you ask for.</li>
        <li>Keeping accounts safe: the security log and the limits on sign-in attempts.</li>
      </ul>
      <p>Your data is not sold, and it is not used to train models.</p>

      <h2>3. Who else handles it</h2>
      <ul>
        <li>
          {HOSTING
            ? `${HOSTING.app} runs the application and ${HOSTING.database} holds the database: everything above.`
            : 'The application host and the database host, named here before the service opens to the public: everything above.'}
        </li>
        <li>Resend sends LCAPIX&apos;s emails: your address and the email itself.</li>
        <li>Google, only if you sign in with Google: Google tells LCAPIX your verified address and name.</li>
        {ai.map((s) => (
          <li key={s.name}>
            {s.name}: {s.what} What is sent: {s.sent}
          </li>
        ))}
      </ul>
      {ai.length === 0 && <p>No outside AI service is used.</p>}

      <h2>4. How long it is kept</h2>
      <ul>
        <li>A company&apos;s records: until its owner deletes the company.</li>
        <li>Your security log: a year.</li>
        <li>Ended sessions, used or expired email links, and ended invitations: 30 days after they end.</li>
      </ul>

      <h2>5. What you can do</h2>
      <ul>
        <li>Change your name, password and second step, and read your security log, on your account page.</li>
        <li>
          As a company&apos;s owner, export everything it holds or delete it, on its People page. You type your password
          again for either.
        </li>
        <li>
          There is no button yet to delete your own account (your name, email and security log). Ask at the address
          below and it is done for you.
        </li>
      </ul>

      <h2>6. Contact</h2>
      <p>Questions about this policy, or a request about your data: privacy@lcapix.com.</p>
    </LegalShell>
  )
}
