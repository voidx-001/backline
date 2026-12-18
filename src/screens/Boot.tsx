import { useEffect, useState } from 'react'
import { useScramble } from '../lib/useScramble'

const STEPS = [
  'mounting secure channel',
  'generating session entropy',
  'stripping identifiers',
  'phone / email: none required',
  'e2e cipher suite: libsodium',
  'trackers: 0',
]

export default function Boot({ onDone }: { onDone: () => void }) {
  const [n, setN] = useState(0)
  const title = useScramble('BACKLINE', 800)

  useEffect(() => {
    if (n > STEPS.length) {
      const t = setTimeout(onDone, 450)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setN(n + 1), n === 0 ? 700 : 260)
    return () => clearTimeout(t)
  }, [n, onDone])

  const pct = Math.min(100, Math.round((n / STEPS.length) * 100))

  return (
    <div className="h-full flex items-center justify-center p-6 select-none" onClick={onDone}>
      <div className="w-full max-w-sm space-y-5">
        <div>
          <h1 className="text-4xl font-bold tracking-[0.3em] glow">{title}</h1>
          <p className="text-xs text-term-dim tracking-widest mt-1">v1.0 // SYSTEM INITIALIZATION</p>
        </div>

        <div className="space-y-1 text-xs min-h-[9rem]">
          {STEPS.slice(0, n).map((s) => (
            <p key={s} className="flex justify-between gap-4">
              <span className="text-term-dim">&gt; {s}</span>
              <span className="glow">[ OK ]</span>
            </p>
          ))}
          {n <= STEPS.length && <span className="cursor" />}
        </div>

        <div className="space-y-1">
          <div className="bar"><span style={{ width: `${pct}%` }} /></div>
          <p className="text-[10px] text-term-dim text-right">{pct}% · tap to skip</p>
        </div>
      </div>
    </div>
  )
}
