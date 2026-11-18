import type React from 'react'
import { WsShell } from '@/components/lcapix/workspace/ws'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <WsShell>{children}</WsShell>
}
