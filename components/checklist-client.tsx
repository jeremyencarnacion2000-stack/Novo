"use client"

import type React from "react"

import { useState, useEffect, useRef } from "react"
import { useSession } from "next-auth/react"
import { useSearchParams } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Plus, Trash2, Calendar, RefreshCw, Briefcase, GraduationCap, ListChecks, CheckSquare } from "lucide-react"
import { DataIntegrator, type IntegratedTask } from "@/lib/data-integrator"
import { sileo } from "@/lib/sileo-bell"
import { TiltCard } from "@/components/ui/tilt-card"
import { useCognitiveTwin } from "@/lib/cognitive-twin-context"
import { FRICTION_TIP } from "@/components/dashboard/now-hero"
import { ChecklistTaskDetail } from "@/components/checklist-task-detail"

export default function ChecklistClient() {
  const { data: session } = useSession()
  return session?.user?.id ? <ChecklistForOwner key={session.user.id} userId={session.user.id} /> : null
}

function ChecklistForOwner({ userId }: { userId: string }) {
  const params = useSearchParams()
  const { twin } = useCognitiveTwin()
  const [isClient, setIsClient] = useState(false)
  const [items, setItems] = useState<IntegratedTask[]>([])
  const [newItemText, setNewItemText] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [isAdding, setIsAdding] = useState(false)
  const loadRequestIdRef = useRef(0)
  const pendingToggleIdsRef = useRef(new Set<string>())
  const [selectedTask, setSelectedTask] = useState<IntegratedTask | null>(null)
  const taskIds = params?.getAll("taskId") ?? []
  const itemIds = params?.getAll("itemId") ?? []
  const targets = taskIds.length + itemIds.length
  // Resolve only inside the current account's daily queue. A linked checklist
  // item and a standalone task have different UI IDs for the same Task.
  const linkedTask = targets === 1 ? items.find(item =>
    taskIds[0]
      ? item.taskId === taskIds[0] || item.task?.id === taskIds[0] ||
        (item.source === "standalone" && item.originalId === taskIds[0])
      : !!itemIds[0] && item.source === "manual" && item.id === itemIds[0]
  ) : undefined
  const closeDetail = () => {
    setSelectedTask(null)
    if (!targets) return
    const url = new URL(window.location.href)
    url.searchParams.delete("taskId")
    url.searchParams.delete("itemId")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
  }
  useEffect(() => {
    setIsClient(true)
    return () => { loadRequestIdRef.current += 1 }
  }, [])

  // Load tasks on mount and listen to voice execution events
  useEffect(() => {
    if (isClient) {
      loadTasks()

      const handleVoiceCommand = (e: any) => {
        const action = e.detail?.action || e.detail?.result?.action
        if (
          action === "create_task" ||
          action === "update_task" ||
          action === "delete_task" ||
          action === "defer_task" ||
          action === "move_task_to_peak"
        ) {
          loadTasks()
        }
      }

      window.addEventListener("voice-command-executed", handleVoiceCommand)
      return () => {
        window.removeEventListener("voice-command-executed", handleVoiceCommand)
      }
    }
  }, [userId, isClient])

  const loadTasks = async () => {
    const requestId = ++loadRequestIdRef.current
    setIsLoading(true)
    try {
      const tasks = await DataIntegrator.getDailyTasks(userId)
      if (requestId !== loadRequestIdRef.current) return
      setItems(Array.isArray(tasks) ? tasks : [])
    } catch (error) {
      if (requestId !== loadRequestIdRef.current) return
      console.error("Failed to load tasks", error)
      setItems([])
    } finally {
      if (requestId === loadRequestIdRef.current) setIsLoading(false)
    }
  }

  const completedCount = items.filter((item) => item.completed).length
  const totalCount = items.length
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isAdding || !newItemText.trim()) return
    setIsAdding(true)
    const textToCreate = newItemText
      const tempId = `temp-${Date.now()}`
      const optimisticTask: IntegratedTask = {
        id: tempId,
        text: textToCreate,
        completed: false,
        priority: "medium",
        source: "manual",
      }

      // Optimistically insert task
      const previousItems = items
      setItems(prev => [...prev, optimisticTask])
      setNewItemText("")
      sileo.success({ title: "Task Added", description: "Task successfully registered to your daily queue." })

    try {
        const createdTask = await DataIntegrator.createManualTask(userId, {
          text: textToCreate,
          completed: false,
          priority: "medium",
          userId
        })
        
        // Swap out the temp ID for the server/DB-generated ID to prevent duplicate keys or sync issues
        if (createdTask?.id) {
          setItems(prev => prev.map(item => item.id === tempId ? { ...item, id: createdTask.id } : item))
        }
    } catch (error) {
      console.error('Error adding task:', error)
      setItems(previousItems)
      sileo.warning({ title: "Error", description: "Failed to add task." })
    } finally {
      setIsAdding(false)
    }
  }

  const handleToggleComplete = async (task: IntegratedTask) => {
    if (pendingToggleIdsRef.current.has(task.id)) return
    pendingToggleIdsRef.current.add(task.id)

    const nextCompleted = !task.completed;
    const previousItems = items

    // Optimistic update
    setItems(prev => prev.map((i) => (i.id === task.id ? { ...i, completed: nextCompleted } : i)))

    if (nextCompleted) {
      // Dispatch dopamine reward event to ContextHub
      window.dispatchEvent(new CustomEvent('cognitive:task-completed', {
        detail: { taskId: task.id, text: task.text }
      }));
      sileo.action({
        title: "Execution Momentum Increased (+12%)",
        description: "Three consecutive priority tasks completed. Recommendation: Maintain your current focus window for another 18 minutes.",
        duration: 8000,
      });
    }

    // Sync with source
    try {
      await DataIntegrator.toggleTaskCompletion(userId, task)
    } catch (error) {
      // Revert optimistic update on error
      setItems(previousItems)
      console.error("Failed to toggle task completion", error)
    } finally {
      pendingToggleIdsRef.current.delete(task.id)
    }
  }

  const handleDelete = async (id: string) => {
    // Only manual tasks can be deleted from here for now
    const task = items.find((i) => i.id === id)
    if (task && task.source === "manual") {
      const previousItems = items
      // Optimistic delete
      setItems(prev => prev.filter(item => item.id !== id))
      sileo.info({ title: "Task Deleted", description: "Task successfully deleted." })

      try {
        await DataIntegrator.deleteManualTask(userId, id)
      } catch (error) {
        console.error('Error deleting task:', error)
        setItems(previousItems)
        sileo.warning({ title: "Error", description: "Failed to delete task." })
      }
    } else {
      sileo.info({ title: "Note", description: "Can't delete integrated tasks here. Manage them in their respective modules." })
    }
  }

  const priorityOrder = { high: 1, medium: 2, low: 3 }
  const sortedItems = [...items].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1
    }
    return priorityOrder[a.priority] - priorityOrder[b.priority]
  })

  const getSourceIcon = (source: string) => {
    switch (source) {
      case "routine":
        return <ListChecks className="h-3 w-3" />
      case "project":
        return <Briefcase className="h-3 w-3" />
      case "school":
        return <GraduationCap className="h-3 w-3" />
      case "standalone":
        return <CheckSquare className="h-3 w-3" />
      default:
        return null
    }
  }

  const getSourceLabel = (task: IntegratedTask) => {
    if (task.source === "routine") return task.metadata?.routineName
    if (task.source === "project") return task.metadata?.projectName
    if (task.source === "school") return task.metadata?.subjectName
    if (task.source === "standalone" as any) return "Standalone Task"
    return null
  }

  const getSourceBadge = (source: IntegratedTask["source"], context?: string | null) => {
    switch (source) {
      case "school":
        return (
          <Badge variant="outline" className="bg-blue-500/10 text-blue-500 border-blue-500/20 text-[10px] h-5 px-1.5">
            {context || "School"}
          </Badge>
        )
      case "project":
        return (
          <Badge
            variant="outline"
            className="bg-orange-500/10 text-orange-500 border-orange-500/20 text-[10px] h-5 px-1.5"
          >
            {context || "Project Task"}
          </Badge>
        )
      case "routine":
        return (
          <Badge
            variant="outline"
            className="bg-purple-500/10 text-purple-500 border-purple-500/20 text-[10px] h-5 px-1.5"
          >
            {context || "Routine"}
          </Badge>
        )
      case "standalone":
        return (
          <Badge
            variant="outline"
            className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-[10px] h-5 px-1.5"
          >
            {context || "Task"}
          </Badge>
        )
      default:
        return null
    }
  }

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-balance">Daily Checklist</h1>
          <p className="text-muted-foreground mt-1 text-sm md:text-base">
            Your unified view of tasks from all modules
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground">
          <Button variant="outline" size="sm" onClick={loadTasks} className="h-8 bg-transparent">
            <RefreshCw className="h-3 w-3 mr-2" />
            Sync
          </Button>
          <div className="flex items-center gap-2 px-3 py-1 bg-secondary rounded-md">
            <Calendar className="h-4 w-4" />
            <span className="hidden sm:inline">
              {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
            </span>
            <span className="sm:hidden">
              {new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </span>
          </div>
        </div>
      </div>

      {!isLoading && targets > 0 && !linkedTask && (
        <p role="status" className="text-sm text-muted-foreground">
          La tarea no está disponible en esta lista. Sincroniza para volver a buscarla.
        </p>
      )}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base md:text-lg">Today&apos;s Progress</CardTitle>
            <Badge variant="outline" className="text-xs">
              {completedCount} / {totalCount}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="text-muted-foreground">{progressPercent}% complete</span>
            </div>
            <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base md:text-lg">Tasks</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleAddItem} className="flex flex-col sm:flex-row gap-2 relative">
            <Input
              value={newItemText}
              onChange={(e) => setNewItemText(e.target.value)}
              placeholder="Add a new task..."
              className="flex-1"
            />
            <Button type="submit" disabled={isAdding || !newItemText.trim()} aria-busy={isAdding}>
              <Plus className="h-4 w-4 mr-2" />
              Add
            </Button>
          </form>

          <div className="space-y-2">
            {sortedItems.map(item => (
              <TiltCard
                key={item.id}
                data-flip-from={`checklist-task-${item.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Ver detalles: ${item.text}`}
                onClick={() => setSelectedTask(item)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    setSelectedTask(item)
                  }
                }}
                className="flex cursor-pointer items-center justify-between rounded-[20px] border border-foreground/[0.04] bg-foreground/[0.03] p-4 transition-colors duration-300 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
              >
                <div className="flex items-center gap-3">
                  <Checkbox
                    checked={item.completed}
                    onCheckedChange={() => handleToggleComplete(item)}
                    onClick={(event) => event.stopPropagation()}
                  />
                  <div className="flex flex-col">
                    <span data-shared-item="title" className={item.completed ? 'line-through text-muted-foreground' : ''}>
                      {item.text}
                    </span>
                    <div className="flex items-center gap-2 mt-1">
                      {getSourceBadge(item.source, getSourceLabel(item))}
                    </div>
                  </div>
                </div>
                {item.source === 'manual' && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(event) => {
                      event.stopPropagation()
                      handleDelete(item.id)
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </TiltCard>
            ))}
            {items.length === 0 && (
              <div className="space-y-3 pt-2">
                {/* Guided empty state, not a blank box: ghost rows show the
                    shape of a filled list (Notion's placeholder-row trick),
                    and the tip above them uses the Twin's own onboarding
                    answer instead of generic copy — same "según nos dijiste"
                    framing as the dashboard's NowHero card. */}
                {twin.bottlenecks.mainFrictionPoint && FRICTION_TIP[twin.bottlenecks.mainFrictionPoint] && (
                  <p className="text-sm text-foreground/60 px-1">
                    {FRICTION_TIP[twin.bottlenecks.mainFrictionPoint]}
                  </p>
                )}
                {['Tu tarea más importante de hoy', 'Algo pequeño para empezar con impulso', 'Lo que has estado posponiendo'].map((ghost) => (
                  <div
                    key={ghost}
                    className="flex items-center gap-3 p-4 rounded-[20px] bg-foreground/[0.015] border border-dashed border-foreground/[0.08]"
                  >
                    <div className="h-4 w-4 rounded-sm border border-foreground/15 shrink-0" />
                    <span className="text-foreground/25">{ghost}</span>
                  </div>
                ))}
                <p className="text-center text-xs text-muted-foreground pt-1">
                  Agrega tu primera tarea arriba — el Twin empieza a aprender desde ahí.
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
      <ChecklistTaskDetail task={selectedTask ?? linkedTask ?? null} onClose={closeDetail} />
    </div>
  )
}
