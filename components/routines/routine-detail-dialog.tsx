'use client'

import { useLastModalValue } from '@/hooks/use-last-modal-value'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Routine } from '@/types/routine'
import { RoutineDetailView } from './routine-detail-view'
import { ActiveWorkoutSession } from './active-workout-session'
import { useState } from 'react'

interface RoutineDetailDialogProps {
  open: boolean
  onClose: () => void
  routine: Routine | null
  onUpdateProgress: (routineId: string, taskId: string, completed: boolean) => void
}

export function RoutineDetailDialog({ open, onClose, routine: selectedRoutine, onUpdateProgress }: RoutineDetailDialogProps) {
  const routine = useLastModalValue(selectedRoutine)
  const [workoutDayId, setWorkoutDayId] = useState<string | null>(null)

  const handleClose = onClose

  if (!routine) return null

  const handleCompleteWorkout = () => {
    setWorkoutDayId(null)
    onClose()
  }

  const handleCancelWorkout = () => {
    setWorkoutDayId(null)
  }

  return (
    <>
      {workoutDayId && (
        <ActiveWorkoutSession
          routine={routine}
          initialDayId={workoutDayId}
          onComplete={handleCompleteWorkout}
          onCancel={handleCancelWorkout}
        />
      )}
      <Dialog open={open} onOpenChange={(o) => !o && handleClose()}>
        <DialogContent
          motionId={`routine-${routine.id}`}
          data-testid="routine-detail-dialog"
          className="w-[calc(100vw-1.5rem)] h-[min(88dvh,900px)] p-0 [&>button]:text-foreground [&>button]:z-20 z-[5001] rounded-[24px] sm:max-w-4xl md:w-[95vw] md:h-[90dvh] md:rounded-[32px] overflow-hidden !bg-popover/95 text-popover-foreground backdrop-blur-xl border border-border"
        >
          {/* Content Viewport — overflow-y-auto directly on this div */}
          <DialogTitle className="sr-only">{routine.name}</DialogTitle>
          <DialogDescription className="sr-only">Detalle y ejercicios de la rutina.</DialogDescription>
          <div data-testid="routine-detail-scroll" className="relative z-10 h-full w-full overflow-y-auto custom-scrollbar">
            <div className="p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:p-8 lg:p-10">
              <RoutineDetailView
                key={routine.id}
                routine={routine}
                onStartWorkout={setWorkoutDayId}
              />
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
