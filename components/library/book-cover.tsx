'use client'

import { useState } from 'react'
import { BookOpen } from 'lucide-react'

export function BookCover({ src }: { src?: string | null }) {
    const [failedSrc, setFailedSrc] = useState<string>()

    return src && src !== failedSrc ? (
        <img
            data-shared-item="cover"
            src={src}
            alt=""
            onError={() => setFailedSrc(src)}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
        />
    ) : (
        <div data-shared-item="cover" aria-hidden="true" className="grid h-full place-items-center bg-muted text-muted-foreground">
            <BookOpen className="size-8" />
        </div>
    )
}
