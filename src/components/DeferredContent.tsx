import React, { Suspense, useState } from 'react';

/** Load on first use, then retain the child's drafts and disclosure state. */
export function DeferredContent({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  if (!active && !visited) return null;
  return <Suspense fallback={active ? <div role="status" className="fixed bottom-4 right-4 z-[3000] rounded-lg bg-zinc-900 p-3 text-sm text-white">読み込み中…</div> : null}>{children}</Suspense>;
}
