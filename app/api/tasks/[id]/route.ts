import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { updateTaskSchema } from '@/lib/schemas/task'
import { z } from 'zod'
import { emitTwinSignal } from '@/lib/twin-signal'
import { syncTaskToCalendars } from '@/lib/task-calendar-sync'
import { syncTaskChecklist } from '@/lib/task-checklist-sync'
import { advanceRecurringTask } from '@/lib/mcp/planning-executor'

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json()
    const parsedBody = updateTaskSchema.safeParse(body)

    if (!parsedBody.success) {
      return NextResponse.json({ error: parsedBody.error.format() }, { status: 400 })
    }

    const { title, status, priority, dueDate, projectId, tags } = parsedBody.data

    // Verify the task belongs to the user
    const existingTask = await prisma.task.findFirst({
      where: {
        id,
        userId: session.user.id
      }
    })

    if (!existingTask) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }
    if (projectId && !(await prisma.project.findFirst({ where: { id: projectId, userId: session.user.id, archivedAt: null }, select: { id: true } }))) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 })
    }

    const update = {
      where: { id },
      data: {
        ...(title !== undefined && { title }),
        ...(status !== undefined && { status }),
        ...(priority !== undefined && { priority }),
        ...(dueDate !== undefined && { dueDate }),
        ...(projectId !== undefined && { projectId }),
        ...(tags !== undefined && { tags: JSON.stringify(tags) })
      }
    }
    const updatedTask = status === 'done' && existingTask.status !== 'done'
      ? await prisma.$transaction(async (tx) => {
          const task = await tx.task.update(update)
          await advanceRecurringTask(tx, task)
          return task
        })
      : await prisma.task.update(update)

    if (dueDate !== undefined || title !== undefined || priority !== undefined) {
      try {
        await syncTaskToCalendars({
          userId: session.user.id,
          taskId: updatedTask.id,
          title: updatedTask.title,
          dueDate: updatedTask.dueDate,
          priority: updatedTask.priority,
        })
      } catch (calendarError) {
        console.warn('[tasks] Calendar sync skipped.')
      }
    }

    if (dueDate !== undefined || title !== undefined || priority !== undefined || status !== undefined) {
      try {
        await syncTaskChecklist({
          userId: session.user.id,
          taskId: updatedTask.id,
          title: updatedTask.title,
          priority: updatedTask.priority,
          status: updatedTask.status,
          dueDate: updatedTask.dueDate,
        })
      } catch {
        console.warn('[tasks] Checklist sync skipped.')
      }
    }

    // Emit behavioral signal based on status transition (fire-and-forget)
    if (status === 'done' && existingTask.status !== 'done') {
      emitTwinSignal({ userId: session.user.id, signal: 'task_completed' })
    } else if (status === 'todo' && existingTask.status === 'in-progress') {
      // Task moved back to todo after being started = deferred
      emitTwinSignal({ userId: session.user.id, signal: 'task_deferred' })
    }

    return NextResponse.json(updatedTask)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 })
    }
    console.error('Error updating task.')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    // Verify the task belongs to the user
    const existingTask = await prisma.task.findFirst({
      where: {
        id,
        userId: session.user.id
      }
    })

    if (!existingTask) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }

    await prisma.task.delete({
      where: { id }
    })

    return NextResponse.json({ message: 'Task deleted successfully' })
  } catch (error) {
    console.error('Error deleting task.')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
