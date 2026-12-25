-- Somebody who asked for an account of their own, until they open the link in the email.
CREATE TABLE "SignUp" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "company" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SignUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SignUp_tokenHash_key" ON "SignUp"("tokenHash");
CREATE INDEX "SignUp_email_idx" ON "SignUp"("email");
CREATE INDEX "SignUp_expiresAt_idx" ON "SignUp"("expiresAt");
