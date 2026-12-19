export interface OpenLibraryBook {
    key: string
    title: string
    author_name?: string[]
    cover_i?: number
    first_publish_year?: number
    isbn?: string[]
    number_of_pages_median?: number
    subject?: string[]
}

async function fetchCatalog(params: Record<string, string>, signal?: AbortSignal): Promise<OpenLibraryBook[]> {
    const query = new URLSearchParams({
        ...params,
        fields: 'key,title,author_name,cover_i,first_publish_year,isbn,number_of_pages_median,subject',
    })
    const timeout = AbortSignal.timeout(7000)
    const response = await fetch(`https://openlibrary.org/search.json?${query}`, {
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    })
    if (!response.ok) throw new Error('Open Library request failed')
    const data = await response.json()
    if (!Array.isArray(data?.docs)) throw new Error('Invalid Open Library response')
    return data.docs.filter((book: OpenLibraryBook | null) =>
        typeof book?.key === 'string' && book.key.length > 0 && typeof book.title === 'string' && book.title.trim()
    )
}

export function searchBooks(query: string, options?: { signal?: AbortSignal }): Promise<OpenLibraryBook[]> {
    return fetchCatalog({ q: query, limit: '20' }, options?.signal)
}

export function searchBySubject(subject: string, limit = 12): Promise<OpenLibraryBook[]> {
    return fetchCatalog({ subject, limit: String(limit), sort: 'rating' })
}

export function searchByAuthor(author: string, limit = 8): Promise<OpenLibraryBook[]> {
    return fetchCatalog({ author, limit: String(limit), sort: 'rating' })
}

export function getCoverUrl(coverId?: number, size: 'S' | 'M' | 'L' = 'M'): string | null {
    if (!coverId) return null
    return `https://covers.openlibrary.org/b/id/${coverId}-${size}.jpg?default=false`
}

export function getPrimaryGenre(subjects?: string[]): string | null {
    if (!Array.isArray(subjects)) return null
    // Filter out overly generic subjects
    const skip = ['accessible book', 'protected daisy', 'in library', 'lending library', 'large type books', 'fiction', 'nonfiction']
    const labels = subjects.filter(s => typeof s === 'string' && s.trim() && s.length <= 100)
    return labels.find(s => !skip.includes(s.toLowerCase())) ?? labels[0] ?? null
}
