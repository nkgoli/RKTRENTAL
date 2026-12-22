-- Some states want certain notices printed in bold.
ALTER TABLE "LeaseTemplateItem" ADD COLUMN "bold" BOOLEAN NOT NULL DEFAULT false;
