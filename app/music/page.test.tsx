import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SWRConfig } from 'swr'
import MusicPage from './page'
import { usePlayerStore } from '@/lib/player-store'

jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: { id: 'music-user' } } }),
}))

let mockArtist: string | null = null
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockArtist ? { artist: mockArtist } : {}),
}))

const first = { id: 'track1', uri: 'track1', name: 'Marea baja', artist: 'Yara', album: 'Mareas', albumId: 'album1', duration_ms: 187000, image: undefined }
const second = { id: 'track2', uri: 'track2', name: 'Órbita', artist: 'Nilda', image: undefined }
const fetchMock = jest.fn()
const response = (data: unknown, ok = true) => Promise.resolve({ ok, json: async () => data })
const originalFetch = global.fetch

function openMusic() {
  return render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><MusicPage /></SWRConfig>)
}

beforeEach(() => {
  mockArtist = null
  usePlayerStore.getState().resetPlayer()
  global.fetch = fetchMock.mockReset().mockImplementation((url: string) => {
    if (url === '/api/ytmusic/home') return response({ topTracks: [first, second] })
    if (url === '/api/ytmusic/album/album1') return response({ name: 'Mareas', tracks: [first] })
    if (url === '/api/ytmusic/artist/artist1') return response({ name: 'Yara', topSongs: [first] })
    return response([])
  })
})

afterAll(() => { global.fetch = originalFetch })

it('opens an album from the real catalog and adds a confirmed selection to the manual queue', async () => {
  openMusic()
  await screen.findByRole('button', { name: 'Reproducir Órbita' })
  const queue = screen.getByRole('complementary', { name: 'Reproducción y cola' })
  expect(within(queue).queryByText('Órbita')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Álbumes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Mareas Yara' }))
  expect(await screen.findByRole('heading', { name: 'Mareas' })).toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Opciones de Marea baja' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Poner a continuación' }))
  expect(within(queue).getByText('Marea baja')).toBeInTheDocument()
  expect(usePlayerStore.getState().queue.map(track => track.id)).toEqual(['track1'])
  fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
  fireEvent.click(screen.getByRole('button', { name: 'Escuchar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reproducir Órbita' }))
  expect(usePlayerStore.getState().queue.map(track => track.id)).toEqual(['track1'])
})

it('reports failed searches, retries and opens the actual search result', async () => {
  let attempts = 0
  fetchMock.mockImplementation((url: string) => {
    if (url.startsWith('/api/ytmusic/search?')) return ++attempts === 1 ? response({}, false) : response({ tracks: [first] })
    return response([])
  })
  openMusic()
  fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar música' }), { target: { value: 'Yara' } })
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo consultar el catálogo musical')
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  const play = await screen.findByRole('button', { name: 'Reproducir Marea baja' })
  usePlayerStore.setState({ autoPlay: false })
  fireEvent.click(play)
  expect(usePlayerStore.getState().currentTrack?.id).toBe('track1')
  expect(screen.getByRole('heading', { name: 'Álbumes de los resultados' })).toBeInTheDocument()
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('q=Yara'), expect.anything()))
})

it('includes the selected track when creating a list from its menu', async () => {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === '/api/ytmusic/home') return response({ topTracks: [first] })
    if (url === '/api/music/playlists' && init?.method === 'POST') {
      return response({ id: 'list1', ...JSON.parse(String(init.body)) })
    }
    return response([])
  })
  openMusic()
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Opciones de Marea baja' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Crear lista con esta pista' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre de la lista' }), { target: { value: 'Para concentrarme' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear lista' }))
  expect(await screen.findByRole('heading', { name: 'Para concentrarme' })).toBeInTheDocument()
  const [, request] = fetchMock.mock.calls.find(([url, init]) => url === '/api/music/playlists' && init?.method === 'POST')!
  expect(JSON.parse(request.body).tracks).toEqual([expect.objectContaining({ id: first.id })])
  expect(request.headers['Idempotency-Key']).toBeTruthy()
})

it('opens a deep linked artist in the same music view', async () => {
  mockArtist = 'artist1'
  openMusic()
  expect(await screen.findByRole('heading', { name: 'Yara' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reproducir Marea baja' })).toBeInTheDocument()
})

it('previews the next queued track and opens the full queue from the side panel', async () => {
  usePlayerStore.setState({ queue: [first, second] })
  openMusic()
  const sidePanel = screen.getByRole('complementary', { name: 'Reproducción y cola' })
  expect(within(sidePanel).getByText(first.name)).toBeInTheDocument()
  expect(within(sidePanel).queryByText(second.name)).not.toBeInTheDocument()

  fireEvent.click(within(sidePanel).getByRole('button', { name: 'Ver cola' }))
  const dialog = await screen.findByRole('dialog', { name: 'Reproducción' })
  expect(within(dialog).getByText(first.name)).toBeInTheDocument()
  expect(within(dialog).getByText(second.name)).toBeInTheDocument()
})
