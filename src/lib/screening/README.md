# Screening module integration notes

## Application decisions

`recordDecision({ organizationId, applicationId, decision, reason, actorId, letter })` writes the final status and audit fields together, for an application of the given organization. An approval needs one in `REVIEW`. Declining works at every step before a decision (`OPEN` in `policy.ts`). Only the office takes a decision back: `chooseApplicant` puts somebody back who was chosen, and `reopenApplication` in `src/lib/applications/change.ts` opens an application again that was declined or withdrawn. What was emailed about it stays on record.

```prisma
decisionReason String?
decidedBy      String?
decidedAt      DateTime?
declineLetter  Json?
```

`decidedBy` is the authenticated actor's ID and `decidedAt` is the time of the decision. `declineLetter` holds everything that the letter to a declined applicant says (`Letter` in `letter.ts`). Use `decline` in `decline.ts` to decline somebody in the app: it works out what the letter needs, checks what was filled in, records the decision and emails the letter.

A `ScreeningProvider` can say who made its report (`company`) and what its score means (`score`). Both are kept in the report's summary, and the letter uses them. Without them, the landlord is asked.

## Screening provider webhooks

The provider route verifies the signature and claims the event before calling the exported handler. Matching repeated deliveries can safely run the handler again, allowing a retry after an interrupted first attempt. The handler keeps report and application transitions idempotent.

```ts
await handleScreeningWebhook({
  externalEventId: verifiedEvent.id,
  organizationId: verifiedEvent.organizationId,
  applicationId: verifiedEvent.applicationId,
  provider: verifiedEvent.provider,
  providerReference: verifiedEvent.reportId,
  status: verifiedEvent.status,
  creditScore: verifiedEvent.creditScore,
  background: verifiedEvent.background,
  eviction: verifiedEvent.eviction,
});
```

The caller must pass a verified event and only approved report summary fields. The handler scopes the report and application to the same organization, applies report and application status transitions in one transaction, keeps final decisions unchanged, and ignores late status changes after a report is complete or failed.
