'use client'

import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { BookOpen, Star, Clock, CheckCircle, BookMarked, Smartphone, Headphones } from 'lucide-react'
import { normalizeBookStatus } from '@/lib/books/status'
import { bookProgress } from '@/lib/books/progress'
import { BookCover } from './book-cover'

interface LibraryGridProps {
    books: any[]
    isLoading: boolean
    isFiltered?: boolean
    onBookClick: (book: any) => void
}

export function LibraryGrid({ books, isLoading, isFiltered, onBookClick }: LibraryGridProps) {
    if (isLoading) {
        return (
            <div aria-busy="true" aria-label="Loading books" className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6">
                {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="motion-safe:animate-pulse">
                        <div className="aspect-[2/3] bg-muted/50 rounded-xl mb-3" />
                        <div className="h-4 bg-muted/50 rounded w-3/4 mb-2" />
                        <div className="h-3 bg-muted/50 rounded w-1/2" />
                    </div>
                ))}
            </div>
        )
    }

    if (books.length === 0) {
        return (
            <div className="text-center py-12 text-muted-foreground">
                <BookOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p className="font-medium">{isFiltered ? 'No books match this filter' : 'Your library is empty'}</p>
                <p className="text-sm mt-1">{isFiltered ? 'Try another title, author, or genre.' : 'Search for books to add them.'}</p>
            </div>
        )
    }

    const getStatusIcon = (status: string) => {
        switch (normalizeBookStatus(status)) {
            case 'read': return <CheckCircle className="h-3.5 w-3.5 text-green-500" />
            case 'reading': return <BookOpen className="h-3.5 w-3.5 text-blue-500" />
            default: return <Clock className="h-3.5 w-3.5 text-gray-400" />
        }
    }

    const getStatusLabel = (status: string) => {
        switch (normalizeBookStatus(status)) {
            case 'read': return 'Read'
            case 'reading': return 'Reading'
            case 'dropped': return 'Dropped'
            default: return 'To Read'
        }
    }

    const getFormatIcon = (format: string) => {
        switch (format) {
            case 'physical': return <BookMarked className="h-3 w-3" />
            case 'audiobook': return <Headphones className="h-3 w-3" />
            default: return <Smartphone className="h-3 w-3" />
        }
    }

    return (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4 md:gap-6">
            {books.map((book) => {
                const bookStatus = normalizeBookStatus(book.status)
                const progress = bookProgress(book.currentPage, book.totalPages)

                return (
                    <Card
                        key={book.id}
                        className="group relative min-w-0 overflow-hidden rounded-xl border-border/60 bg-card/80 hover:bg-card focus-within:ring-2 focus-within:ring-ring"
                        data-flip-from={`book-${book.id}`}
                    >
                        <button type="button" aria-label={`Open ${book.title}`} onClick={() => onBookClick(book)} className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none" />
                        <CardContent className="p-3 md:p-4">
                            <div className="aspect-[2/3] relative rounded-lg overflow-hidden mb-3">
                                <BookCover src={book.coverUrl} />
                                {/* Status Badge */}
                                <div className="absolute top-2 right-2">
                                    <Badge variant="secondary" className="bg-black/60 text-white border-0 text-[10px]" style={{ backdropFilter: 'blur(var(--glass-blur))', WebkitBackdropFilter: 'blur(var(--glass-blur))' }}>
                                        {getStatusIcon(book.status)}
                                        <span className="ml-1">{getStatusLabel(book.status)}</span>
                                    </Badge>
                                </div>
                                {/* Format Badge */}
                                <div className="absolute top-2 left-2">
                                    <Badge variant="secondary" className="bg-black/60 text-white border-0 px-1.5 py-0.5" style={{ backdropFilter: 'blur(var(--glass-blur))', WebkitBackdropFilter: 'blur(var(--glass-blur))' }}>
                                        {getFormatIcon(book.format)}
                                    </Badge>
                                </div>
                                {/* Genre Badge */}
                                {book.genre && (
                                    <div className="absolute bottom-2 left-2">
                                        <Badge variant="secondary" className="bg-primary/80 text-white border-0 text-[9px] capitalize" style={{ backdropFilter: 'blur(var(--glass-blur))', WebkitBackdropFilter: 'blur(var(--glass-blur))' }}>
                                            {book.genre}
                                        </Badge>
                                    </div>
                                )}
                            </div>

                            <h3 data-shared-item="title" className="font-semibold text-sm line-clamp-1 mb-0.5" title={book.title}>
                                {book.title}
                            </h3>
                            <p className="text-xs text-muted-foreground line-clamp-1 mb-2">
                                {book.author}
                            </p>

                            {bookStatus === 'reading' && (
                                <div className="space-y-1">
                                    {progress !== null && <Progress value={progress} aria-label="Reading progress" className="h-1.5" />}
                                    <div className="flex justify-between items-center">
                                        <p className="text-[10px] text-muted-foreground">
                                            p. {book.currentPage}{progress !== null ? ` / ${book.totalPages}` : ''}
                                        </p>
                                        {progress !== null && <p className="text-[10px] text-muted-foreground font-medium">{progress}%</p>}
                                    </div>
                                </div>
                            )}

                            {book.rating > 0 && (
                                <div className="flex items-center gap-1 mt-1.5">
                                    {Array.from({ length: 5 }).map((_, i) => (
                                        <Star
                                            key={i}
                                            className={`h-3 w-3 ${i < book.rating ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/20'}`}
                                        />
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                )
            })}
        </div>
    )
}
