'use client'
// The password typed again to confirm it is you (R6.10: deleting or exporting a company; R6.11: changing a second
// factor or the company's rule). An account that signs in with Google has no password: a sign-in within the last 10
// minutes stands in for it, so this says so instead.
export function ConfirmYou({ google, id, value, onChange }: { google: boolean; id: string; value: string; onChange: (v: string) => void }) {
  if (google) {
    return (
      <p style={{ margin: '8px 0 0' }}>
        Your account signs in with Google, so there is no password to type: this works within 10 minutes of signing in. If it is refused,
        sign out and sign in again with Google.
      </p>
    )
  }
  return (
    <>
      <label className="ds-label" htmlFor={id} style={{ margin: '8px 0 0' }}>
        Your password, to confirm it is you
      </label>
      <input id={id} type="password" className="ds-input" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="current-password" />
    </>
  )
}
