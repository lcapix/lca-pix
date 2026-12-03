import { redirect } from 'next/navigation'

// Home is the new screens (plan 08 P4): /home opens the workspace's Home (HOME-1). V2's studies are on Products: Studies.
export default function HomePage() {
  redirect('/w')
}
