import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Spinner } from '.'

describe('Spinner', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stays quiet for a quick load, then explains a slow one', () => {
    render(<Spinner label="Loading tenants" />)
    expect(screen.getByText(/loading tenants/i)).toBeInTheDocument()
    expect(screen.queryByText(/wake up/i)).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(5100)
    })
    expect(screen.getByText(/wake up/i)).toBeInTheDocument()
  })

  it('can be told not to explain itself', () => {
    render(<Spinner hint={false} />)
    act(() => {
      vi.advanceTimersByTime(10000)
    })
    expect(screen.queryByText(/wake up/i)).not.toBeInTheDocument()
  })
})
