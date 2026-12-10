// /profile (retired at doc 15 R6.5): its fields (name, country, company, role, use case, email, username, member
// since) live on Your account, /w/account, with the password change and the security log. The address keeps working
// for bookmarks and old links.
import { redirect } from 'next/navigation'

export default function Page() {
  redirect('/w/account')
}
