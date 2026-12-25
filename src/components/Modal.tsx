import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

/** Native dialog: focus trap, Escape and the inert background come from the browser. */
export default function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const el = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => { if (el.current && !el.current.open) el.current.showModal() }, [])

  return (
    <dialog ref={el} className="modal" aria-labelledby={id} onClose={onClose}
      onClick={(e) => { if (e.target === el.current) el.current.close() }}>
      <div className="modal-body">
        <header className="modal-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => el.current?.close()}><X aria-hidden="true" /></button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
