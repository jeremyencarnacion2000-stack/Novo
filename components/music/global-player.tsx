'use client'

import { ReactNode, useEffect, useRef } from 'react'
import { usePlayerStore } from '@/lib/player-store'
import { useToast } from '@/components/ui/use-toast'
import { createClientIdempotencyKey } from '@/lib/client-idempotency'

interface GlobalPlayerProps {
  children?: ReactNode
  initialLoadRequested?: boolean
}

declare global {
  interface Window {
    onYouTubeIframeAPIReady: () => void;
    YT: any;
  }
}

export function GlobalPlayer({ children, initialLoadRequested = false }: GlobalPlayerProps) {
  const playerRef = useRef<any>(null)
  const apiLoadedRef = useRef(false)
  
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const volume = usePlayerStore((state) => state.volume)
  const nextTrack = usePlayerStore((state) => state.nextTrack)
  const setProgress = usePlayerStore((state) => state.setProgress)
  const setReady = usePlayerStore((state) => state.setReady)
  const isReady = usePlayerStore((state) => state.isReady)
  const seekRequest = usePlayerStore((state) => state.seekRequest)

  const { toast } = useToast()

  // Refs to prevent redundant triggers
  const requestedTrackId = useRef<string | null>(null)
  const endedTrackId = useRef<string | null>(null)
  const syncIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const syncVisibilityHandlerRef = useRef<(() => void) | null>(null)
  const consecutiveErrors = useRef<number>(0)
  const recordedTrackId = useRef<string | null>(null)

  // ─── Mobile detection (pointer coarse = touch device) ────────────────────
  // On mobile, we NEVER auto-load the YouTube script reactively.
  // It must come from a real onClick event dispatched via 'youtube:load-api'.
  const isMobile = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1

  // ─── Facade: Core API loader — called only on demand ───────────────────────
  function loadYouTubeAPI() {
    if (apiLoadedRef.current) return
    apiLoadedRef.current = true

    window.onYouTubeIframeAPIReady = () => {
      playerRef.current = new window.YT.Player('youtube-player-container', {
        height: '1',
        width: '1',
        videoId: '',
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          playsinline: 1,
          enablejsapi: 1,
          origin: typeof window !== 'undefined' ? window.location.origin : '*'
        },
        events: {
          onReady: onPlayerReady,
          onStateChange: onPlayerStateChange,
          onError: onPlayerError
        }
      })
    }

    // If the YT API was already injected (e.g. hot reload), initialize immediately
    if (window.YT && window.YT.Player) {
      window.onYouTubeIframeAPIReady()
      return
    }

    const tag = document.createElement('script')
    tag.src = 'https://www.youtube.com/iframe_api'
    tag.async = true
    tag.onerror = () => {
      apiLoadedRef.current = false
      tag.remove()
      toast({ title: 'No se pudo cargar el reproductor', description: 'Vuelve a pulsar Reproducir para reintentar.', variant: 'destructive' })
    }
    document.head.appendChild(tag)
  }

  // ─── 1. Deferred initialization: strictly event-driven ────────────────────
  // The ONLY allowed trigger is the 'youtube:load-api' CustomEvent, which is
  // dispatched exclusively from real onClick handlers in ContextHub.
  // NO passive listeners (scroll, pointermove, touchstart) are used.
  useEffect(() => {
    const handleLoadRequest = () => loadYouTubeAPI()
    window.addEventListener('youtube:load-api', handleLoadRequest)

    return () => {
      window.removeEventListener('youtube:load-api', handleLoadRequest)
      if (playerRef.current?.destroy) {
        playerRef.current.destroy()
        playerRef.current = null
      }
      stopProgressSync()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ─── Auto-load only on DESKTOP when a track is selected programmatically ──
  // On mobile (isMobile=true), we skip this reactive trigger entirely to
  // prevent main-thread injection during hydration.
  // Preserve an explicit mobile tap that happened before this lazy chunk loaded.
  useEffect(() => {
    if (initialLoadRequested) loadYouTubeAPI()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLoadRequested])

  useEffect(() => {
    if (!isMobile && currentTrack?.id) {
      loadYouTubeAPI()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.id])

  function onPlayerReady(event: any) {
    setReady(true)
    event.target.setVolume(usePlayerStore.getState().volume * 100)
    
    // Start syncing progress
    startProgressSync()
  }

  function startProgressSync() {
    stopProgressSync()
    const tick = () => {
      const player = playerRef.current
      const track = usePlayerStore.getState().currentTrack
      if (!track || player?.getVideoData?.()?.video_id !== track.id) return
      const currentTime = player.getCurrentTime?.()
      const duration = player.getDuration?.()
      if (Number.isFinite(currentTime) && currentTime >= 0) {
        setProgress(Math.round(currentTime * 1000), Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : undefined)
      }
    }
    const startInterval = () => {
      if (document.visibilityState === 'hidden' || syncIntervalRef.current) return
      syncIntervalRef.current = setInterval(tick, 1000)
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') stopProgressSync(false)
      else startInterval()
    }
    syncVisibilityHandlerRef.current = handleVisibility
    document.addEventListener('visibilitychange', handleVisibility)
    startInterval()
  }

  function stopProgressSync(removeListener = true) {
    if (syncIntervalRef.current) {
      clearInterval(syncIntervalRef.current)
      syncIntervalRef.current = null
    }
    if (removeListener && syncVisibilityHandlerRef.current) {
      document.removeEventListener('visibilitychange', syncVisibilityHandlerRef.current)
      syncVisibilityHandlerRef.current = null
    }
  }

  function onPlayerStateChange(event: any) {
    const state = usePlayerStore.getState()
    const track = state.currentTrack
    if (!track || event.target.getVideoData?.()?.video_id !== track.id) return

    if (event.data === 1) {
      consecutiveErrors.current = 0
      endedTrackId.current = null
      startProgressSync()
      if (recordedTrackId.current !== track.id) {
        recordedTrackId.current = track.id
        fetch('/api/music/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createClientIdempotencyKey() },
          body: JSON.stringify({ trackId: track.id, title: track.name, artist: track.artist, artistId: track.artistId || '', thumbnail: track.image }),
        }).catch(() => console.warn('[music/history] could not save playback'))
      }
    } else if (event.data === 0 && endedTrackId.current !== track.id) {
      endedTrackId.current = track.id
      if (state.repeatMode === 'track' && state.isPlaying) {
        state.seekTo(0)
        event.target.playVideo?.()
      } else if (state.isPlaying) {
        void nextTrack()
      }
    }
  }

  function onPlayerError(event: any) {
    const state = usePlayerStore.getState()
    const videoId = event.target.getVideoData?.()?.video_id
    if (!state.currentTrack || (videoId && videoId !== state.currentTrack.id)) return
    consecutiveErrors.current += 1
    
    if (consecutiveErrors.current >= 3) {
      toast({
        title: "Error de reproducción",
        description: "Demasiados errores de reproducción consecutivos. Se detuvo para evitar bucles.",
        variant: "destructive"
      })
      if (state.isPlaying) void state.togglePlayPause()
      consecutiveErrors.current = 0
      return
    }

    toast({
        title: "Pista no disponible",
        description: "El reproductor intentará continuar con la siguiente pista.",
        variant: "destructive"
    })
    nextTrack()
  }

  // 2. Playback Control: Reacting to ZUSTAND changes
  useEffect(() => {
    // Crucial: Only proceed if player is initialized and methods exist
    if (!playerRef.current || !isReady || typeof playerRef.current.loadVideoById !== 'function') {
        return;
    }

    if (currentTrack?.id) {
        // Safe check for getVideoData which might not be ready yet
        let currentlyLoadedVideoId = '';
        try {
            if (typeof playerRef.current.getVideoData === 'function') {
                currentlyLoadedVideoId = playerRef.current.getVideoData()?.video_id;
            }
        } catch (e) {
            // Method might be unavailable early in hydration
        }
        
        if (currentTrack.id !== requestedTrackId.current) {
            requestedTrackId.current = currentTrack.id
            recordedTrackId.current = null
            endedTrackId.current = null
            playerRef.current.loadVideoById(currentTrack.id)
            if (!isPlaying) {
              playerRef.current.pauseVideo();
            }
        } else if (currentTrack.id === currentlyLoadedVideoId) {
            // Video is already loaded, handle play/pause sync
            const playerState = playerRef.current.getPlayerState?.();
            const YT_PLAYING = 1;
            if (isPlaying && playerState !== YT_PLAYING) {
                playerRef.current.playVideo?.();
                startProgressSync()
            } else if (!isPlaying && playerState === YT_PLAYING) {
                playerRef.current.pauseVideo?.();
                stopProgressSync()
            }
        }
    } else {
        requestedTrackId.current = null
        if (typeof playerRef.current.stopVideo === 'function') {
            playerRef.current.stopVideo()
        }
    }
  }, [currentTrack?.id, isPlaying, isReady])

  // 3. Volume control
  useEffect(() => {
    if (!playerRef.current || !isReady) return
    // YT volume is 0-100
    if (typeof playerRef.current.setVolume === 'function') {
        playerRef.current.setVolume(Math.floor(volume * 100))
    }
  }, [volume, isReady])

  useEffect(() => {
    const player = playerRef.current
    if (isReady && seekRequest && player?.getVideoData?.()?.video_id === seekRequest.trackId &&
      usePlayerStore.getState().currentTrack?.id === seekRequest.trackId) {
      player.seekTo?.(seekRequest.position / 1000, true)
    }
  }, [isReady, seekRequest])

  return (
    <>
      <div 
        id="youtube-player-container" 
        className="fixed top-0 left-0 w-1 h-1 opacity-0 pointer-events-none -z-50 overflow-hidden" 
        aria-hidden="true"
      />
      {children}
    </>
  )
}
