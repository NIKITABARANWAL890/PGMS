import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WakingNote } from './WakingNote'

describe('WakingNote', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('says nothing for a normal sign-in, and explains a slow one', () => {
    render(<WakingNote active />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(4100)
    })
    expect(screen.getByRole('status')).toHaveTextContent(/waking up the server/i)
  })

  it('stays hidden when nothing is loading, and clears once it finishes', () => {
    const { rerender } = render(<WakingNote active={false} />)
    act(() => {
      vi.advanceTimersByTime(10000)
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    rerender(<WakingNote active />)
    act(() => {
      vi.advanceTimersByTime(4100)
    })
    expect(screen.getByRole('status')).toBeInTheDocument()
    rerender(<WakingNote active={false} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
