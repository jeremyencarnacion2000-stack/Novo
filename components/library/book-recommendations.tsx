'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Loader2, Plus, RefreshCw, BookOpen, Sparkles, TrendingUp } from 'lucide-react'
import { BookCover } from './book-cover'

interface Recommendation {
    key: string
    title: string
    author: string
    coverUrl: string | null
    totalPages: number
    isbn?: string
    genre?: string
    year?: number
    reason: string
}

interface BookRecommendationsProps {
    onAddBook: (book: any) => Promise<boolean>
}

export function BookRecommendations({ onAddBook }: BookRecommendationsProps) {
    const [recommendations, setRecommendations] = useState<Recommendation[]>([])
    const [profile, setProfile] = useState<{ totalBooks: number; topGenres: string[] } | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [addingKey, setAddingKey] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)
    const [partial, setPartial] = useState(false)
    const [revision, setRevision] = useState(0)

    useEffect(() => {
        const controller = new AbortController()
        setIsLoading(true)
        setFailed(false)
        async function load() {
            try {
                const response = await fetch('/api/books/recommendations', { signal: controller.signal })
                if (!response.ok) throw new Error('Recommendations unavailable')
                const data = await response.json()
                if (!Array.isArray(data?.recommendations)) throw new Error('Invalid recommendation response')
                if (controller.signal.aborted) return
                setRecommendations(data.recommendations)
                setProfile(data.profile)
                setPartial(data.partial === true)
            } catch {
                if (!controller.signal.aborted) setFailed(true)
            } finally {
                if (!controller.signal.aborted) setIsLoading(false)
            }
        }
        void load()
        return () => controller.abort()
    }, [revision])

    const handleAdd = async (rec: Recommendation) => {
        setAddingKey(rec.key)
        try {
            const saved = await onAddBook({
                title: rec.title,
                author: rec.author,
                coverUrl: rec.coverUrl,
                totalPages: rec.totalPages,
                isbn: rec.isbn,
                externalId: rec.key,
                genre: rec.genre,
                status: 'to-read',
            })
            if (saved) setRecommendations(prev => prev.filter(r => r.key !== rec.key))
        } finally {
            setAddingKey(null)
        }
    }

    if (isLoading && recommendations.length === 0) {
        return (
            <div role="status" className="flex flex-col items-center justify-center py-16 gap-4">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground">Analyzing your reading taste...</p>
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {/* Profile Summary */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-gradient-to-br from-violet-500/20 to-fuchsia-500/20 border border-violet-500/20">
                        <Sparkles className="h-5 w-5 text-violet-400" />
                    </div>
                    <div>
                        <h3 className="font-semibold text-lg">Recommended for You</h3>
                        <p className="text-sm text-muted-foreground">
                            {profile && (profile.totalBooks > 0
                                ? `Based on ${profile.totalBooks} books in your library`
                                : 'Popular picks to get started')}
                        </p>
                    </div>
                </div>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRevision((previous) => previous + 1)}
                    disabled={isLoading || addingKey !== null}
                    className="rounded-xl border-border/50"
                >
                    <RefreshCw className="h-4 w-4 mr-2" />
                    {failed ? 'Retry' : 'Refresh'}
                </Button>
            </div>

            {/* Interest Tags */}
            {failed && <p role="alert" className="text-sm">Could not refresh book recommendations.</p>}
            {partial && !failed && <p role="status" className="text-sm text-muted-foreground">Some catalog searches failed. Refresh to try them again.</p>}

            {Boolean(profile?.topGenres?.length) && (
                <div className="flex flex-wrap gap-2">
                    <TrendingUp className="h-4 w-4 text-muted-foreground mt-0.5" />
                    {profile?.topGenres.map((genre) => (
                        <Badge
                            key={genre}
                            variant="secondary"
                            className="rounded-lg bg-primary/10 text-primary border-primary/20 capitalize"
                        >
                            {genre}
                        </Badge>
                    ))}
                </div>
            )}

            {/* Recommendations Grid */}
            {recommendations.length > 0 ? (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {recommendations.map((rec) => (
                        <Card
                            key={rec.key}
                            className="group flex flex-col bg-card/50 backdrop-blur-md border-border/50 rounded-xl overflow-hidden shadow-sm hover:shadow-lg transition-all duration-300 hover:bg-card/80"
                        >
                            <CardContent className="p-3 flex-1">
                                <div className="aspect-[2/3] relative bg-muted/50 rounded-lg overflow-hidden mb-3 shadow-inner">
                                    <BookCover src={rec.coverUrl} />
                                    {rec.genre && (
                                        <div className="absolute top-2 left-2">
                                            <Badge
                                                variant="secondary"
                                                className="backdrop-blur-md bg-black/60 text-white border-0 text-[10px] capitalize"
                                            >
                                                {rec.genre}
                                            </Badge>
                                        </div>
                                    )}
                                </div>

                                <h4 className="font-semibold text-sm line-clamp-2 mb-1" title={rec.title}>
                                    {rec.title}
                                </h4>
                                <p className="text-xs text-muted-foreground line-clamp-1 mb-1">
                                    {rec.author}
                                </p>
                                <p className="text-[10px] text-muted-foreground/70 line-clamp-1 italic">
                                    {rec.reason}
                                </p>
                                {rec.totalPages > 0 && (
                                    <p className="text-[10px] text-muted-foreground mt-1">
                                        {rec.totalPages} pages {rec.year ? `• ${rec.year}` : ''}
                                    </p>
                                )}
                            </CardContent>
                            <CardFooter className="p-3 pt-0">
                                <Button
                                    className="w-full rounded-lg text-xs h-8"
                                    onClick={() => handleAdd(rec)}
                                    disabled={addingKey !== null || isLoading}
                                    variant="secondary"
                                    size="sm"
                                >
                                    {addingKey === rec.key ? (
                                        <Loader2 className="h-3 w-3 animate-spin mr-1" />
                                    ) : (
                                        <Plus className="h-3 w-3 mr-1" />
                                    )}
                                    Add to Library
                                </Button>
                            </CardFooter>
                        </Card>
                    ))}
                </div>
            ) : !failed && (
                <div className="text-center py-12 text-muted-foreground">
                    <BookOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p className="font-medium">No recommendations yet</p>
                    <p className="text-sm mt-1">Add some books to your library and we'll suggest more!</p>
                </div>
            )}
        </div>
    )
}
