import { motion } from 'framer-motion'
import { Repeat2 } from 'lucide-react'
import { Routine } from '@/types/routine'
import { RoutineCard } from './routine-card'
import { springConfig } from '@/lib/design-tokens'
import { useTranslation } from '@/lib/i18n'
import { useNovoMotionPolicy } from '@/hooks/use-novo-motion-policy'

interface RoutinesListProps {
  routines: Routine[]
  onEdit: (routine: Routine) => void
  onDelete: (id: string) => void
  onView: (routine: Routine) => void
}

export function RoutinesList({ routines, onEdit, onDelete, onView }: RoutinesListProps) {
  const { language } = useTranslation()
  const animated = useNovoMotionPolicy() === 'full'
  const copy = language === 'es'
    ? { emptyTitle: 'Aún no tienes rutinas', emptyDescription: 'Crea o importa una rutina para organizar tus entrenamientos.' }
    : { emptyTitle: 'You have no routines yet', emptyDescription: 'Create or import a routine to organize your workouts.' }
  if (routines.length === 0) {
    return (
      <div className="grid justify-items-center gap-4 rounded-3xl border border-border/75 bg-popover/95 px-4 py-12 text-center text-popover-foreground">
        <div className="grid size-12 place-items-center rounded-2xl bg-muted">
          <Repeat2 aria-hidden className="size-5 text-muted-foreground" />
        </div>

        <div className="max-w-sm space-y-2">
          <p className="text-base font-semibold">
            {copy.emptyTitle}
          </p>
          <p className="text-sm text-muted-foreground">
            {copy.emptyDescription}
          </p>
        </div>

      </div>
    )
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {routines.map((routine, i) => (
        <motion.div
          key={routine.id}
          initial={animated ? { opacity: 0, y: 10 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={animated ? { ...springConfig.gentle, delay: Math.min(i, 4) * 0.04 } : { duration: 0 }}
        >
          <RoutineCard
            routine={routine}
            onEdit={onEdit}
            onDelete={onDelete}
            onView={onView}
          />
        </motion.div>
      ))}
    </div>
  )
}
