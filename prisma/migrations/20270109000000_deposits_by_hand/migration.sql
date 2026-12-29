-- What a landlord says about a deposit statement: by when the money has to be back, the day it went
-- out when it is written down later, and a few words of their own in the letter.
ALTER TABLE "DepositReturn" ADD COLUMN "dueOn" DATE,
ADD COLUMN "note" TEXT,
ADD COLUMN "sentOn" DATE;
