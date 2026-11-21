CREATE TYPE "ExecutionSelectionSource" AS ENUM ('ADMIN', 'SYSTEM_AUTOMATION');

ALTER TABLE "delivery_leg_execution_snapshots"
  ALTER COLUMN "selectedByUserId" DROP NOT NULL,
  ADD COLUMN "selectionSource" "ExecutionSelectionSource" NOT NULL DEFAULT 'ADMIN',
  ADD COLUMN "selectionPolicyVersion" TEXT;
