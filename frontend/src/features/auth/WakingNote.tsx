import { useEffect, useState } from 'react'

/**
 * Shown under a submit button while it is waiting. Quiet for a normal sign-in
 * (about two seconds); after a few seconds it explains that the free-plan server
 * is waking up, so a long wait does not look like a frozen form.
 */
export function WakingNote({ active }: { active: boolean }) {
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    if (!active) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(timer)
  }, [active])

  if (!active || !slow) return null
  return (
    <p role="status" className="mt-3 text-center text-sm text-slate-600">
      Waking up the server. This can take up to a minute after it has been idle. Please keep this
      page open.
    </p>
  )
}
