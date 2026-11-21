CREATE TYPE "ExecutionSelectionSource" AS ENUM ('ADMIN', 'SYSTEM_AUTOMATION');

ALTER TABLE "delivery_leg_execution_snapshots"
  ALTER COLUMN "selectedByUserId" DROP NOT NULL,
  ADD COLUMN "selectionSource" "ExecutionSelectionSource" NOT NULL DEFAULT 'ADMIN',
  ADD COLUMN "selectionPolicyVersion" TEXT;

ALTER TABLE "delivery_leg_execution_snapshots"
  ADD CONSTRAINT "delivery_leg_execution_snapshots_selection_actor_check"
  CHECK (
    ("selectionSource" = 'ADMIN' AND "selectedByUserId" IS NOT NULL AND "selectionPolicyVersion" IS NULL)
    OR
    ("selectionSource" = 'SYSTEM_AUTOMATION' AND "selectedByUserId" IS NULL AND "selectionPolicyVersion" IS NOT NULL)
  );
