-- Additive only: every existing template keeps its wording, version and defaults.
ALTER TABLE "LeaseTemplate"
  ADD COLUMN "state" TEXT,
  ADD COLUMN "fieldValues" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "draft" JSONB,
  ADD COLUMN "draftRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "draftSavedAt" TIMESTAMP(3),
  ADD COLUMN "draftSavedBy" TEXT;

CREATE TABLE "LeaseTemplateVersion" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publishedBy" TEXT,
  CONSTRAINT "LeaseTemplateVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LeaseTemplateVersion_templateId_version_key" ON "LeaseTemplateVersion"("templateId", "version");
CREATE INDEX "LeaseTemplateVersion_organizationId_templateId_idx" ON "LeaseTemplateVersion"("organizationId", "templateId");
ALTER TABLE "LeaseTemplateVersion" ADD CONSTRAINT "LeaseTemplateVersion_templateId_organizationId_fkey" FOREIGN KEY ("templateId", "organizationId") REFERENCES "LeaseTemplate"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
