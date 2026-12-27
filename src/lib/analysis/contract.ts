import { z } from '../zod';
import {
  analyze,
  analyzeWithScenario,
  compareWithBenchmarks,
  DealInputSchema,
  DealInputFieldsSchema,
  PropertyInfoSchema,
  SOURCE_COMMIT,
  type AnalysisOptions,
  type DealInput,
  type ScenarioOverrides,
} from '../roi';

export const ENGINE_ID = `rocketrental-roi-v1:${SOURCE_COMMIT}`;
const text = z.string().trim().min(1).max(200);
export const IdSchema = text;
const DAY = 'Choose a valid date between 1900 and 2100.';
const iso = z.iso.datetime({ offset: true, error: DAY }).refine((v) => {
  const d = new Date(v);
  return Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100;
}, DAY);
const purchase = DealInputFieldsSchema.shape.purchase.extend({ acquisitionDate: iso.optional() });
export type DraftInput = {
  propertyId?: string;
  schemaVersion?: 1;
  propertyInfo?: Partial<DealInput['propertyInfo']>;
  purchase?: Partial<Omit<DealInput['purchase'], 'acquisitionDate'>> & { acquisitionDate?: string };
  financing?: Partial<DealInput['financing']>;
  income?: Partial<DealInput['income']>;
  expenses?: Partial<DealInput['expenses']>;
  appreciationExit?: Partial<DealInput['appreciationExit']>;
};
const DraftInputObjectSchema = DealInputFieldsSchema.omit({ taxes: true })
  .extend({
    schemaVersion: z.literal(1).optional(),
    // Without its default: an address that nobody entered stays out of what is saved.
    propertyInfo: PropertyInfoSchema.optional(),
    purchase: purchase.partial().optional(),
    financing: DealInputFieldsSchema.shape.financing
      .extend({
        loanTermYears: z.number().int().min(1).max(50),
        amortizationYears: z.number().int().min(1).max(50).optional(),
      })
      .partial()
      .optional(),
    income: DealInputFieldsSchema.shape.income.partial().optional(),
    expenses: DealInputFieldsSchema.shape.expenses.partial().optional(),
    appreciationExit: DealInputFieldsSchema.shape.appreciationExit.partial().optional(),
  })
  .partial()
  .strict();
/** Allowlisted financial leaf paths; shared by property patches and explicit clears. */
export const financialInputPaths = [
  ...Object.keys(purchase.shape).map((key) => `input.purchase.${key}`),
  ...(['financing', 'income', 'expenses', 'appreciationExit'] as const).flatMap((section) =>
    Object.keys(DealInputFieldsSchema.shape[section].shape).map((key) => `input.${section}.${key}`),
  ),
  'options.startDate',
  'options.discountRate',
  'options.tax',
];
export const DraftInputSchema = DraftInputObjectSchema as z.ZodType<DraftInput>;
const rate = z.number().finite().min(0).max(100);
const tax = z
  .object({
    marginalTaxRate: rate,
    stateTaxRate: rate,
    capitalGainsTaxRate: rate,
    recaptureTaxRate: rate,
    depreciationEnabled: z.boolean(),
    depreciationYears: z.number().finite().min(1).max(50),
    landValuePercent: rate,
    allowImmediateLossBenefit: z.boolean(),
  })
  .strict()
  .refine((t) => t.marginalTaxRate + t.stateTaxRate <= 100);
export const OptionsSchema = z
  .object({
    startDate: iso,
    discountRate: z.number().finite().min(-0.99).max(10),
    tax: tax.optional(),
  })
  .strict();
export const EvidenceSchema = z
  .object({
    path: text,
    source: z.enum(['property', 'lease', 'expense', 'manager']),
    sourceId: text.optional(),
    observedAt: iso,
    note: z.string().min(1).max(2000),
    /** Demo dataset label when the value is a fictional demo assumption, not recorded data. */
    demo: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
      .optional(),
  })
  .strict();
const ScenarioSchema = z
  .object({
    id: text,
    name: text,
    overrides: DraftInputObjectSchema.omit({
      propertyId: true,
      propertyInfo: true,
      schemaVersion: true,
    }) as z.ZodType<Omit<DraftInput, 'propertyId' | 'propertyInfo' | 'schemaVersion'>>,
    options: OptionsSchema.optional(),
  })
  .strict();
const BenchmarkSchema = z
  .object({
    type: z.enum(['sp500', 'nasdaq100', 'bonds', 'reits', 'savings', 'custom']),
    name: text,
    description: z.string().max(2000),
    historicalCAGR: z.number().finite().min(-100).max(100),
    averageYield: rate,
    volatility: rate,
    source: text,
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  })
  .strict();
export const PayloadSchema = z
  .object({
    version: z.literal(1),
    engineId: z.literal(ENGINE_ID),
    propertyId: IdSchema,
    input: DraftInputSchema,
    options: OptionsSchema.partial(),
    evidence: z.array(EvidenceSchema).max(5000),
    scenarios: z
      .array(ScenarioSchema)
      .max(20)
      .refine((s) => new Set(s.map((x) => x.id)).size === s.length, 'Scenario IDs must be unique'),
    benchmarks: z
      .array(BenchmarkSchema)
      .max(2)
      .refine(
        (b) => new Set(b.map((x) => x.type)).size === b.length,
        'Benchmark types must be unique',
      ),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.input.propertyId !== undefined && p.input.propertyId !== p.propertyId)
      ctx.addIssue({ code: 'custom', path: ['input', 'propertyId'], message: 'Property mismatch' });
    const walk = (v: unknown, path: (string | number)[]) => {
      if (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > 1e10))
        ctx.addIssue({ code: 'custom', path, message: 'Enter a number up to 10 billion.' });
      if (v && typeof v === 'object')
        for (const [k, child] of Object.entries(v)) walk(child, [...path, k]);
    };
    walk(p, []);
  });
export type AnalysisPayload = z.infer<typeof PayloadSchema>;
export type AssumptionEvidence = z.infer<typeof EvidenceSchema>;
export type ValidationIssue = { path: string; message: string; scenarioId?: string };
class ScenarioCalculationError extends Error {
  constructor(readonly validationIssues: ValidationIssue[]) {
    super(validationIssues.map((issue) => issue.message).join('; '));
  }
}
export function issues(error: unknown): ValidationIssue[] {
  if (error instanceof ScenarioCalculationError) return error.validationIssues;
  return error instanceof z.ZodError
    ? error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    : [{ path: '', message: error instanceof Error ? error.message : 'Invalid analysis' }];
}
export function rehydrateInput(input: DraftInput): ScenarioOverrides {
  const { purchase, ...rest } = input;
  if (!purchase) return rest;
  const { acquisitionDate, ...fields } = purchase;
  return {
    ...rest,
    purchase: {
      ...fields,
      ...(acquisitionDate ? { acquisitionDate: new Date(acquisitionDate) } : {}),
    },
  };
}
export function calculatePayload(payload: AnalysisPayload) {
  const input = DealInputSchema.parse(rehydrateInput(payload.input)) as DealInput;
  // Identity is enforced by the persistence envelope. The numerical pipeline's
  // internal source schema still requires UUIDs despite the facade accepting CUIDs.
  // Omit irrelevant property identity rather than fabricate an alternate ID.
  delete input.propertyId;
  const serialized = OptionsSchema.parse(payload.options);
  const options: AnalysisOptions = { ...serialized, startDate: new Date(serialized.startDate) };
  const base = analyze(input, options);
  const scenarios = payload.scenarios.map((s, index) => {
    try {
      return {
        id: s.id,
        name: s.name,
        result: analyzeWithScenario(
          input,
          rehydrateInput(s.overrides),
          s.options ? { ...s.options, startDate: new Date(s.options.startDate) } : options,
        ),
      };
    } catch (error) {
      // The engine can reject merged assumptions without a field path (for example,
      // cross-field loan limits or monetary overflow). Preserve the owning scenario
      // for both client recalculation and server saves; never blame the saved base.
      throw new ScenarioCalculationError(
        issues(error).map((issue) => {
          let field = issue.path ? `overrides.${issue.path}` : '';
          if (issue.message === 'Loan exceeds purchase price') {
            if (s.overrides.financing?.loanAmount !== undefined)
              field = 'overrides.financing.loanAmount';
            else if (s.overrides.purchase?.purchasePrice !== undefined)
              field = 'overrides.purchase.purchasePrice';
          }
          return {
            path: `scenarios.${index}${field ? `.${field}` : ''}`,
            scenarioId: s.id,
            message: `${s.name}: ${issue.message}`,
          };
        }),
      );
    }
  });
  const comparison = payload.benchmarks.length
    ? compareWithBenchmarks(base, payload.benchmarks)
    : null;
  return { base, scenarios, comparison };
}
export function missingData(payload: AnalysisPayload): ValidationIssue[] {
  const input = DealInputSchema.safeParse(rehydrateInput(payload.input));
  const options = OptionsSchema.safeParse(payload.options);
  return [
    ...(input.success ? [] : issues(input.error).map((i) => ({ ...i, path: `input.${i.path}` }))),
    ...(options.success
      ? []
      : issues(options.error).map((i) => ({ ...i, path: `options.${i.path}` }))),
  ];
}
