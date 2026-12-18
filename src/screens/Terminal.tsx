import type { ReactNode } from 'react'

/** Shared terminal-window frame used by every screen. */
export default function Terminal({ title, children, footer }: {
  title: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="min-h-full flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-sm bg-panel/80 backdrop-blur box-glow">
        <div className="flex items-center justify-between px-3 py-2 border-b border-term-faint text-[11px] text-term-dim">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-term shadow-[0_0_8px_#00ff66]" />
            {title}
          </span>
          <span className="flex items-center gap-1"><LockIcon /> E2E</span>
        </div>
        <div className="p-5 space-y-4">{children}</div>
        {footer && (
          <div className="px-3 py-2 border-t border-term-faint text-[10px] tracking-wider text-term-dim/80 uppercase">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

export function LockIcon({ className = 'w-3 h-3' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="4" y="11" width="16" height="10" rx="1" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}
