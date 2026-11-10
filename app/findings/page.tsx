import { redirect } from 'next/navigation'

// V2 has no Findings page (Shreya, 2026-11-10: the placeholder is removed). An
// old link or bookmark lands on Home.
export default function FindingsPage() {
  redirect('/home')
}
