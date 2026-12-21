'use client'

import type { ReactNode } from 'react'
import { motion, type HTMLMotionProps } from 'framer-motion'

type MotionDivStyle = HTMLMotionProps<'div'>['style']

export type HeroSceneLayer = {
  id: string
  content: ReactNode
  className: string
  style?: MotionDivStyle
}

type LandingHeroParallaxProps = {
  reduceMotion: boolean | null
  layers: HeroSceneLayer[]
}

/**
 * An actual composited scene, rather than a single background that is merely
 * translated. Each supplied asset is an independently moving depth plane.
 * The ordered list is intentionally explicit: a Novo hero is a stack of scene
 * layers, not one visual behind a product card.
 * The parent owns motion values so the scene remains deterministic and has a
 * no-motion equivalent for accessibility.
 */
export function LandingHeroParallax({
  reduceMotion,
  layers,
}: LandingHeroParallaxProps) {
  return (
    <>
      {layers.map((layer) => (
        <motion.div
          key={layer.id}
          data-testid={`landing-hero-parallax-${layer.id}`}
          aria-hidden="true"
          className={`pointer-events-none absolute ${layer.className}`}
          style={reduceMotion ? undefined : layer.style}
        >
          {layer.content}
        </motion.div>
      ))}
    </>
  )
}
