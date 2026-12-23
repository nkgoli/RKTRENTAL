-- PostgreSQL cut this name off at another letter than Prisma does, which then wanted to rename it
-- with every new migration.
ALTER INDEX "LeaseTemplateItem_organizationId_templateId_section_sortOrder_i" RENAME TO "LeaseTemplateItem_organizationId_templateId_section_sortOrd_idx";
