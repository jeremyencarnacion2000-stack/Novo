import type { CurrentTrack } from '@/lib/player-store'

export interface MusicTrack extends CurrentTrack {
  album?: string
}

export interface MusicCollection {
  id: string
  name: string
  image?: string
  subtitle?: string
}

export interface SavedPlaylist {
  id: string
  name: string
  description?: string | null
  tracks?: unknown
}

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
}

export function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function coverOf(input: unknown): string | undefined {
  const data = record(input)
  const album = record(data.album)
  const thumbnails = items(data.thumbnails)
  return text(data.image) || text(data.thumbnail) || text(data.imageUrl) ||
    text(record(thumbnails.at(-1)).url) || text(record(items(album.images)[0]).url) || undefined
}

export function readTrack(input: unknown): MusicTrack | null {
  const value = record(input)
  const row = value.track ? record(value.track) : value
  const id = text(row.trackId) || text(row.id) || text(row.videoId)
  const name = text(row.name) || text(row.title)
  if (!id || !name) return null

  const artist = record(items(row.artists)[0] ?? row.artist)
  const album = record(row.album)
  // Liked tracks store duration in milliseconds. The artist endpoint sends
  // YouTube Music's duration in seconds when duration_ms is absent.
  const duration = row.duration_ms ?? (typeof row.duration === 'number' ? row.duration * (row.trackId ? 1 : 1000) : 0)
  return {
    id, uri: id, name,
    artist: text(row.artist) || text(artist.name) || 'Artista desconocido',
    artistId: text(row.artistId) || text(artist.id) || text(artist.artistId) || undefined,
    albumId: text(row.albumId) || text(album.id) || undefined,
    album: text(row.album) || text(album.name) || undefined,
    image: coverOf(row),
    duration_ms: typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : undefined,
  }
}

export function readTracks(input: unknown): MusicTrack[] {
  const tracks = new Map<string, MusicTrack>()
  for (const row of items(input)) {
    const track = readTrack(row)
    if (track && !tracks.has(track.id)) tracks.set(track.id, track)
  }
  return [...tracks.values()]
}

export function readCollections(input: unknown): MusicCollection[] {
  return items(input).flatMap(row => {
    const entry = record(row)
    const id = text(entry.id)
    const name = text(entry.name)
    return id && name ? [{ id, name, image: coverOf(entry), subtitle: text(entry.owner) || text(entry.artist) || undefined }] : []
  })
}

export function formatMusicTime(ms?: number): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
