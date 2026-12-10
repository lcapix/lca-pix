'use client'

// Security (doc 15 R6.4, R6.11): your second factor (authenticator app, passkeys, recovery codes), then your own
// security log, from the account menu. Yours, not the company's.
import { SecondFactorSection } from '@/components/lcapix/workspace/second-factor'
import { SecurityLog } from '@/components/lcapix/workspace/security-log'

export default function Page() {
  return (
    <>
      <SecondFactorSection />
      <SecurityLog />
    </>
  )
}
