'use client'

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { useSession } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { ArrowLeft, AudioLines, ChevronRight, Compass, Disc3, Heart, Library, ListMusic, Mic2, Pause, Play, Plus, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { confirmNovo } from '@/lib/confirm-modal'
import { createClientIdempotencyKey } from '@/lib/client-idempotency'
import { usePlayerStore } from '@/lib/player-store'
import { cn } from '@/lib/utils'
import { MusicCover } from '@/components/music/music-cover'
import { MusicTrackList } from '@/components/music/music-track-list'
import { coverOf, readCollections, readTrack, readTracks, type MusicCollection, type MusicTrack, type SavedPlaylist } from '@/components/music/music-catalog'
import styles from './music.module.css'

const tabs = [
  { id: 'home', label: 'Escuchar', icon: AudioLines },
  { id: 'discover', label: 'Explorar', icon: Compass },
  { id: 'artists', label: 'Artistas', icon: Mic2 },
  { id: 'albums', label: 'Álbumes', icon: Disc3 },
  { id: 'library', label: 'Biblioteca', icon: Library },
  { id: 'liked', label: 'Favoritas', icon: Heart },
] as const

type Tab = typeof tabs[number]['id']
type Detail = { type: 'artist' | 'album' | 'curated' | 'playlist'; id: string }
type Catalog = { topTracks?: unknown; topArtists?: unknown; playlists?: unknown }
type DetailData = { id?: string; name?: string; artist?: string; topSongs?: unknown; topAlbums?: unknown; similarArtists?: unknown; tracks?: unknown; items?: unknown }

async function catalogRequest<T>([path]: readonly [string, string]): Promise<T> {
  const response = await fetch(path, { cache: 'no-store' })
  if (!response.ok) throw new Error('Música no disponible')
  return response.json()
}

async function writeMusic(url: string, method: string, body?: unknown, key?: string) {
  const response = await fetch(url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error('No se pudo guardar el cambio')
  return response
}

function Notice({ children, retry }: { children: React.ReactNode; retry?: () => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/75 bg-popover/95 p-4 text-sm text-muted-foreground">
    <p role={retry ? 'alert' : 'status'}>{children}</p>
    {retry && <Button size="sm" variant="outline" className="rounded-full" onClick={retry}>Reintentar</Button>}
  </div>
}

function trackAlbums(tracks: MusicTrack[]): MusicCollection[] {
  return [...new Map(tracks.filter(track => track.albumId && track.album).map(track => [track.albumId!, { id: track.albumId!, name: track.album!, image: track.image, subtitle: track.artist }])).values()]
}

function CollectionGrid({ entries, onOpen }: { entries: MusicCollection[]; onOpen: (id: string) => void }) {
  return <ul className={styles.coverGrid}>{entries.map(entry => (
    <li key={entry.id} className="min-w-0">
      <button type="button" className="group grid w-full min-w-0 gap-1.5 rounded-2xl p-1.5 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => onOpen(entry.id)}>
        <MusicCover className="mb-1 rounded-2xl" src={entry.image} />
        <span className="truncate text-sm font-semibold group-hover:underline" title={entry.name}>{entry.name}</span>
        {entry.subtitle && <span className="truncate text-xs text-muted-foreground">{entry.subtitle}</span>}
      </button>
    </li>
  ))}</ul>
}

function ListeningPanel({ onArtist, onAlbum, onQueue, onLike, liked, pending }: {
  onArtist: (id: string) => void
  onAlbum: (id: string) => void
  onQueue?: () => void
  onLike: (track: MusicTrack) => void
  liked: ReadonlySet<string>
  pending: ReadonlySet<string>
}) {
  const current = usePlayerStore(state => state.currentTrack)
  const queue = usePlayerStore(state => state.queue)
  const clear = usePlayerStore(state => state.clearQueue)
  const album = readTrack(current)?.album
  const visibleQueue = onQueue ? queue.slice(0, 1) : queue
  return <div className={styles.listeningStack}>
    <div className={styles.nowPlaying}>
      <h2 className={styles.panelTitle}>Ahora suena</h2>
      {current ? <>
        <MusicCover src={current.image} className={styles.nowCover} />
        <div className={styles.nowPlayingInfo}>
          <div className={styles.panelTrack}>
            <p className={styles.panelTrackTitle}>{current.name}</p>
            {current.artistId
              ? <button type="button" onClick={() => onArtist(current.artistId!)} className={styles.panelArtist}>{current.artist}</button>
              : <p className={styles.panelArtist}>{current.artist}</p>}
          </div>
          <Button type="button" variant="ghost" size="icon" className={styles.panelFavorite}
            aria-label={`Favorito ${current.name}`} aria-pressed={liked.has(current.id)}
            disabled={pending.has(`like:${current.id}`)} onClick={() => onLike(current)}>
            <Heart aria-hidden className={cn('size-4', liked.has(current.id) && 'fill-current')} />
          </Button>
        </div>
      </> : <p className={styles.panelHint}>Elige una pista para empezar a escuchar.</p>}
    </div>
    {current?.albumId && <button type="button" className={styles.albumLink} onClick={() => onAlbum(current.albumId!)}>
      <Disc3 aria-hidden className="size-5 shrink-0" />
      <span className={styles.panelTrack}>
        <span className={styles.panelCaption}>Álbum de la pista</span>
        <span className="truncate">{album || 'Ver álbum'}</span>
      </span>
      <ChevronRight aria-hidden className="ml-auto size-4 shrink-0" />
    </button>}
    <div className={styles.queueCard}>
      <div className={styles.queueHeader}>
        <h2 className={styles.panelTitle}>Cola manual</h2>
        {onQueue ? <button type="button" onClick={onQueue} className={styles.panelAction}>Ver cola</button>
          : queue.length > 0 && <button type="button" onClick={clear} className={styles.panelAction}>Vaciar</button>}
      </div>
      {queue.length ? <ol className={styles.queueList}>
        {visibleQueue.map((track, index) => <li key={track.id + '-' + index}>
          <MusicCover src={track.image} className="size-8 shrink-0 rounded-lg" />
          <div className={styles.panelTrack}>
            <p className="truncate">{track.name}</p>
            <p className={`${styles.panelCaption} truncate`}>{track.artist}</p>
          </div>
        </li>)}
      </ol> : <p className={styles.panelHint}>Añade una pista desde su menú de opciones.</p>}
    </div>
  </div>
}

function MusicRoom({ owner, initialArtist }: { owner: string; initialArtist: string }) {
  const [tab, setTab] = useState<Tab>('home')
  const [detail, setDetail] = useState<Detail | null>(initialArtist ? { type: 'artist', id: initialArtist } : null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [searchRetry, setSearchRetry] = useState(0)
  const [searchResult, setSearchResult] = useState<{ query: string; tracks: MusicTrack[]; failed: boolean } | null>(null)
  const [playlistOpen, setPlaylistOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [playlistTrack, setPlaylistTrack] = useState<MusicTrack>()
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const pendingRef = useRef(new Set<string>())
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const createKey = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const currentTrack = usePlayerStore(state => state.currentTrack)
  const playing = usePlayerStore(state => state.isPlaying)
  const dockVisible = usePlayerStore(state => state.isOpen && Boolean(state.currentTrack))
  const setLikedTracks = usePlayerStore(state => state.setLikedTracks)

  const preferences = { shouldRetryOnError: false, revalidateOnFocus: false }
  const libraryKey = (path: string) => owner ? [path, owner] as const : null
  const home = useSWR(libraryKey('/api/ytmusic/home'), catalogRequest<Catalog>, preferences)
  const likes = useSWR(libraryKey('/api/music/liked'), catalogRequest<unknown[]>, preferences)
  const follow = useSWR(libraryKey('/api/music/follow'), catalogRequest<{ artistId: string }[]>, preferences)
  const history = useSWR(libraryKey('/api/music/history'), catalogRequest<unknown[]>, preferences)
  const library = useSWR(libraryKey('/api/music/playlists'), catalogRequest<SavedPlaylist[]>, preferences)
  const detailPath = detail?.type === 'artist' || detail?.type === 'album'
    ? `/api/ytmusic/${detail.type}/${encodeURIComponent(detail.id)}`
    : detail?.type === 'curated' ? `/api/ytmusic/playlists/${encodeURIComponent(detail.id)}/tracks` : null
  const detailResource = useSWR(detailPath ? libraryKey(detailPath) : null, catalogRequest<DetailData>, preferences)

  useEffect(() => {
    if (!search || !owner) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/ytmusic/search?' + new URLSearchParams({ q: search }), { signal: controller.signal })
        if (!response.ok) throw new Error('No se pudo buscar')
        const data = await response.json()
        if (!Array.isArray(data?.tracks)) throw new Error('Respuesta de búsqueda inválida')
        if (!controller.signal.aborted) setSearchResult({ query: search, tracks: readTracks(data.tracks), failed: false })
      } catch {
        if (!controller.signal.aborted) setSearchResult({ query: search, tracks: [], failed: true })
      }
    }, 280)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [search, searchRetry, owner])

  useEffect(() => {
    if (likes.data) setLikedTracks(readTracks(likes.data).map(track => track.id))
  }, [likes.data, setLikedTracks])

  function resetSearch() {
    setQuery('')
    setSearch('')
    setSearchResult(null)
  }

  function navigate(next: Tab) {
    resetSearch()
    setTab(next)
    setDetail(null)
    scrollRef.current?.scrollTo?.(0, 0)
  }

  function openDetail(type: Detail['type'], id: string) {
    resetSearch()
    setDetail({ type, id })
    setQueueOpen(false)
    scrollRef.current?.scrollTo?.(0, 0)
  }

  function editQuery(value: string) {
    const trimmed = value.trim()
    setQuery(value)
    if (trimmed !== search) setSearchResult(null)
    setSearch(trimmed)
  }

  async function runWrite(key: string, operation: () => Promise<void>, message: string) {
    if (!owner || pendingRef.current.has(key)) return
    pendingRef.current.add(key)
    setPending(new Set(pendingRef.current))
    setNotice(null)
    try {
      await operation()
    } catch {
      setNotice({ text: message, error: true })
    } finally {
      pendingRef.current.delete(key)
      setPending(new Set(pendingRef.current))
    }
  }

  const playlists = Array.isArray(library.data) ? library.data : []
  const likedTracks = readTracks(likes.data)
  const liked = new Set(likedTracks.map(track => track.id))
  const followed = new Set((Array.isArray(follow.data) ? follow.data : []).map(artist => artist.artistId))
  const artist = detail?.type === 'artist' ? detailResource.data : null
  const saved = detail?.type === 'playlist' ? playlists.find(list => list.id === detail.id) : undefined
  const trending = readTracks(home.data?.topTracks)
  const recent = readTracks(history.data)
  const featured = trending[0] ?? recent[0] ?? likedTracks[0]
  const artists = readCollections(home.data?.topArtists)
  const curated = readCollections(home.data?.playlists)
  const albums = trackAlbums(trending)
  const artistId = detail?.type === 'artist' ? detail.id : undefined

  function play(tracks: MusicTrack[], index: number, label: string) {
    const track = tracks[index]
    if (!track) return
    window.dispatchEvent(new CustomEvent('youtube:load-api'))
    const player = usePlayerStore.getState()
    if (player.currentTrack?.id === track.id) {
      if (player.isReady) void player.togglePlayPause()
      return
    }
    if (tracks.length > 1) player.playPlaylist({ id: detail?.id ?? label, name: label, tracks }, index, { keepQueue: true })
    else void player.playTrack(track, { keepQueue: true })
  }

  function toggleLike(track: MusicTrack) {
    const favorite = liked.has(track.id)
    void runWrite(`like:${track.id}`, async () => {
      const response = await writeMusic('/api/music/liked', 'POST', {
        trackId: track.id, action: favorite ? 'remove' : 'add',
        title: track.name, artist: track.artist, artistId: track.artistId,
        album: track.album, thumbnail: track.image, duration: track.duration_ms ? Math.round(track.duration_ms) : undefined,
      })
      const persisted = favorite ? null : await response.json()
      await likes.mutate(previous => {
        const remaining = (previous ?? []).filter(row => readTracks([row])[0]?.id !== track.id)
        return persisted ? [persisted, ...remaining] : remaining
      }, { revalidate: false })
    }, 'No se pudo actualizar la pista favorita.')
  }

  function updatePlaylist(id: string, track: MusicTrack, remove = false) {
    void runWrite(`playlist:${id}`, async () => {
      const list = playlists.find(item => item.id === id)
      if (!list) return
      const tracks = readTracks(list.tracks)
      if (!remove && tracks.some(item => item.id === track.id)) {
        setNotice({ text: 'La pista ya está en esta lista.' })
        return
      }
      const updated = remove ? tracks.filter(item => item.id !== track.id) : [...tracks, track]
      await writeMusic(`/api/music/playlists/${encodeURIComponent(id)}`, 'PUT', { tracks: updated })
      await library.mutate(previous => previous?.map(item => item.id === id ? { ...item, tracks: updated } : item), { revalidate: false })
    }, 'No se pudo actualizar la lista.')
  }

  function openNewPlaylist(track?: MusicTrack) {
    if (playlistTrack?.id !== track?.id) createKey.current = null
    setPlaylistTrack(track)
    setPlaylistOpen(true)
  }

  function createPlaylist(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    void runWrite('create', async () => {
      createKey.current ??= createClientIdempotencyKey()
      const tracks = playlistTrack ? [playlistTrack] : []
      const response = await writeMusic('/api/music/playlists', 'POST', { name: name.trim(), description: description.trim(), tracks }, createKey.current)
      const created = await response.json() as SavedPlaylist
      await library.mutate(previous => [created, ...(previous ?? []).filter(item => item.id !== created.id)], { revalidate: false })
      createKey.current = null
      setName('')
      setDescription('')
      setPlaylistTrack(undefined)
      setPlaylistOpen(false)
      openDetail('playlist', created.id)
    }, 'No se pudo crear la lista. Puedes reintentar.')
  }

  async function deletePlaylist(id: string) {
    if (!await confirmNovo('¿Eliminar esta lista de reproducción?')) return
    await runWrite(`playlist:${id}`, async () => {
      await writeMusic(`/api/music/playlists/${encodeURIComponent(id)}`, 'DELETE')
      await library.mutate(previous => previous?.filter(list => list.id !== id), { revalidate: false })
      navigate('library')
    }, 'No se pudo eliminar la lista.')
  }

  function toggleFollow(id: string) {
    if (!artist?.name) return
    const following = followed.has(id)
    void runWrite(`artist:${id}`, async () => {
      await writeMusic('/api/music/follow', 'POST', { artistId: id, artistName: artist.name, imageUrl: coverOf(artist) ?? '', action: following ? 'unfollow' : 'follow' })
      await follow.mutate(previous => following ? (previous ?? []).filter(item => item.artistId !== id) : [...(previous ?? []), { artistId: id }], { revalidate: false })
      void home.mutate()
    }, 'No se pudo actualizar el seguimiento.')
  }

  function tracksSection(tracks: MusicTrack[], label: string, empty: string, removeId?: string) {
    if (!tracks.length) return <Notice>{empty}</Notice>
    return <MusicTrackList tracks={tracks} currentId={currentTrack?.id} playing={playing} liked={liked} pending={pending} playlists={playlists}
      onPlay={index => play(tracks, index, label)} onLike={toggleLike} onOpenArtist={id => openDetail('artist', id)}
      onQueue={track => { usePlayerStore.getState().playNext(track); setNotice({ text: `Añadida a la cola · ${track.name}` }) }}
      onAdd={updatePlaylist} onRemove={removeId ? track => updatePlaylist(removeId, track, true) : undefined} onCreatePlaylist={openNewPlaylist}
    />
  }

  const detailTracks = readTracks(saved?.tracks ?? detailResource.data?.topSongs ?? detailResource.data?.tracks ?? detailResource.data?.items)
  const detailTitle = saved?.name ?? detailResource.data?.name ?? curated.find(entry => entry.id === detail?.id)?.name ?? 'Música'
  const searchLoading = !!search && searchResult?.query !== search
  const searchAlbums = trackAlbums(searchResult?.tracks ?? [])
  const viewingDetail = !!detail && !search
  const sectionLabel = tabs.find(entry => entry.id === tab)?.label
  const canGoBack = Boolean(search || viewingDetail)
  const locationLabel = search ? 'Búsqueda' : viewingDetail ? detailTitle : sectionLabel
  const listeningProps = {
    onArtist: (id: string) => openDetail('artist', id),
    onAlbum: (id: string) => openDetail('album', id),
    onLike: toggleLike, liked, pending,
  }

  return (
    <div className={styles.room} data-dock={dockVisible}>
      <div className={styles.window}>
        <div className={styles.navigation}>
          <header className={styles.toolbar}>
            <div className={styles.brand}>
              <span className={styles.brandMark}><AudioLines aria-hidden className="size-5" /></span>
              <div className={styles.brandName}><span aria-hidden>Novo</span><h1>Música</h1></div>
            </div>
            <label className={styles.search}>
              <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <input type="search" aria-label="Buscar música" maxLength={200} value={query} onChange={event => editQuery(event.target.value)} placeholder="Buscar música" />
              {query && <button type="button" aria-label="Limpiar búsqueda" onClick={resetSearch} className={styles.searchClear}><X aria-hidden className="size-4" /></button>}
            </label>
            <Button type="button" variant="ghost" size="icon" className={styles.queueToggle} aria-label="Abrir cola" onClick={() => setQueueOpen(true)}><ListMusic aria-hidden className="size-5" /></Button>
          </header>

          <nav className={styles.nav} aria-label="Secciones de Música">
            {[
              { title: 'Catálogo', entries: tabs.slice(0, 4) },
              { title: 'Tu música', entries: tabs.slice(4) },
            ].map(group => <div key={group.title} className={styles.navGroup}>
              <p className={styles.navLabel}>{group.title}</p>
              {group.entries.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={tab === id && !detail && !search ? 'page' : undefined} onClick={() => navigate(id)}>
                <Icon aria-hidden className="size-4" /> {label}
              </button>)}
            </div>)}
          </nav>
        </div>

        <div className={styles.workspace}>
          <div ref={scrollRef} className={styles.content} data-testid="music-content">
            <div className={styles.location} data-back={canGoBack}>
              {canGoBack && <button type="button" onClick={() => search ? resetSearch() : setDetail(null)} className={styles.back} aria-label="Volver"><ArrowLeft aria-hidden className="size-4" /></button>}
              <span>Música</span><ChevronRight aria-hidden className="size-3.5 shrink-0" /><span className="truncate text-foreground">{locationLabel}</span>
            </div>
            {notice && <div className={styles.feedback}>
              <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>
              <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar aviso"><X aria-hidden className="size-4" /></button>
            </div>}
            {!owner ? <Notice>Inicia sesión en Novo para abrir tu biblioteca.</Notice>
              : search ? <section className={styles.section}>
                <h2>Resultados de búsqueda</h2>
                {searchLoading ? <Notice>Buscando música…</Notice>
                  : searchResult?.failed ? <Notice retry={() => { setSearchResult(null); setSearchRetry(value => value + 1) }}>No se pudo consultar el catálogo musical.</Notice>
                  : <>
                    {tracksSection(searchResult?.tracks ?? [], search, 'No encontramos pistas para esa búsqueda.')}
                    {searchAlbums.length > 0 && <div className={styles.section}><h2>Álbumes de los resultados</h2><CollectionGrid entries={searchAlbums} onOpen={id => openDetail('album', id)} /></div>}
                  </>}
              </section>
              : viewingDetail ? <section className={styles.section}>
                {detailResource.isLoading || (detail.type === 'playlist' && library.isLoading) ? <Notice>Cargando música…</Notice>
                  : detailResource.error ? <Notice retry={() => void detailResource.mutate()}>No se pudo abrir esta colección.</Notice>
                  : detail.type === 'playlist' && !saved ? <Notice>Esta lista no está disponible.</Notice>
                  : <>
                    <div className={styles.hero}>
                      <div className={styles.heroText}>
                        <p className={styles.eyebrow}>{detail.type === 'artist' ? 'Artista' : detail.type === 'album' ? 'Álbum' : 'Lista de reproducción'}</p>
                        <h2>{detailTitle}</h2>
                        {(saved?.description || detailResource.data?.artist) && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{saved?.description || detailResource.data?.artist}</p>}
                        <div className="mt-5 flex flex-wrap gap-2">
                          {detailTracks.length > 0 && <Button className={styles.primary} onClick={() => play(detailTracks, 0, detailTitle)}><Play aria-hidden className="size-4" /> Reproducir</Button>}
                          {artistId && artist && <Button variant="outline" className="rounded-full" aria-pressed={followed.has(artistId)} disabled={pending.has(`artist:${artistId}`)} onClick={() => toggleFollow(artistId)}>{followed.has(artistId) ? 'Siguiendo' : 'Seguir'}</Button>}
                          {saved && <Button variant="ghost" size="icon" aria-label="Eliminar lista" disabled={pending.has(`playlist:${saved.id}`)} onClick={() => void deletePlaylist(saved.id)}><Trash2 aria-hidden className="size-4" /></Button>}
                        </div>
                      </div>
                      <MusicCover src={coverOf(detailResource.data) ?? detailTracks[0]?.image ?? curated.find(entry => entry.id === detail.id)?.image} className={styles.heroCover} />
                    </div>
                    {tracksSection(detailTracks, detailTitle, 'Todavía no hay pistas en esta colección.', saved?.id)}
                    {readCollections(artist?.topAlbums).length > 0 && <div className={styles.section}><h2>Álbumes</h2><CollectionGrid entries={readCollections(artist?.topAlbums)} onOpen={id => openDetail('album', id)} /></div>}
                    {readCollections(artist?.similarArtists).length > 0 && <div className={styles.section}><h2>Artistas relacionados</h2><CollectionGrid entries={readCollections(artist?.similarArtists)} onOpen={id => openDetail('artist', id)} /></div>}
                  </>}
              </section>
              : tab === 'library' ? <section className={styles.section}>
                <div className="flex flex-wrap items-center justify-between gap-3"><h2>Tus listas</h2><Button className={styles.primary} onClick={() => openNewPlaylist()}><Plus aria-hidden className="size-4" /> Nueva lista</Button></div>
                {library.error ? <Notice retry={() => void library.mutate()}>No se pudo cargar tu biblioteca.</Notice> : library.isLoading ? <Notice>Cargando listas…</Notice>
                  : playlists.length ? <CollectionGrid entries={playlists.map(list => ({ id: list.id, name: list.name, image: readTracks(list.tracks)[0]?.image, subtitle: `${readTracks(list.tracks).length} pistas` }))} onOpen={id => openDetail('playlist', id)} />
                  : <Notice>Todavía no tienes listas de reproducción.</Notice>}
              </section>
              : tab === 'liked' ? <section className={styles.section}>
                <h2>Favoritas</h2>
                {likes.error ? <Notice retry={() => void likes.mutate()}>No se pudieron cargar tus favoritas.</Notice> : likes.isLoading ? <Notice>Cargando favoritas…</Notice> : tracksSection(likedTracks, 'Favoritas', 'Marca una pista con el corazón para guardarla aquí.')}
              </section>
              : <>
                {home.error && <Notice retry={() => void home.mutate()}>No se pudo cargar el catálogo musical.</Notice>}
                {home.isLoading && !featured ? <Notice>Cargando música…</Notice> : tab === 'artists' || tab === 'albums' || tab === 'discover' ? <section className={styles.section}>
                  <h2>{tab === 'artists' ? 'Artistas' : tab === 'albums' ? 'Álbumes' : 'Listas para explorar'}</h2>
                  {(tab === 'artists' ? artists : tab === 'albums' ? albums : curated).length > 0
                    ? <CollectionGrid entries={tab === 'artists' ? artists : tab === 'albums' ? albums : curated} onOpen={id => openDetail(tab === 'artists' ? 'artist' : tab === 'albums' ? 'album' : 'curated', id)} />
                    : !home.error && <Notice>{tab === 'albums' ? 'Busca una canción para explorar su álbum desde el catálogo.' : 'No hay resultados disponibles en esta sección.'}</Notice>}
                </section> : <>
                  {featured && <section className={styles.hero} aria-label="Selección musical">
                    <div className={styles.heroText}>
                      <p className={styles.eyebrow}>{trending.length ? 'Del catálogo' : 'De tu biblioteca'}</p>
                      <h2>{featured.artistId ? featured.artist : featured.name}</h2>
                      <p className="mt-2 break-words text-sm text-muted-foreground">{featured.artistId ? featured.name : featured.artist}</p>
                      <div className="mt-5 flex flex-wrap gap-2">
                        <Button className={styles.primary} onClick={() => play(trending.length ? trending : [featured], 0, 'Selección musical')}>
                          {currentTrack?.id === featured.id && playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}
                          {currentTrack?.id === featured.id && playing ? 'Pausar' : 'Reproducir'}
                        </Button>
                        {featured.artistId && <Button variant="outline" className="rounded-full" onClick={() => openDetail('artist', featured.artistId!)}>Ver artista</Button>}
                      </div>
                    </div>
                    <MusicCover src={featured.image} className={styles.heroCover} />
                  </section>}
                  {trending.length > 0 && <section className={styles.section}><h2>Escucha sugerida</h2>{tracksSection(trending.slice(0, 12), 'Escucha sugerida', '')}</section>}
                  {recent.length > 0 && <section className={styles.section}><h2>Escuchadas recientemente</h2>{tracksSection(recent.slice(0, 8), 'Recientes', '')}</section>}
                  {!featured && !home.error && <Notice>Busca una canción para empezar a escuchar.</Notice>}
                </>}
              </>}
          </div>

          <aside className={styles.listening} aria-label="Reproducción y cola">
            <ListeningPanel {...listeningProps} onQueue={() => setQueueOpen(true)} />
          </aside>
        </div>
      </div>

      <Dialog open={queueOpen} onOpenChange={setQueueOpen}>
        <DialogContent motionPreset="center" mobilePresentation="sheet" className="max-h-[85dvh] overflow-y-auto rounded-3xl !bg-popover text-popover-foreground">
          <DialogTitle>Reproducción</DialogTitle>
          <DialogDescription className="sr-only">Pista actual y canciones añadidas a la cola manual.</DialogDescription>
          <ListeningPanel {...listeningProps} />
        </DialogContent>
      </Dialog>

      <Dialog open={playlistOpen} onOpenChange={open => { if (!pending.has('create')) setPlaylistOpen(open) }}>
        <DialogContent motionPreset="center" mobilePresentation="sheet" className="rounded-3xl !bg-popover text-popover-foreground sm:max-w-md">
          <DialogTitle>Nueva lista</DialogTitle>
          <DialogDescription>{playlistTrack ? `La lista empezará con «${playlistTrack.name}».` : 'Guarda tu selección de pistas.'}</DialogDescription>
          <form className="grid gap-4" onSubmit={createPlaylist}>
            <label className="grid gap-2 text-sm font-medium">Nombre
              <Input required aria-label="Nombre de la lista" maxLength={120} value={name} disabled={pending.has('create')} onChange={event => { createKey.current = null; setName(event.target.value) }} />
            </label>
            <label className="grid gap-2 text-sm font-medium">Descripción opcional
              <textarea maxLength={500} className="rounded-xl border border-border bg-background p-2.5 text-sm" value={description} disabled={pending.has('create')} onChange={event => { createKey.current = null; setDescription(event.target.value) }} />
            </label>
            {playlistOpen && notice?.error && <p role="alert" className="text-sm text-muted-foreground">{notice.text}</p>}
            <Button type="submit" className={styles.primary} disabled={pending.has('create') || !name.trim()}>{pending.has('create') ? 'Guardando…' : 'Crear lista'}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function MusicEntry() {
  const { data: session, status } = useSession()
  const search = useSearchParams()
  const owner = session?.user?.id || session?.user?.email || ''
  if (status === 'loading') return <div className="p-6 text-sm text-muted-foreground" role="status">Cargando música…</div>
  const artist = search?.get('artist')?.trim().slice(0, 300) ?? ''
  return <MusicRoom key={owner + ':' + artist} owner={owner} initialArtist={artist} />
}

export default function MusicPage() {
  return <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Cargando música…</div>}><MusicEntry /></Suspense>
}
