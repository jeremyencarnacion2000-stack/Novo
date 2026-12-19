export function bookProgress(currentPage: number, totalPages?: number | null): number | null {
    if (!totalPages || !Number.isFinite(totalPages) || totalPages < 0) return null
    const page = Number.isFinite(currentPage) ? currentPage : 0
    return Math.round((Math.max(0, Math.min(page, totalPages)) / totalPages) * 100)
}
