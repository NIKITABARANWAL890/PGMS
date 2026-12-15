import { useEffect, useState } from 'react'

import { Button, Spinner } from '@/components/ui'

import { clearSession } from './authSlice'
import { useAppDispatch } from '@/hooks/redux'

/**
 * Shown while a reloaded page re-establishes the session.
 *
 * On the free hosting plan the API sleeps after a quiet spell, so the very first
 * request can take up to a minute. A bare spinner for that long looks like a
 * crash, so after a few seconds we say what is happening.
 */
export function RestoringSession({
  failed = false,
  onRetry,
}: {
  failed?: boolean
  onRetry?: () => void
}) {
  const dispatch = useAppDispatch()
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="flex h-full min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      {failed ? (
        <>
          <p className="text-base font-semibold text-slate-900">Could not reach the server</p>
          <p className="max-w-xs text-sm text-slate-600">
            You are still signed in. Check your connection and try again.
          </p>
          <div className="flex gap-2">
            <Button onClick={onRetry}>Try again</Button>
            <Button variant="secondary" onClick={() => dispatch(clearSession())}>
              Sign in again
            </Button>
          </div>
        </>
      ) : (
        <>
          <Spinner label="Restoring your session" hint={false} />
          {slow ? (
            <p className="max-w-xs text-sm text-slate-600">
              Waking up the server. This can take up to a minute after it has been idle, and only
              happens on the first open.
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}
