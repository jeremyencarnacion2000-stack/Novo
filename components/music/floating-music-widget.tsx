'use client';

import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import { usePlayerStore } from '@/lib/player-store';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MusicCover } from '@/components/music/music-cover';
import { formatMusicTime } from '@/components/music/music-catalog';
import styles from '@/app/music/music.module.css';
import { motion, AnimatePresence } from 'framer-motion';
import dynamic from "next/dynamic";

const NowPlayingFullscreen = dynamic(
  () => import("@/components/music/now-playing-fullscreen").then((module) => ({ default: module.NowPlayingFullscreen })),
  { ssr: false },
);
import { useMobileOverlay } from '@/components/mobile-overlay-provider';

interface Particle {
  id: number;
  x: number;
  y: number;
  scale: number;
  rotate: number;
}

const FloatingMusicWidgetComponent = () => {
  const { suppressSecondary } = useMobileOverlay();
  const pathname = usePathname();
  const isMusicPage = !!pathname?.startsWith("/music");


  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isOpen = usePlayerStore((state) => state.isOpen);
  const togglePlayPause = usePlayerStore((state) => state.togglePlayPause);
  const nextTrack = usePlayerStore((state) => state.nextTrack);
  const previousTrack = usePlayerStore((state) => state.previousTrack);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const volume = usePlayerStore((state) => state.volume);
  const progress = usePlayerStore((state) => isMusicPage ? state.progress : 0);
  const isReady = usePlayerStore((state) => state.isReady);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const shuffle = usePlayerStore((state) => isMusicPage && state.isShuffle);
  const repeat = usePlayerStore((state) => isMusicPage ? state.repeatMode : 'off');
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const toggleRepeat = usePlayerStore((state) => state.toggleRepeat);

  // ── All hooks must be declared before any conditional return ──────────────
  // Reward triggers
  const [rewardParticles, setRewardParticles] = useState<Particle[]>([]);
  // Full-screen Now Playing (opened by tapping the pill's track info)
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [fullscreenMounted, setFullscreenMounted] = useState(false);
  const openFullscreen = () => {
    setFullscreenMounted(true);
    setFullscreenOpen(true);
  };
  const rewardParticlesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Decoupled Global Reward Listener for instant feedback
  useEffect(() => {
    const handleHabitCompleted = () => {
      // A second completion should restart the same visual reward instead of
      // leaving multiple timers racing to update state. This also keeps the
      // effect deterministic when a user completes several habits quickly.
      if (rewardParticlesTimerRef.current) clearTimeout(rewardParticlesTimerRef.current);

      // Spawn dazzling crystal fragments
      const newParticles: Particle[] = Array.from({ length: 15 }).map((_, idx) => ({
        id: Date.now() + idx,
        x: (Math.random() - 0.5) * 220,
        y: (Math.random() - 0.5) * 160 - 30,
        scale: Math.random() * 0.75 + 0.35,
        rotate: Math.random() * 360
      }));
      setRewardParticles(newParticles);

      rewardParticlesTimerRef.current = setTimeout(() => {
        setRewardParticles([]);
        rewardParticlesTimerRef.current = null;
      }, 1400);
    };

    window.addEventListener('habit-completed', handleHabitCompleted);
    return () => {
      window.removeEventListener('habit-completed', handleHabitCompleted);
      if (rewardParticlesTimerRef.current) clearTimeout(rewardParticlesTimerRef.current);
      rewardParticlesTimerRef.current = null;
    };
  }, []);
  // ─────────────────────────────────────────────────────────────────────────

  const fullscreen = fullscreenMounted ? <NowPlayingFullscreen open={fullscreenOpen && isMusicPage && isOpen && Boolean(currentTrack) && !suppressSecondary} onClose={() => setFullscreenOpen(false)} /> : null;
  if (suppressSecondary) return fullscreen;

  const duration = currentTrack?.duration_ms || 0;
  const position = Math.min(progress, duration);
  const togglePlayback = () => {
    if (isReady) void togglePlayPause();
    else window.dispatchEvent(new CustomEvent('youtube:load-api'));
  };

  if (isMusicPage && isOpen && currentTrack) {
    return (
      <>
        {fullscreen}
        <section
          aria-label="Reproductor de música"
          className={styles.dock}
        >
          <button type="button" aria-label="Abrir reproductor a pantalla completa" onClick={openFullscreen} className={styles.dockTrack}>
            <MusicCover src={currentTrack.image} className={styles.dockCover} />
            <span className={styles.dockInfo}>
              <span className="truncate font-semibold">{currentTrack.name}</span>
              <span className="truncate text-muted-foreground">{currentTrack.artist}</span>
            </span>
          </button>
          <div className={styles.dockControls}>
            <Button variant="ghost" size="icon" onClick={toggleShuffle} aria-label="Aleatorio" aria-pressed={shuffle} className={styles.dockMode}>
              <Shuffle aria-hidden className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" onClick={previousTrack} aria-label="Pista anterior"><SkipBack aria-hidden className="size-4" /></Button>
            <Button size="icon" onClick={togglePlayback} aria-label={isPlaying && isReady ? 'Pausar' : 'Reproducir'} className={styles.dockPlay}>
              {isPlaying && isReady ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}
            </Button>
            <Button variant="ghost" size="icon" onClick={nextTrack} aria-label="Pista siguiente"><SkipForward aria-hidden className="size-4" /></Button>
            <Button variant="ghost" size="icon" onClick={toggleRepeat} aria-label={repeat === 'track' ? 'Repetir pista' : 'Repetir lista'} aria-pressed={repeat !== 'off'} className={styles.dockMode}>
              {repeat === 'track' ? <Repeat1 aria-hidden className="size-3.5" /> : <Repeat aria-hidden className="size-3.5" />}
            </Button>
          </div>
          <div className={styles.dockMeters}>
            <div className={styles.dockTimeline}>
              <span>{formatMusicTime(progress)}</span>
              <input type="range" aria-label="Posición de reproducción" aria-valuetext={formatMusicTime(progress)} min={0} max={Math.ceil(duration / 1000) || 1}
                value={Math.floor(position / 1000)} disabled={!isReady || duration <= 0} onChange={event => seekTo(event.target.valueAsNumber * 1000)}
                className={styles.range} style={{ '--music-range-progress': `${duration > 0 ? position / duration * 100 : 0}%` } as CSSProperties} />
              <span>{duration > 0 ? formatMusicTime(duration) : '—'}</span>
            </div>
            <div className={styles.dockVolume}>
              <Button variant="ghost" size="icon" onClick={() => setVolume(volume === 0 ? 0.5 : 0)} aria-label={volume === 0 ? 'Activar sonido' : 'Silenciar'}>
                {volume === 0 ? <VolumeX aria-hidden className="size-4" /> : <Volume2 aria-hidden className="size-4" />}
              </Button>
              <input type="range" aria-label="Volumen" min={0} max={100} value={Math.round(volume * 100)} onChange={event => setVolume(event.target.valueAsNumber / 100)}
                className={styles.range} style={{ '--music-range-progress': `${volume * 100}%` } as CSSProperties} />
            </div>
          </div>
        </section>
      </>
    );
  }

  // Render only reward particles when not on `/music` (or minimized)
  // Particles originate from center of the viewport right-edge (where the widget lives)
  const particleOrigin = {
    left: `clamp(60px, calc(100vw - 80px), 100vw)`,
    top: `clamp(80px, calc(50vh - 40px), calc(100vh - 80px))`
  }

  return (
    <>{fullscreen}<div className="fixed inset-0 pointer-events-none z-[9999] overflow-hidden">
      <AnimatePresence>
        {rewardParticles.map((p) => (
          <motion.div
            key={p.id}
            initial={{ x: 0, y: 0, scale: 0.1, opacity: 1, rotate: 0 }}
            animate={{ x: p.x, y: p.y, scale: p.scale, opacity: 0, rotate: p.rotate }}
            exit={{ opacity: 0 }}
            transition={{
              type: 'spring',
              stiffness: 190,
              damping: 13,
              mass: 0.45
            }}
            className="absolute w-3.5 h-3.5 rounded-[4px] bg-gradient-to-tr from-yellow-300 via-pink-400 to-indigo-500 border border-white/60 backdrop-blur-md shadow-[0_0_12px_rgba(236,72,153,0.5)]"
            style={particleOrigin}
          />
        ))}
      </AnimatePresence>
    </div></>
  );
};

export const FloatingMusicWidget = React.memo(FloatingMusicWidgetComponent);
