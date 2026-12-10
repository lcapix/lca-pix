import { LegalShell } from '../legal-layout'
import { HOSTING, LEGAL_UPDATED, outsideAi } from '../facts'

export const metadata = { title: 'Security: LCAPIX' }
// Read at request time: the outside services listed are the ones this deployment's settings switch on.
export const dynamic = 'force-dynamic'

// Every line here is something the code or the hosting does today (checked 2026-12-10 against v2-harden, doc 15
// R6.12). A claim goes on this page only once it is true. Planned work is not listed as done.
export default function SecurityPage() {
  const ai = outsideAi()
  return (
    <LegalShell eyebrow="SECURITY" title="Security" effective={LEGAL_UPDATED}>
      <p>This page says what LCAPIX does today to protect your data. It lists only what is in place now.</p>

      <h2>1. Hosting and the database</h2>
      <ul>
        <li>
          {HOSTING
            ? `The application runs on ${HOSTING.app}. Its database is Postgres, on ${HOSTING.database}.`
            : 'The application and its Postgres database are hosted by providers named here before the service opens to the public.'}
        </li>
        <li>
          Every connection uses HTTPS, and browsers are told to use HTTPS only (HSTS, two years, subdomains included).
        </li>
        <li>
          Each company&apos;s records are kept apart by the database itself (row-level security), as well as by the
          application. The application connects with a database role that cannot skip it, and its health check fails if
          it ever could.
        </li>
      </ul>

      <h2>2. Signing in</h2>
      <ul>
        <li>Passwords are hashed with bcrypt and are never stored as written.</li>
        <li>Google sign-in is optional, with state and PKCE checks, and only for a Google address Google has verified.</li>
        <li>
          A second step can be added to an account: an authenticator app or a passkey, with one-time recovery codes. A
          company can ask its owners, admins and accountants to use one; that rule is on for every company until its
          owner turns it off. Authenticator keys are sealed (AES-256-GCM) with keys kept outside the database.
        </li>
        <li>
          A password needs 8 characters, or 15 when it stands alone (no second step, and no company asking for one).
        </li>
        <li>
          A session lasts 1 hour without use and 24 hours at most. Signing out ends it on the server. Changing your
          password ends your other sessions; resetting it by email ends them all.
        </li>
        <li>
          Sign-in attempts are limited to 5 a minute, and new accounts to 3 an hour from one address.
        </li>
        <li>
          Your account page shows your security log: sign-ins and failed attempts, sign-outs, password and second-step
          changes, and changes to your companies&apos; people.
        </li>
      </ul>

      <h2>3. Who can see a company&apos;s work</h2>
      <ul>
        <li>
          Each person in a company has a role (admin, accountant or member), and the server checks it on every request,
          not only the screen. People join a company only by an invitation they accept.
        </li>
        <li>A company someone does not belong to answers &quot;not found&quot;, the same as one that does not exist.</li>
        <li>
          Only a company&apos;s owner can export everything it holds or delete it, and only after typing their password
          again.
        </li>
      </ul>

      <h2>4. Files</h2>
      <ul>
        <li>
          Uploads are limited to known file types, checked by their content as well as their name. One file can be 40 MB;
          a company keeps up to 250 MB of files unless LCAPIX raises its limit; one drop takes up to 50 files.
        </li>
        <li>
          Scanned documents are read (OCR) and sorted by a local model on LCAPIX&apos;s own services server, not sent to
          an outside service.
        </li>
      </ul>

      <h2>5. Outside AI services</h2>
      {ai.length ? (
        <ul>
          {ai.map((s) => (
            <li key={s.name}>
              <strong>{s.name}.</strong> {s.what} What is sent: {s.sent}
            </li>
          ))}
          <li>Every number in a description is checked against the run before you see it; a reply with any other number is discarded.</li>
        </ul>
      ) : (
        <p>None. No outside AI service is used, and nothing is sent anywhere for AI.</p>
      )}

      <h2>6. How the application is built and checked</h2>
      <ul>
        <li>Before a release, the type check, the test suites and a scan for leaked secrets run.</li>
        <li>Costly actions (runs, file reads, exports, AI requests) are limited per person.</li>
        <li>Pages are sent with security headers, including a content security policy with a fresh script nonce for every request.</li>
        <li>Server errors reach a person through error monitoring; their reports leave out email addresses and request contents.</li>
      </ul>

      <h2>7. What is kept, and for how long</h2>
      <ul>
        <li>A company&apos;s records are kept until its owner deletes the company.</li>
        <li>The security log is kept for a year.</li>
        <li>Ended sessions, used or expired email links, and ended invitations are deleted 30 days after they end.</li>
      </ul>

      <h2>8. Reporting a problem</h2>
      <p>
        Found a vulnerability? Email security@lcapix.com. We acknowledge within 24h, fix or mitigate within 7 days for
        critical issues, and credit you in the changelog if you&apos;d like.
      </p>
    </LegalShell>
  )
}
