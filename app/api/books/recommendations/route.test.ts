/** @jest-environment node */

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/prisma', () => ({ prisma: { book: { findMany: jest.fn() } } }))
jest.mock('@/lib/open-library', () => ({
  ...jest.requireActual('@/lib/open-library'),
  searchBySubject: jest.fn(),
  searchByAuthor: jest.fn(),
}))

import { getServerSession } from 'next-auth'
import { prisma } from '@/lib/prisma'
import { searchBySubject } from '@/lib/open-library'
import { GET } from './route'

describe('Book recommendations', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(getServerSession as jest.Mock).mockResolvedValue({ user: { id: 'reader' } })
    ;(prisma.book.findMany as jest.Mock).mockResolvedValue([])
  })

  it('returns available recommendations without covers when some catalog searches fail', async () => {
    ;(searchBySubject as jest.Mock).mockRejectedValue(new Error('provider error'))
      .mockResolvedValueOnce([{ key: '/works/demo', title: 'Available book' }])

    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      partial: true,
      recommendations: [{ title: 'Available book', coverUrl: null }],
    })
  })

  it('reports provider failure separately from a successful empty result', async () => {
    ;(searchBySubject as jest.Mock).mockRejectedValue(new Error('private provider error'))
    const failed = await GET()
    expect(failed.status).toBe(502)
    expect(JSON.stringify(await failed.json())).not.toContain('private provider error')

    ;(searchBySubject as jest.Mock).mockResolvedValue([])
    const empty = await GET()
    expect(empty.status).toBe(200)
    expect(await empty.json()).toMatchObject({ partial: false, recommendations: [] })
  })
})
