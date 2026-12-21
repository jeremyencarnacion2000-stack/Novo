'use client'

import { useState } from 'react'
import { AudioLines } from 'lucide-react'
import { cn } from '@/lib/utils'

export function MusicCover({ src, className }: { src?: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  return (
    <span className={cn('relative grid aspect-square w-full place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground', className)}>
      {src && src !== failedSrc ? (
        <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onError={() => setFailedSrc(src)} />
      ) : <AudioLines aria-hidden className="size-1/3" />}
    </span>
  )
}
