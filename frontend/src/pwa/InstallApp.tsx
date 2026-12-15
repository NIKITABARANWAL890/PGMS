import { useSyncExternalStore } from 'react'

import { Button } from '@/components/ui'

import {
  clearDeferredPrompt,
  getDeferredPrompt,
  isIOS,
  isStandalone,
  subscribe,
} from './installPrompt'

/**
 * "Install app" for the sign-in and profile pages.
 *   - Android / desktop Chrome and Edge: a button that opens the browser's install dialog.
 *   - iPhone / iPad: short manual steps (Safari has no install button).
 *   - Already installed, or a browser that cannot install: nothing at all.
 */
export function InstallApp() {
  const prompt = useSyncExternalStore(subscribe, getDeferredPrompt, () => null)

  if (isStandalone()) return null

  if (prompt) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3">
        <p className="text-sm text-slate-700">Get the app on your home screen.</p>
        <Button
          onClick={async () => {
            await prompt.prompt()
            await prompt.userChoice.catch(() => undefined)
            clearDeferredPrompt() // the browser allows one prompt per event
          }}
        >
          Install app
        </Button>
      </div>
    )
  }

  if (isIOS()) {
    return (
      <div className="rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-slate-700">
        <p className="font-medium text-slate-900">Install on iPhone</p>
        <p className="mt-1">
          In Safari, tap the <strong>Share</strong> button, then{' '}
          <strong>Add to Home Screen</strong>.
        </p>
      </div>
    )
  }

  return null
}
