'use client'

import { useState, useEffect } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { getCoverUrl, getPrimaryGenre, type OpenLibraryBook } from '@/lib/open-library'
import { Loader2, Plus, Search, Check } from 'lucide-react'
import { BookCover } from './book-cover'

interface BookSearchProps {
    onAddBook: (book: any) => Promise<boolean>
}

export function BookSearch({ onAddBook }: BookSearchProps) {
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<OpenLibraryBook[]>([])
    const [isSearching, setIsSearching] = useState(false)
    const [addingBookId, setAddingBookId] = useState<string | null>(null)
    const [added, setAdded] = useState<string[]>([])
    const [searchFailed, setSearchFailed] = useState(false)
    const [retry, setRetry] = useState(0)
    const searchQuery = query.trim()

    useEffect(() => {
        setResults([])
        setSearchFailed(false)
        setIsSearching(searchQuery.length >= 2)
        if (searchQuery.length < 2) return

        const controller = new AbortController()
        const timer = setTimeout(async () => {
            try {
                const params = new URLSearchParams({ q: searchQuery, provider: 'open-library' })
                const response = await fetch(`/api/books/search?${params}`, { signal: controller.signal })
                if (!response.ok) throw new Error('Book search unavailable')
                const books = await response.json()
                if (!Array.isArray(books)) throw new Error('Invalid book search response')
                if (!controller.signal.aborted) setResults(books)
            } catch {
                if (!controller.signal.aborted) setSearchFailed(true)
            } finally {
                if (!controller.signal.aborted) setIsSearching(false)
            }
        }, 400)

        return () => {
            clearTimeout(timer)
            controller.abort()
        }
    }, [searchQuery, retry])

    const handleAdd = async (book: OpenLibraryBook) => {
        setAddingBookId(book.key)
        try {
            const coverUrl = getCoverUrl(book.cover_i, 'L')
            const genre = getPrimaryGenre(book.subject)

            const saved = await onAddBook({
                title: book.title,
                author: book.author_name?.[0] || 'Unknown Author',
                coverUrl,
                totalPages: book.number_of_pages_median || 0,
                isbn: book.isbn?.[0],
                externalId: book.key,
                genre,
                status: 'to-read'
            })
            if (saved) setAdded((previous) => [...previous, book.key])
        } finally {
            setAddingBookId(null)
        }
    }

    return (
        <div className="space-y-6">
            <div className="relative max-w-lg">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                    aria-label="Search Open Library"
                    maxLength={200}
                    placeholder="Search by title, author, or ISBN..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="pl-10 bg-background/50 backdrop-blur-sm border-border/50 rounded-xl focus-visible:ring-primary/50 h-11"
                    autoFocus
                />
                {isSearching && (
                    <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-primary" />
                )}
            </div>

            {searchQuery.length < 2 && (
                <div className="text-center py-12 text-muted-foreground">
                    <Search className="h-12 w-12 mx-auto mb-4 opacity-30" />
                    <p className="font-medium">Search for books</p>
                    <p className="text-sm mt-1">Enter at least two characters to search Open Library.</p>
                </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {results.map((book) => (
                    <Card key={book.key} className="flex flex-col bg-card/50 backdrop-blur-md border-border/50 rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-all hover:bg-card/80">
                        <CardHeader className="p-4">
                            <div className="aspect-[2/3] relative bg-muted/50 rounded-lg overflow-hidden mb-3 shadow-inner">
                                <BookCover src={getCoverUrl(book.cover_i, 'M')} />
                                {book.subject && book.subject.length > 0 && (
                                    <div className="absolute top-2 left-2">
                                        <Badge
                                            variant="secondary"
                                            className="backdrop-blur-md bg-black/60 text-white border-0 text-[10px] capitalize"
                                        >
                                            {getPrimaryGenre(book.subject)}
                                        </Badge>
                                    </div>
                                )}
                            </div>
                            <CardTitle className="text-base line-clamp-2 font-semibold tracking-tight" title={book.title}>
                                {book.title}
                            </CardTitle>
                            <p className="text-sm text-muted-foreground line-clamp-1">
                                {book.author_name?.join(', ') || 'Unknown Author'}
                            </p>
                        </CardHeader>
                        <CardContent className="p-4 pt-0 flex-1">
                            <div className="text-xs text-muted-foreground space-y-0.5">
                                {book.first_publish_year && <p>Published: {book.first_publish_year}</p>}
                                {book.number_of_pages_median ? <p>{book.number_of_pages_median} pages</p> : null}
                            </div>
                        </CardContent>
                        <CardFooter className="p-4 pt-0">
                            <Button
                                className="w-full rounded-lg"
                                onClick={() => handleAdd(book)}
                                disabled={addingBookId !== null || added.includes(book.key)}
                                variant="secondary"
                            >
                                {addingBookId === book.key ? (
                                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                ) : added.includes(book.key) ? (
                                    <Check className="h-4 w-4 mr-2" />
                                ) : (
                                    <Plus className="h-4 w-4 mr-2" />
                                )}
                                {added.includes(book.key) ? 'In library' : 'Add to Library'}
                            </Button>
                        </CardFooter>
                    </Card>
                ))}
            </div>

            {searchFailed && (
                <div className="text-center space-y-3 py-8">
                    <p role="alert">Open Library is temporarily unavailable.</p>
                    <Button variant="outline" onClick={() => setRetry((attempt) => attempt + 1)}>Retry</Button>
                </div>
            )}

            {results.length === 0 && searchQuery.length >= 2 && !isSearching && !searchFailed && (
                <div className="text-center py-12 text-muted-foreground">
                    No books found. Try a different search term.
                </div>
            )}
        </div>
    )
}
