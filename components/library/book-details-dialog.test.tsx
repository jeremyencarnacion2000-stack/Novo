/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BookDetailsDialog } from './book-details-dialog'

jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))

const book = { id: 'example', title: 'Example book', status: 'reading', currentPage: 510, totalPages: null }

describe('Book details', () => {
  const originalFetch = global.fetch
  const originalResizeObserver = global.ResizeObserver
  const originalMotionMode = document.documentElement.getAttribute('data-novo-motion')

  beforeAll(() => {
    document.documentElement.setAttribute('data-novo-motion', 'off')
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  afterAll(() => {
    global.ResizeObserver = originalResizeObserver
    if (originalMotionMode === null) document.documentElement.removeAttribute('data-novo-motion')
    else document.documentElement.setAttribute('data-novo-motion', originalMotionMode)
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('restores the saved page when reopening the same book after a cancel', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onUpdate = jest.fn()
    const view = render(<BookDetailsDialog book={book} isOpen onClose={onClose} onUpdate={onUpdate} />)
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Go to page' }), { target: { value: '520' } })
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    view.rerender(<BookDetailsDialog book={book} isOpen={false} onClose={onClose} onUpdate={onUpdate} />)
    view.rerender(<BookDetailsDialog book={book} isOpen onClose={onClose} onUpdate={onUpdate} />)
    expect(await screen.findByRole('spinbutton', { name: 'Go to page' })).toHaveValue(510)
  })

  it('handles an unknown page total and keeps edits available after a failed save', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true })
    const onUpdate = jest.fn()
    const user = userEvent.setup()
    render(<BookDetailsDialog book={book} isOpen onClose={jest.fn()} onUpdate={onUpdate} />)

    await waitFor(() => expect(screen.getByText('Page 510 · Total unknown')).toBeVisible())
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Go to page' }), { target: { value: '520' } })
    await user.click(screen.getByRole('tab', { name: 'Page Notes' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Page number for note' }), { target: { value: '520.5' } })
    await user.type(screen.getByRole('textbox', { name: 'Page note' }), 'Remember this')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.queryByText('Remember this')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Page number for note' }), { target: { value: '520' } })
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText('Remember this')).toBeVisible()

    const save = screen.getByRole('button', { name: 'Save Changes' })
    await user.click(save)
    await waitFor(() => expect(save).toBeEnabled())
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.getByText('Remember this')).toBeVisible()
    await user.click(save)
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toMatchObject({
      currentPage: 520,
      pageNotes: [{ page: 520, note: 'Remember this' }],
    })
  })
})
