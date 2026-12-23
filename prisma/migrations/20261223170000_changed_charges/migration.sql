-- What a charge was before a manager changed it.
ALTER TABLE "Charge" ADD COLUMN "originalAmount" DECIMAL(12,2);
