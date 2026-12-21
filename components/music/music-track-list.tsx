'use client'

import { Heart, ListEnd, MoreHorizontal, Pause, Play } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { formatMusicTime, type MusicTrack, type SavedPlaylist } from './music-catalog'
import { MusicCover } from './music-cover'
import styles from '@/app/music/music.module.css'

interface MusicTrackListProps {
  tracks: MusicTrack[]
  currentId?: string
  playing: boolean
  liked: ReadonlySet<string>
  pending: ReadonlySet<string>
  playlists: SavedPlaylist[]
  onPlay: (index: number) => void
  onLike: (track: MusicTrack) => void
  onQueue: (track: MusicTrack) => void
  onOpenArtist: (id: string) => void
  onAdd: (id: string, track: MusicTrack) => void
  onRemove?: (track: MusicTrack) => void
  onCreatePlaylist: (track: MusicTrack) => void
}

export function MusicTrackList({ tracks, currentId, playing, liked, pending, playlists, onPlay, onLike, onQueue, onOpenArtist, onAdd, onRemove, onCreatePlaylist }: MusicTrackListProps) {
  return (
    <ol className={styles.trackList}>
      {tracks.map((track, index) => {
        const active = currentId === track.id
        const isPlaying = active && playing
        const favorite = liked.has(track.id)
        const Action = isPlaying ? Pause : Play
        return (
          <li key={track.id} aria-current={active || undefined} className={styles.trackRow}>
            <span className={styles.trackNumber} aria-hidden>{index + 1}</span>
            <button type="button" onClick={() => onPlay(index)} aria-label={`${isPlaying ? 'Pausar' : 'Reproducir'} ${track.name}`} className="group relative size-11 shrink-0 rounded-xl text-white focus-visible:outline-2 focus-visible:outline-ring">
              <MusicCover src={track.image} />
              <span className={cn('absolute inset-0 grid place-items-center rounded-xl bg-black/45 transition-opacity group-focus-visible:opacity-100 group-hover:opacity-100', active ? 'opacity-100' : 'opacity-0')}>
                <Action aria-hidden className="size-4" />
              </span>
            </button>
            <div className="min-w-0">
              <button type="button" onClick={() => onPlay(index)} className="block w-full truncate text-left text-sm font-semibold hover:underline" title={track.name}>{track.name}</button>
              {track.artistId ? <button type="button" onClick={() => onOpenArtist(track.artistId!)} className="block w-full truncate text-left text-xs text-muted-foreground hover:underline" title={track.artist}>{track.artist}</button>
                : <p className="truncate text-xs text-muted-foreground">{track.artist}</p>}
            </div>
            <div className="flex min-w-0 items-center gap-1 sm:gap-2">
              <span className="hidden min-w-9 text-right text-xs tabular-nums text-muted-foreground sm:block">{formatMusicTime(track.duration_ms)}</span>
              <button type="button" aria-pressed={favorite} aria-label={`Favorito ${track.name}`} disabled={pending.has(`like:${track.id}`)} onClick={() => onLike(track)} className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
                <Heart aria-hidden className={cn('size-4', favorite && 'fill-current text-[var(--music-accent)]')} />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`Opciones de ${track.name}`} className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><MoreHorizontal aria-hidden className="size-4" /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-[60dvh] max-w-64 overflow-y-auto">
                  <DropdownMenuItem onSelect={() => onQueue(track)}><ListEnd className="size-4" /> Poner a continuación</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Añadir a una lista</DropdownMenuLabel>
                  {playlists.length === 0 && <DropdownMenuItem onSelect={() => onCreatePlaylist(track)}>Crear lista con esta pista</DropdownMenuItem>}
                  {playlists.map(list => <DropdownMenuItem key={list.id} disabled={pending.has(`playlist:${list.id}`)} onSelect={() => onAdd(list.id, track)}><span className="truncate">{list.name}</span></DropdownMenuItem>)}
                  {onRemove && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onRemove(track)}>Quitar de esta lista</DropdownMenuItem></>}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
