/** @jest-environment jsdom */

import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LibraryPage from './page'

const mockToast = jest.fn()
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }))
jest.mock('@/components/library/book-details-dialog', () => ({
  BookDetailsDialog: ({ isOpen, book }: { isOpen: boolean; book: { title: string } }) =>
    isOpen ? <div role="dialog">{book.title}</div> : null,
}))

const first = { id: 'first', title: 'First', status: 'to-read' }
const second = { id: 'second', title: 'Second', status: 'reading', currentPage: 42 }
const recommendation = { key: '/works/test', title: 'A new book', author: 'Writer', reason: 'Explore design' }

function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers: { get: (name: string) => headers?.[name] ?? null },
  }
}

describe('Library', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    mockToast.mockClear()
  })

  it('loads later pages, filters them, and opens a book through the keyboard', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(json([first], 200, { 'X-Total-Pages': '2' }))
      .mockResolvedValueOnce(json([second]))
    const user = userEvent.setup()
    render(<LibraryPage />)

    const open = await screen.findByRole('button', { name: 'Open Second' })
    expect(screen.getByText('p. 42')).toBeVisible()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Filter books' }), 'unknown')
    expect(screen.getByText('No books match this filter')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear book filter' }))
    screen.getByRole('button', { name: open.getAttribute('aria-label')! }).focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toHaveTextContent('Second')
  })

  it('distinguishes failed library reads from an empty library and allows retry', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(json(null, 503)).mockResolvedValueOnce(json([]))
    const user = userEvent.setup()
    render(<LibraryPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your library')
    expect(screen.queryByText('Your library is empty')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Your library is empty')).toBeVisible()
  })

  it('keeps a recommendation after a failed save and retries with the same intent key', async () => {
    const post = jest.fn()
      .mockResolvedValueOnce(json(null, 503))
      .mockResolvedValueOnce(json({ ...first, title: recommendation.title }, 201))
    global.fetch = jest.fn((url, options) => {
      if (options?.method === 'POST') return post(url, options)
      if (url === '/api/books/recommendations') return Promise.resolve(json({ recommendations: [recommendation] }))
      return Promise.resolve(json([]))
    }) as jest.Mock
    const user = userEvent.setup()
    render(<LibraryPage />)

    await user.click(screen.getByRole('button', { name: 'Discover' }))
    const add = await screen.findByRole('button', { name: 'Add to Library' })
    await user.click(add)
    await waitFor(() => expect(add).toBeEnabled())
    expect(screen.getByText(recommendation.title)).toBeVisible()
    await user.click(add)
    await waitFor(() => expect(screen.queryByText(recommendation.title)).not.toBeInTheDocument())
    expect(post.mock.calls[1][1].headers['Idempotency-Key']).toBe(post.mock.calls[0][1].headers['Idempotency-Key'])
  })

  it('reports catalog failure, retries, and clears results after a shorter query', async () => {
    const catalog = jest.fn()
      .mockResolvedValueOnce(json(null, 502))
      .mockResolvedValueOnce(json([{ key: '/works/test', title: 'Design for everyone' }]))
    global.fetch = jest.fn((url) => String(url).startsWith('/api/books/search') ? catalog(url) : Promise.resolve(json([]))) as jest.Mock
    const user = userEvent.setup()
    render(<LibraryPage />)
    await user.click(screen.getByRole('button', { name: 'Add Book' }))
    const search = screen.getByRole('textbox', { name: 'Search Open Library' })
    fireEvent.change(search, { target: { value: 'design' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Open Library is temporarily unavailable')
    expect(screen.queryByText(/No books found/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Design for everyone')).toBeVisible()
    fireEvent.change(search, { target: { value: 'd' } })
    expect(screen.queryByText('Design for everyone')).not.toBeInTheDocument()
  })
})
