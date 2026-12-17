-- Additive only. Existing tasks, routines and calendar events are retained.
ALTER TABLE "routines"
  ADD COLUMN "planningDetails" JSONB,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "projectId" TEXT,
  ADD COLUMN "goalId" TEXT;
ALTER TABLE "projects"
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "goalId" TEXT,
  ADD COLUMN "dependsOnProjectIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "tasks"
  ADD COLUMN "goalId" TEXT,
  ADD COLUMN "scheduledStart" TIMESTAMP(3),
  ADD COLUMN "scheduledEnd" TIMESTAMP(3),
  ADD COLUMN "estimatedMinutes" INTEGER,
  ADD COLUMN "recurrence" JSONB,
  ADD COLUMN "recurrenceSeriesId" TEXT,
  ADD COLUMN "recurrenceOccurrenceKey" TEXT,
  ADD COLUMN "dependsOnTaskIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "goals"
  ADD COLUMN "milestones" JSONB,
  ADD COLUMN "metrics" JSONB,
  ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "calendar_events"
  ADD COLUMN "recurrence" JSONB,
  ADD COLUMN "timezone" TEXT,
  ADD COLUMN "cancelledAt" TIMESTAMP(3);

ALTER TABLE "routines" ADD CONSTRAINT "routines_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "routines" ADD CONSTRAINT "routines_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "routines_userId_archivedAt_idx" ON "routines"("userId", "archivedAt");
CREATE INDEX "routines_projectId_idx" ON "routines"("projectId");
CREATE INDEX "routines_goalId_idx" ON "routines"("goalId");
CREATE INDEX "projects_goalId_idx" ON "projects"("goalId");
CREATE INDEX "tasks_userId_scheduledStart_idx" ON "tasks"("userId", "scheduledStart");
CREATE INDEX "tasks_goalId_idx" ON "tasks"("goalId");
CREATE UNIQUE INDEX "tasks_userId_recurrenceOccurrenceKey_key" ON "tasks"("userId", "recurrenceOccurrenceKey");

CREATE TABLE "mcp_action_proposals" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "tokenId" TEXT,
  "grantId" TEXT,
  "accessTokenHash" TEXT,
  "origin" TEXT NOT NULL DEFAULT 'mcp',
  "requiredScope" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "result" JSONB,
  "undo" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "revertedAt" TIMESTAMP(3),
  CONSTRAINT "mcp_action_proposals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mcp_action_proposals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mcp_action_proposals_userId_clientId_idempotencyKey_key" ON "mcp_action_proposals"("userId", "clientId", "idempotencyKey");
CREATE INDEX "mcp_action_proposals_userId_createdAt_idx" ON "mcp_action_proposals"("userId", "createdAt");
