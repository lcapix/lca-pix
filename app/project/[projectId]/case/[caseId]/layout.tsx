import type React from "react";

// The classic "New Component" modal (an intercepted /component/new) and its
// edit twin were removed on 2026-11-10 (demo review, screen 12): a step is
// added as a draft in the workspace's side panel.
export default function CaseLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
