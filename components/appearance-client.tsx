'use client'

import { useState } from 'react'
import { Palette, Shirt } from 'lucide-react'
import { useTranslation } from '@/lib/i18n'

const outfits = {
  everyday: {
    label: ['Everyday', 'Día a día'],
    pieces: [['Cotton T-shirt', 'Camiseta de algodón'], ['Straight-leg trousers', 'Pantalón recto'], ['Light overshirt', 'Sobrecamisa ligera']],
  },
  meeting: {
    label: ['Meeting', 'Reunión'],
    pieces: [['Button-down shirt', 'Camisa de botones'], ['Tailored trousers', 'Pantalón de vestir'], ['Unstructured blazer', 'Americana ligera']],
  },
  relaxed: {
    label: ['Relaxed', 'Relajado'],
    pieces: [['Soft T-shirt', 'Camiseta suave'], ['Relaxed trousers', 'Pantalón holgado'], ['Light sweatshirt', 'Sudadera ligera']],
  },
} as const

const palettes = {
  neutral: {
    label: ['Neutral', 'Neutra'],
    colors: [
      { name: ['Ivory', 'Marfil'], hex: '#e7ded1' },
      { name: ['Graphite', 'Grafito'], hex: '#383b41' },
      { name: ['Stone', 'Piedra'], hex: '#9d9083' },
    ],
  },
  cool: {
    label: ['Cool', 'Fría'],
    colors: [
      { name: ['Mist blue', 'Azul niebla'], hex: '#b7c9d9' },
      { name: ['Navy', 'Azul marino'], hex: '#24364f' },
      { name: ['Slate', 'Pizarra'], hex: '#657388' },
    ],
  },
  warm: {
    label: ['Warm', 'Cálida'],
    colors: [
      { name: ['Sand', 'Arena'], hex: '#d5b28a' },
      { name: ['Espresso', 'Café oscuro'], hex: '#463229' },
      { name: ['Terracotta', 'Terracota'], hex: '#ac604b' },
    ],
  },
} as const

const optionClass = 'min-h-11 flex-1 rounded-xl px-2 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
const selectedClass = 'bg-foreground text-background shadow-sm'
const unselectedClass = 'text-muted-foreground hover:text-foreground'

export default function AppearanceClient() {
  const { language } = useTranslation()
  const spanish = language === 'es'
  const index = spanish ? 1 : 0
  const [occasion, setOccasion] = useState<keyof typeof outfits>('everyday')
  const [palette, setPalette] = useState<keyof typeof palettes>('neutral')
  const outfit = outfits[occasion]
  const colors = palettes[palette].colors

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 pb-12 pt-6 sm:px-6 md:pt-10">
      <header className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{spanish ? 'Apariencia' : 'Appearance'}</h1>
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {spanish ? 'Elige la ocasión y combina prendas con una paleta para preparar tu atuendo.' : 'Choose an occasion and a palette to put together an outfit.'}
        </p>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,0.85fr)_minmax(0,1.4fr)]">
        <section className="grid gap-5 rounded-3xl border border-border/70 bg-popover/95 p-4 text-popover-foreground sm:p-6">
          <fieldset className="min-w-0">
            <legend className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Shirt className="size-4 text-muted-foreground" aria-hidden /> {spanish ? 'Ocasión' : 'Occasion'}
            </legend>
            <div className="flex rounded-2xl bg-muted/80 p-1">
              {(Object.keys(outfits) as Array<keyof typeof outfits>).map((key) => (
                <button type="button" key={key} aria-pressed={occasion === key} onClick={() => setOccasion(key)} className={`${optionClass} ${occasion === key ? selectedClass : unselectedClass}`}>
                  {outfits[key].label[index]}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Palette className="size-4 text-muted-foreground" aria-hidden /> {spanish ? 'Paleta' : 'Palette'}
            </legend>
            <div className="flex rounded-2xl bg-muted/80 p-1">
              {(Object.keys(palettes) as Array<keyof typeof palettes>).map((key) => (
                <button type="button" key={key} aria-pressed={palette === key} onClick={() => setPalette(key)} className={`${optionClass} ${palette === key ? selectedClass : unselectedClass}`}>
                  {palettes[key].label[index]}
                </button>
              ))}
            </div>
          </fieldset>
        </section>

        <section aria-labelledby="outfit-heading" className="overflow-hidden rounded-3xl border border-border/70 bg-popover/95 text-popover-foreground">
          <div className="flex h-24 gap-px bg-border" aria-hidden="true">
            {colors.map(({ hex }) => <div key={hex} className="flex-1 transition-colors duration-300 motion-reduce:transition-none" style={{ backgroundColor: hex }} />)}
          </div>
          <div className="space-y-4 p-4 sm:p-6" aria-live="polite" aria-atomic="true">
            <h2 id="outfit-heading" className="text-xl font-semibold tracking-tight">{spanish ? 'Tu combinación' : 'Your outfit'}</h2>
            <ul className="divide-y divide-border/60">
              {outfit.pieces.map((piece, position) => (
                <li key={position} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <span className="font-medium">{piece[index]}</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span aria-hidden="true" className="size-3 shrink-0 rounded-full ring-1 ring-inset ring-foreground/20" style={{ backgroundColor: colors[position].hex }} />
                    {colors[position].name[index]}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  )
}
