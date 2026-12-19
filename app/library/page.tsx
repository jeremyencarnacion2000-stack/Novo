'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { BookSearch } from '@/components/library/book-search'
import { LibraryGrid } from '@/components/library/library-grid'
import { BookDetailsDialog } from '@/components/library/book-details-dialog'
import { BookRecommendations } from '@/components/library/book-recommendations'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Plus, Library as LibraryIcon, Search, ArrowUpDown, Sparkles, X } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { createClientIdempotencyKey } from '@/lib/client-idempotency'

export default function LibraryPage() {
  const [books, setBooks] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [selectedBook, setSelectedBook] = useState<any>(null)
  const [isDetailsOpen, setIsDetailsOpen] = useState(false)
  const [view, setView] = useState<'library' | 'search' | 'discover'>('library')
  const [sortBy, setSortBy] = useState<'recent' | 'title' | 'author' | 'rating'>('recent')
  const [filterQuery, setFilterQuery] = useState('')
  const bookIntentKeys = useRef(new Map<string, { fingerprint: string; key: string }>())
  const libraryRequest = useRef<AbortController | null>(null)
  const { toast } = useToast()

  const fetchBooks = useCallback(async () => {
    libraryRequest.current?.abort()
    const controller = new AbortController()
    libraryRequest.current = controller
    setIsLoading(true)
    setLoadFailed(false)
    try {
      const collected = new Map()
      let totalPages = 1
      for (let page = 1; page <= totalPages; page++) {
        const response = await fetch(`/api/books?page=${page}&limit=100`, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Library request failed')
        const data = await response.json()
        if (!Array.isArray(data)) throw new Error('Invalid library response')
        const reportedPages = Number(response.headers.get('X-Total-Pages'))
        if (page === 1 && Number.isSafeInteger(reportedPages) && reportedPages > 1) totalPages = reportedPages
        for (const book of data) collected.set(book.id, book)
        if (controller.signal.aborted) return
      }
      setBooks([...collected.values()])
    } catch {
      if (!controller.signal.aborted) setLoadFailed(true)
    } finally {
      if (!controller.signal.aborted) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchBooks()
    return () => libraryRequest.current?.abort()
  }, [fetchBooks])

  const handleBookClick = (book: any) => {
    setSelectedBook(book)
    setIsDetailsOpen(true)
  }

  const handleBookUpdate = () => {
    setIsDetailsOpen(false)
    void fetchBooks()
  }

  const handleAddBook = async (bookData: any) => {
    // Keep the same intent key when a response is lost. The server can then
    // replay the original book instead of inserting a second copy; changing
    // the payload starts a new intent while repeated adds remain harmless.
    const identity = String(bookData.externalId || bookData.isbn || `${bookData.title}:${bookData.author}`).trim().toLowerCase()
    const fingerprint = JSON.stringify(bookData)
    const previous = bookIntentKeys.current.get(identity)
    const intent = previous?.fingerprint === fingerprint
      ? previous
      : { fingerprint, key: createClientIdempotencyKey() }
    bookIntentKeys.current.set(identity, intent)
    try {
      const response = await fetch('/api/books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.key },
        body: JSON.stringify(bookData),
      })

      if (response.ok) {
        const replayed = response.headers.get('X-Idempotent-Replay') === 'true'
        toast({
          title: replayed ? 'Already in your library' : 'Book added',
          description: replayed
            ? 'Novo kept the existing copy instead of adding a duplicate.'
            : 'Book added to your library successfully.',
        })
        bookIntentKeys.current.delete(identity)
        void fetchBooks()
        return true
      } else {
        throw new Error('Failed to add book')
      }
    } catch {
      toast({
        title: 'Error',
        description: 'Failed to add book to library.',
        variant: 'destructive',
      })
      return false
    }
  }

  // Real-time filtering of user's books
  const filteredBooks = useMemo(() => {
    let filtered = [...books]

    // Apply text filter
    if (filterQuery.trim()) {
      const q = filterQuery.trim().toLowerCase()
      filtered = filtered.filter(book =>
        book.title?.toLowerCase().includes(q) ||
        book.author?.toLowerCase().includes(q) ||
        book.genre?.toLowerCase().includes(q)
      )
    }

    // Apply sort
    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'title':
          return (a.title || '').localeCompare(b.title || '')
        case 'author':
          return (a.author || '').localeCompare(b.author || '')
        case 'rating':
          return (b.rating || 0) - (a.rating || 0)
        case 'recent':
        default:
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      }
    })

    return filtered
  }, [books, filterQuery, sortBy])

  return (
    <div className="flex-1 h-full p-4 md:p-8 pt-6 overflow-hidden">
      <div className="liquid-glass h-full flex flex-col space-y-4 bg-background/80 backdrop-blur-xl rounded-3xl border border-border/50 shadow-2xl p-4 md:p-6 overflow-hidden">
        {/* Header */}
        <div className="flex shrink-0 flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Library</h1>
          <div className="flex flex-wrap items-center gap-1 bg-secondary/50 p-1 rounded-xl">
            <Button
              variant={view === 'library' ? 'secondary' : 'ghost'}
              onClick={() => setView('library')}
              aria-pressed={view === 'library'}
              size="sm"
              className={`rounded-lg transition-all text-xs ${view === 'library' ? 'bg-background shadow-sm' : 'hover:bg-background/50'}`}
            >
              <LibraryIcon className="mr-1.5 h-3.5 w-3.5" />
              My Books
            </Button>
            <Button
              variant={view === 'search' ? 'secondary' : 'ghost'}
              onClick={() => setView('search')}
              aria-pressed={view === 'search'}
              size="sm"
              className={`group rounded-lg transition-all text-xs ${view === 'search' ? 'bg-background shadow-sm' : 'hover:bg-background/50'}`}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5 transition-transform duration-300 group-hover:rotate-90" />
              Add Book
            </Button>
            <Button
              variant={view === 'discover' ? 'secondary' : 'ghost'}
              onClick={() => setView('discover')}
              aria-pressed={view === 'discover'}
              size="sm"
              className={`group rounded-lg transition-all text-xs ${view === 'discover' ? 'bg-background shadow-sm' : 'hover:bg-background/50'}`}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5 transition-transform duration-300 group-hover:scale-125" />
              Discover
            </Button>
          </div>
        </div>

        {/* Filter bar for My Books */}
        {view === 'library' && (
          <div className="flex flex-col sm:flex-row gap-2 px-1 flex-shrink-0">
            <div className="relative w-64 focus-within:w-80 max-w-full transition-all duration-300 ease-out">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                aria-label="Filter books"
                placeholder="Filter by title, author, or genre..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                className="pl-9 pr-8 h-9 bg-background/50 backdrop-blur-sm border-border/50 rounded-xl focus-visible:ring-primary/50 focus:bg-foreground/10 text-sm w-full"
              />
              {filterQuery && (
                <button
                  type="button"
                  aria-label="Clear book filter"
                  onClick={() => setFilterQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Select value={sortBy} onValueChange={(value) => setSortBy(value as typeof sortBy)}>
              <SelectTrigger aria-label="Sort books" className="w-full sm:w-[160px] h-9 bg-background/50 backdrop-blur-sm border-border/50 rounded-xl text-sm">
                <ArrowUpDown className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="recent">Recently Updated</SelectItem>
                <SelectItem value="title">Title</SelectItem>
                <SelectItem value="author">Author</SelectItem>
                <SelectItem value="rating">Rating</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar rounded-xl bg-background/40 border border-border/50 p-4">
          {view === 'library' && (
            <>
              {loadFailed && (
                <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
                  <p role="alert">Could not load your library.</p>
                  <Button size="sm" variant="outline" onClick={fetchBooks}>Retry</Button>
                </div>
              )}
              {(!loadFailed || books.length > 0) && (
                <LibraryGrid
                  books={filteredBooks}
                  isLoading={isLoading && books.length === 0}
                  isFiltered={Boolean(filterQuery.trim()) && books.length > 0}
                  onBookClick={handleBookClick}
                />
              )}
            </>
          )}
          {view === 'search' && (
            <BookSearch onAddBook={handleAddBook} />
          )}
          {view === 'discover' && (
            <BookRecommendations onAddBook={handleAddBook} />
          )}
        </div>
      </div>

      <BookDetailsDialog
        book={selectedBook}
        isOpen={isDetailsOpen}
        onClose={() => setIsDetailsOpen(false)}
        onUpdate={handleBookUpdate}
      />
    </div>
  )
}
