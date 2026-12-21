import { act, render } from '@testing-library/react'
import { usePlayerStore } from '@/lib/player-store'
import { GlobalPlayer } from './global-player'

it('seeks the active video, uses its reported duration and records only confirmed playback', () => {
  jest.useFakeTimers()
  const originalFetch = global.fetch
  const originalYT = window.YT
  const originalReady = window.onYouTubeIframeAPIReady
  global.fetch = jest.fn().mockResolvedValue({ ok: true })
  const song = { id: 'video-1', uri: 'video-1', name: 'Marea', artist: 'Yara', image: undefined, duration_ms: 100000 }
  usePlayerStore.setState({ currentTrack: song, isPlaying: true, isReady: false })
  let targetVideo = ''
  let nativeEvents: Record<string, (event: unknown) => void> = {}
  const player = {
    setVolume: jest.fn(),
    loadVideoById: jest.fn((id: string) => { targetVideo = id }),
    getVideoData: () => ({ video_id: targetVideo }),
    getCurrentTime: () => 0,
    getDuration: () => 120,
    seekTo: jest.fn(),
    destroy: jest.fn(),
  }
  window.YT = { Player: jest.fn((_id, args) => { nativeEvents = args.events; return player }) }
  const { unmount } = render(<GlobalPlayer initialLoadRequested />)
  try {
    act(() => nativeEvents.onReady({ target: player }))
    expect(global.fetch).not.toHaveBeenCalled()
    act(() => nativeEvents.onStateChange({ target: player, data: 1 }))
    act(() => nativeEvents.onStateChange({ target: player, data: 1 }))
    expect(global.fetch).toHaveBeenCalledTimes(1)
    act(() => jest.advanceTimersByTime(1000))
    expect(usePlayerStore.getState().currentTrack?.duration_ms).toBe(120000)
    act(() => usePlayerStore.getState().seekTo(35000))
    expect(player.seekTo).toHaveBeenCalledWith(35, true)
    act(() => { void usePlayerStore.getState().previousTrack() })
    expect(player.seekTo).toHaveBeenLastCalledWith(0, true)
    targetVideo = 'previous-video'
    act(() => usePlayerStore.getState().seekTo(14000))
    expect(player.seekTo).toHaveBeenCalledTimes(2)
  } finally {
    unmount()
    window.YT = originalYT
    window.onYouTubeIframeAPIReady = originalReady
    global.fetch = originalFetch
    usePlayerStore.getState().resetPlayer()
    jest.useRealTimers()
  }
})
