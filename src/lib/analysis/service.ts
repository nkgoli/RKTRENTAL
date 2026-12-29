import { Prisma, type PrismaClient } from '@prisma/client';
import { may } from '../auth/areas';
import type { AuthSession } from '../auth/session';
import { z } from '../zod';
import { runningLease } from '../leases/current';
import { monthlyCost } from '../mortgages/core';
import { listMortgages } from '../mortgages/service';
import { clearRoiPath, demoProvenance, parseRoiInputs } from '../properties/roi-inputs';
import {
  ENGINE_ID,
  IdSchema,
  PayloadSchema,
  calculatePayload,
  issues,
  missingData,
  type AnalysisPayload,
  type AssumptionEvidence,
  type ValidationIssue,
} from './contract';

type Manager = Pick<AuthSession, 'organizationId' | 'role' | 'areas'>;
export type AnalysisFailure = {
  ok: false;
  code: 'FORBIDDEN' | 'NOT_FOUND' | 'INVALID' | 'MISSING_DATA' | 'CONFLICT' | 'UNSUPPORTED_VERSION';
  issues?: ValidationIssue[];
  currentRevision?: number;
};
export type SavedAnalysis = {
  propertyId: string;
  revision: number;
  status: 'DRAFT' | 'READY';
  payload: AnalysisPayload;
  missing: ValidationIssue[];
  createdAt: string;
  updatedAt: string;
};
export type AnalysisResult<T> = { ok: true; data: T } | AnalysisFailure;
const fail = (code: AnalysisFailure['code']): AnalysisFailure => ({ ok: false, code });
const money = (v: Prisma.Decimal | null): number | undefined =>
  v === null ? undefined : Number(v.toString());
/** The analysis somebody has open. */
const OpenSchema = z
  .object({
    propertyId: IdSchema,
    expectedRevision: z.number().int().min(0).max(2147483646),
    /** When it was saved first: one that was deleted and saved anew counts from the start again. */
    createdAt: z.iso.datetime().optional(),
  })
  .strict();
const SaveSchema = OpenSchema.extend({
  status: z.enum(['DRAFT', 'READY']),
  payload: PayloadSchema,
});
export type SaveAnalysisRequest = z.infer<typeof SaveSchema>;

/** Trusted server session only. Never accept organizationId/role from a client body. */
export function analysisService(session: Manager, db: PrismaClient) {
  const organizationId = session.organizationId;
  const allowed = may(session, 'MONEY') && !!organizationId.trim();
  const propertyWhere = (id: string) => ({ id, organizationId, archivedAt: null });
  async function authorized(id: string) {
    return (
      allowed &&
      IdSchema.safeParse(id).success &&
      !!(await db.property.findFirst({ where: propertyWhere(id), select: { id: true } }))
    );
  }
  async function selection() {
    if (!allowed) return fail('FORBIDDEN');
    const properties = await db.property.findMany({
      where: { organizationId, archivedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        street: true,
        city: true,
        state: true,
        postalCode: true,
        units: {
          where: { organizationId, status: { not: 'ARCHIVED' } },
          orderBy: { number: 'asc' },
          select: {
            id: true,
            number: true,
            bedrooms: true,
            bathrooms: true,
            squareFeet: true,
            status: true,
            listedRent: true,
            marketRent: true,
          },
        },
      },
    });
    return {
      ok: true as const,
      data: properties.map((p) => ({
        ...p,
        units: p.units.map((u) => ({
          ...u,
          bathrooms: money(u.bathrooms) ?? null,
          listedRent: money(u.listedRent) ?? null,
          marketRent: money(u.marketRent) ?? null,
        })),
      })),
    };
  }
  async function loadDraft(
    propertyId: string,
    observedAt = new Date(),
  ): Promise<
    AnalysisResult<{
      payload: AnalysisPayload;
      missing: ValidationIssue[];
      facts: {
        downPayment: number | null;
        /** What its mortgages cost a month today; null when none is entered. */
        monthlyMortgage: number | null;
        scheduledMonthlyRent: number | null;
        expenses: { id: string; category: string; amount: number; occurredOn: string }[];
        expenseHistoryTruncated: boolean;
      };
    }>
  > {
    if (!allowed) return fail('FORBIDDEN');
    if (!IdSchema.safeParse(propertyId).success) return fail('INVALID');
    const p = await db.property.findFirst({
      where: propertyWhere(propertyId),
      include: {
        units: {
          where: { organizationId, status: { not: 'ARCHIVED' } },
          include: {
            leases: {
              where: { organizationId, status: 'ACTIVE' },
              select: {
                id: true,
                unitId: true,
                startDate: true,
                endDate: true,
                term: true,
                monthlyRent: true,
              },
            },
          },
        },
        expenses: {
          where: { organizationId },
          orderBy: [{ occurredOn: 'desc' }, { id: 'asc' }],
          take: 1001,
        },
        roiProvenance: { select: { label: true, values: true } },
      },
    });
    if (!p) return fail('NOT_FOUND');
    const mortgages = await listMortgages(organizationId, propertyId, db);
    const evidence: AssumptionEvidence[] = [];
    const note = (
      path: string,
      sourceId: string,
      source: AssumptionEvidence['source'],
      message: string,
      demo?: string,
    ) =>
      evidence.push({
        path,
        sourceId,
        source,
        observedAt: observedAt.toISOString(),
        note: demo
          ? `Fictional demo assumption (${demo}); wholly synthetic sample data, not a recorded actual or customer entry.`
          : message,
        ...(demo ? { demo } : {}),
      });
    const purchasePrice = money(p.purchasePrice),
      loanAmount = money(p.loanAmount);
    if (purchasePrice !== undefined)
      note(
        'input.purchase.purchasePrice',
        p.id,
        'property',
        'Recorded acquisition price; confirm forecast basis. Currency units, not cents.',
      );
    if (loanAmount !== undefined)
      note(
        'input.financing.loanAmount',
        p.id,
        'property',
        'Recorded loan amount; confirm modeled acquisition debt. No terms inferred.',
      );
    // Only a complete current lease schedule maps to rent. Vacancies/list prices need manager confirmation.
    const running = p.units.flatMap((u) => runningLease(u.leases, observedAt) ?? []);
    const completeRent = p.units.length > 0 && running.length === p.units.length;
    const scheduledMonthlyRent = completeRent
      ? running.reduce((sum, lease) => sum + Number(lease.monthlyRent.toString()), 0)
      : null;
    if (completeRent)
      for (const lease of running)
        note(
          'input.income.monthlyRent',
          lease.id,
          'lease',
          'Current ACTIVE scheduled monthly rent contribution; not collected payments.',
        );
    const payload: AnalysisPayload = {
      version: 1,
      engineId: ENGINE_ID,
      propertyId,
      input: {
        propertyId,
        schemaVersion: 1,
        propertyInfo: {
          name: p.name,
          address: p.street,
          city: p.city,
          state: p.state,
          zipCode: p.postalCode,
        },
        purchase: purchasePrice === undefined ? {} : { purchasePrice },
        financing: loanAmount === undefined ? {} : { loanAmount },
        income: scheduledMonthlyRent === null ? {} : { monthlyRent: scheduledMonthlyRent },
      },
      options: {},
      evidence,
      scenarios: [],
      benchmarks: [],
    };
    const stored = parseRoiInputs(p.roiInputs);
    if (stored.success && stored.data) {
      const demo = demoProvenance(stored.data, p.roiProvenance);
      const demoLabel = (path: string) => (demo?.paths.includes(path) ? demo.label : undefined);
      for (const key of [
        'purchase',
        'financing',
        'income',
        'expenses',
        'appreciationExit',
      ] as const) {
        const supplied = stored.data.input[key];
        if (!supplied) continue;
        // Explicit property forecast inputs outrank lease defaults. Canonical price/debt win below.
        Object.assign(payload.input, { [key]: { ...payload.input[key], ...supplied } });
        for (const field of Object.keys(supplied))
          note(
            `input.${key}.${field}`,
            p.id,
            'property',
            'Customer-supplied property forecast assumption; no market defaults inferred.',
            demoLabel(`input.${key}.${field}`),
          );
      }
      payload.options = stored.data.options;
      for (const key of Object.keys(payload.options))
        note(
          `options.${key}`,
          p.id,
          'property',
          'Customer-supplied projection option.',
          demoLabel(`options.${key}`),
        );
      if (purchasePrice !== undefined) payload.input.purchase!.purchasePrice = purchasePrice;
      if (loanAmount !== undefined) payload.input.financing!.loanAmount = loanAmount;
      if (stored.data.input.income?.monthlyRent !== undefined)
        payload.evidence = evidence.filter(
          (e) => !(e.path === 'input.income.monthlyRent' && e.source === 'lease'),
        );
      for (const path of stored.data.cleared ?? []) clearRoiPath(payload, path);
      payload.evidence = payload.evidence.filter((e) => !stored.data!.cleared?.includes(e.path));
    }
    return {
      ok: true,
      data: {
        payload,
        missing: missingData(payload),
        facts: {
          downPayment: money(p.downPayment) ?? null,
          monthlyMortgage: mortgages.length ? monthlyCost(mortgages, observedAt) / 100 : null,
          scheduledMonthlyRent,
          expenseHistoryTruncated: p.expenses.length > 1000,
          expenses: p.expenses.slice(0, 1000).map((e) => ({
            id: e.id,
            category: e.category,
            amount: Number(e.amount.toString()),
            occurredOn: e.occurredOn.toISOString(),
          })),
        },
      },
    };
  }
  function decode(row: {
    propertyId: string;
    revision: number;
    version: number;
    status: string;
    payload: Prisma.JsonValue;
    createdAt: Date;
    updatedAt: Date;
  }): AnalysisResult<SavedAnalysis> {
    if (row.version !== 1) return fail('UNSUPPORTED_VERSION');
    const parsed = PayloadSchema.safeParse(row.payload);
    if (
      !parsed.success ||
      parsed.data.propertyId !== row.propertyId ||
      !['DRAFT', 'READY'].includes(row.status)
    )
      return fail('INVALID');
    try {
      if (row.status === 'READY') calculatePayload(parsed.data);
      return {
        ok: true,
        data: {
          propertyId: row.propertyId,
          revision: row.revision,
          status: row.status as 'DRAFT' | 'READY',
          payload: parsed.data,
          missing: missingData(parsed.data),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
      };
    } catch (error) {
      return { ...fail('INVALID'), issues: issues(error) };
    }
  }
  async function loadSaved(propertyId: string): Promise<AnalysisResult<SavedAnalysis | null>> {
    if (!allowed) return fail('FORBIDDEN');
    if (!(await authorized(propertyId))) return fail('NOT_FOUND');
    const row = await db.roiAnalysisState.findUnique({
      where: { organizationId_propertyId: { organizationId, propertyId } },
    });
    if (!row) return { ok: true, data: null };
    const saved = decode(row);
    // One that can't be read any more can still be deleted.
    return saved.ok ? saved : { ...saved, currentRevision: row.revision };
  }
  /** The one somebody has open, as long as nobody saved over it or deleted it. */
  const opened = ({ propertyId, expectedRevision, createdAt }: z.infer<typeof OpenSchema>) => ({
    ...{ organizationId, propertyId, revision: expectedRevision },
    ...(createdAt && { createdAt }),
  });
  /** Deletes what was saved. The property and its own details stay as they are. */
  async function remove(request: unknown): Promise<AnalysisResult<null>> {
    if (!allowed) return fail('FORBIDDEN');
    const parsed = OpenSchema.safeParse(request);
    if (!parsed.success) return { ...fail('INVALID'), issues: issues(parsed.error) };
    const { propertyId } = parsed.data;
    if (!(await authorized(propertyId))) return fail('NOT_FOUND');
    const { count } = await db.roiAnalysisState.deleteMany({ where: opened(parsed.data) });
    const current = count
      ? null
      : await db.roiAnalysisState.findUnique({
          where: { organizationId_propertyId: { organizationId, propertyId } },
          select: { revision: true },
        });
    // Gone is gone, whoever did it.
    return current
      ? { ...fail('CONFLICT'), currentRevision: current.revision }
      : { ok: true, data: null };
  }
  async function save(request: unknown): Promise<AnalysisResult<SavedAnalysis>> {
    if (!allowed) return fail('FORBIDDEN');
    const parsed = SaveSchema.safeParse(request);
    if (!parsed.success) return { ...fail('INVALID'), issues: issues(parsed.error) };
    const { propertyId, expectedRevision, status, payload } = parsed.data;
    if (payload.propertyId !== propertyId)
      return {
        ...fail('INVALID'),
        issues: [{ path: 'payload.propertyId', message: 'Property mismatch' }],
      };
    if (!(await authorized(propertyId))) return fail('NOT_FOUND');
    const missing = missingData(payload);
    if (status === 'READY' && missing.length) return { ...fail('MISSING_DATA'), issues: missing };
    try {
      // Full merged validation also prevents invalid scenario overrides from being stored as calculable state.
      if (!missing.length)
        calculatePayload(status === 'DRAFT' ? { ...payload, benchmarks: [] } : payload);
    } catch (error) {
      return { ...fail('INVALID'), issues: issues(error) };
    }
    const data = {
      status,
      version: 1,
      payload: JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue,
    };
    try {
      return await db.$transaction(async (tx) => {
        if (
          !(await tx.property.findFirst({ where: propertyWhere(propertyId), select: { id: true } }))
        )
          return fail('NOT_FOUND');
        if (expectedRevision === 0) {
          return decode(
            await tx.roiAnalysisState.create({ data: { ...data, organizationId, propertyId } }),
          );
        }
        const updated = await tx.roiAnalysisState.updateMany({
          where: opened(parsed.data),
          data: { ...data, revision: { increment: 1 } },
        });
        if (!updated.count) {
          const current = await tx.roiAnalysisState.findUnique({
            where: { organizationId_propertyId: { organizationId, propertyId } },
            select: { revision: true },
          });
          return { ...fail('CONFLICT'), currentRevision: current?.revision ?? 0 };
        }
        return decode(
          await tx.roiAnalysisState.findUniqueOrThrow({
            where: { organizationId_propertyId: { organizationId, propertyId } },
          }),
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const current = await db.roiAnalysisState.findUnique({
          where: { organizationId_propertyId: { organizationId, propertyId } },
          select: { revision: true },
        });
        return { ...fail('CONFLICT'), currentRevision: current?.revision ?? 0 };
      }
      throw error;
    }
  }
  return { selection, loadDraft, loadSaved, save, remove };
}
export type PropertySelectionResult = Awaited<
  ReturnType<ReturnType<typeof analysisService>['selection']>
>;
export type RoiDraftResult = Awaited<ReturnType<ReturnType<typeof analysisService>['loadDraft']>>;
