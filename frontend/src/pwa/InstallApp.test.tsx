import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { InstallApp } from './InstallApp'
import { clearDeferredPrompt, listenForInstall } from './installPrompt'

const fireInstallEvent = () => {
  const prompt = vi.fn().mockResolvedValue(undefined)
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome: 'accepted' as const }),
  })
  act(() => {
    window.dispatchEvent(event)
  })
  return { prompt, event }
}

describe('InstallApp', () => {
  beforeEach(() => {
    clearDeferredPrompt()
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows nothing until the browser says the app can be installed', () => {
    render(<InstallApp />)
    expect(screen.queryByRole('button', { name: /install app/i })).not.toBeInTheDocument()
  })

  it('offers an Install button once the browser allows it, and opens the install dialog', async () => {
    listenForInstall()
    render(<InstallApp />)
    const { prompt, event } = fireInstallEvent()

    const button = await screen.findByRole('button', { name: /install app/i })
    expect(event.defaultPrevented).toBe(true) // our button replaces the browser's own bar
    await userEvent.setup().click(button)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /install app/i })).not.toBeInTheDocument()
  })

  it('shows nothing when the app is already installed', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
    render(<InstallApp />)
    fireInstallEvent()
    expect(screen.queryByRole('button', { name: /install app/i })).not.toBeInTheDocument()
  })

  it('gives iPhone users the manual steps instead of a button', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    )
    render(<InstallApp />)
    expect(screen.getByText(/add to home screen/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /install app/i })).not.toBeInTheDocument()
  })
})
