export default function AnswerBox({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <div className="field">
      <label htmlFor="answer">Your answer</label>
      <textarea id="answer" name="answer" rows={3} maxLength={500} value={value} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}
