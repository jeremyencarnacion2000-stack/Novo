import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { searchBySubject, searchByAuthor, getCoverUrl, getPrimaryGenre } from '@/lib/open-library'

export async function GET() {
    try {
        const session = await getServerSession(authOptions)
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        // 1. Get user's books to build taste profile
        const userBooks = await prisma.book.findMany({
            where: { userId: session.user.id },
            select: {
                title: true,
                author: true,
                genre: true,
                categories: true,
                rating: true,
                status: true,
            }
        })

        const existingTitles = new Set(userBooks.map(b => b.title.toLowerCase()))

        // 2. Extract taste profile
        const genreCounts = new Map<string, number>()
        const authorCounts = new Map<string, number>()

        for (const book of userBooks) {
            // Weight by rating (highly rated = stronger signal)
            const weight = book.rating && book.rating >= 4 ? 2 : 1

            if (book.genre) {
                genreCounts.set(book.genre, (genreCounts.get(book.genre) ?? 0) + weight)
            }
            if (book.categories) {
                book.categories.split(',').forEach(cat => {
                    const c = cat.trim()
                    if (c) genreCounts.set(c, (genreCounts.get(c) ?? 0) + weight)
                })
            }
            if (book.author) {
                authorCounts.set(book.author, (authorCounts.get(book.author) ?? 0) + weight)
            }
        }

        // 3. Sort by frequency to get top preferences
        const topGenres = [...genreCounts]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([g]) => g)

        const topAuthors = [...authorCounts]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([a]) => a)

        // 4. Search Open Library for recommendations
        // If no taste profile, return popular subjects
        const searchGenres = topGenres.length > 0
            ? topGenres
            : ['self-help', 'business', 'psychology']

        const searches = [
            ...searchGenres.map((genre) => ({
                books: searchBySubject(genre, 8),
                genre,
                author: null,
                reason: topGenres.length ? `Based on your interest in ${genre}` : `Explore ${genre}`,
            })),
            ...topAuthors.map((author) => ({
                books: searchByAuthor(author, 6),
                genre: null,
                author,
                reason: `More from ${author}`,
            })),
        ]
        const results = await Promise.allSettled(searches.map(({ books }) => books))
        const partial = results.some((result) => result.status === 'rejected')
        const seenTitles = new Set(existingTitles)
        const seenKeys = new Set<string>()
        const recommendations = results.flatMap((result, index) => {
            if (result.status === 'rejected') return []
            const { genre, author, reason } = searches[index]
            return result.value.flatMap((book) => {
                const titleKey = book.title.trim().toLowerCase()
                if (seenTitles.has(titleKey) || seenKeys.has(book.key)) return []
                seenTitles.add(titleKey)
                seenKeys.add(book.key)
                return [{
                    key: book.key,
                    title: book.title,
                    author: book.author_name?.[0] || author || 'Unknown Author',
                    coverUrl: getCoverUrl(book.cover_i, 'M'),
                    totalPages: book.number_of_pages_median || 0,
                    isbn: book.isbn?.[0],
                    genre: getPrimaryGenre(book.subject) || genre,
                    year: book.first_publish_year,
                    reason,
                }]
            })
        }).slice(0, 12)

        if (partial && recommendations.length === 0) {
            return NextResponse.json({ error: 'Book catalog temporarily unavailable' }, { status: 502 })
        }

        return NextResponse.json({
            recommendations,
            partial,
            profile: {
                topGenres: searchGenres,
                topAuthors,
                totalBooks: userBooks.length,
            }
        })
    } catch (error) {
        console.error('Error generating recommendations.')
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
