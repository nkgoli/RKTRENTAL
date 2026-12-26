-- What a landlord and their tenants write to each other.
-- Who writes something is told apart as it is in the condition of a home.
ALTER TYPE "ConditionSide" RENAME TO "Side";

CREATE TABLE "Conversation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "members" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "asked" INTEGER NOT NULL DEFAULT 0,
  "answered" INTEGER NOT NULL DEFAULT 0,
  "lastAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Conversation_numbers_check" CHECK ("asked" <= "count" AND "answered" <= "count")
);
CREATE UNIQUE INDEX "Conversation_id_organizationId_key" ON "Conversation"("id", "organizationId");
CREATE UNIQUE INDEX "Conversation_organizationId_members_key" ON "Conversation"("organizationId", "members");
CREATE INDEX "Conversation_organizationId_lastAt_idx" ON "Conversation"("organizationId", "lastAt");
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ConversationTenant" (
  "conversationId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "seen" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ConversationTenant_pkey" PRIMARY KEY ("conversationId", "tenantId")
);
CREATE INDEX "ConversationTenant_tenantId_idx" ON "ConversationTenant"("tenantId");
ALTER TABLE "ConversationTenant"
  ADD CONSTRAINT "ConversationTenant_conversationId_organizationId_fkey"
    FOREIGN KEY ("conversationId", "organizationId") REFERENCES "Conversation"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ConversationTenant_tenantId_organizationId_fkey"
    FOREIGN KEY ("tenantId", "organizationId") REFERENCES "Tenant"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ConversationReader" (
  "conversationId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "seen" INTEGER NOT NULL DEFAULT 0,
  "unread" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "ConversationReader_pkey" PRIMARY KEY ("conversationId", "userId")
);
CREATE INDEX "ConversationReader_userId_idx" ON "ConversationReader"("userId");
ALTER TABLE "ConversationReader"
  ADD CONSTRAINT "ConversationReader_conversationId_organizationId_fkey"
    FOREIGN KEY ("conversationId", "organizationId") REFERENCES "Conversation"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ConversationReader_userId_organizationId_fkey"
    FOREIGN KEY ("userId", "organizationId") REFERENCES "User"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A message can be in many conversations: a landlord writes once to every home of a building.
CREATE TABLE "Message" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "side" "Side" NOT NULL,
  "by" TEXT NOT NULL,
  "byId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "everyoneAt" TEXT,
  "sendKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Message_id_organizationId_key" ON "Message"("id", "organizationId");
CREATE UNIQUE INDEX "Message_organizationId_sendKey_key" ON "Message"("organizationId", "sendKey");
CREATE INDEX "Message_organizationId_createdAt_idx" ON "Message"("organizationId", "createdAt");
-- What goes to a whole building is listed by itself, and there is little of it.
CREATE INDEX "Message_everyone_idx" ON "Message"("organizationId", "createdAt") WHERE "everyoneAt" IS NOT NULL;
ALTER TABLE "Message" ADD CONSTRAINT "Message_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ConversationMessage" (
  "conversationId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "organizationId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  CONSTRAINT "ConversationMessage_pkey" PRIMARY KEY ("conversationId", "number")
);
CREATE UNIQUE INDEX "ConversationMessage_messageId_conversationId_key" ON "ConversationMessage"("messageId", "conversationId");
ALTER TABLE "ConversationMessage"
  ADD CONSTRAINT "ConversationMessage_conversationId_organizationId_fkey"
    FOREIGN KEY ("conversationId", "organizationId") REFERENCES "Conversation"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ConversationMessage_messageId_organizationId_fkey"
    FOREIGN KEY ("messageId", "organizationId") REFERENCES "Message"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Photos and papers that come with a message.
ALTER TABLE "Document" ADD COLUMN "messageId" TEXT;
CREATE INDEX "Document_messageId_idx" ON "Document"("messageId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_messageId_organizationId_fkey"
  FOREIGN KEY ("messageId", "organizationId") REFERENCES "Message"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Document" DROP CONSTRAINT "Document_exactly_one_parent";
ALTER TABLE "Document" ADD CONSTRAINT "Document_exactly_one_parent" CHECK (
  num_nonnulls(
    "leaseId", "propertyId", "unitId", "expenseId", "conditionEntryId", "depositDeductionId", "messageId"
  ) = 1
);
