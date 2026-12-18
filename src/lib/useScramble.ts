import { useEffect, useState } from 'react'

const GLYPHS = '01ABCDEF#$%&*<>/\\|=+'

/** Text that "decrypts" from random glyphs into the real string. */
export function useScramble(text: string, ms = 900) {
  const [out, setOut] = useState(text.replace(/\S/g, '#'))

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOut(text)
      return
    }
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      const solved = Math.floor(p * text.length)
      setOut(
        text.split('').map((c, i) =>
          i < solved || c === ' ' ? c : GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
        ).join(''),
      )
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [text, ms])

  return out
}
