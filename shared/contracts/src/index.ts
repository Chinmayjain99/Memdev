import { z } from 'zod';

const uuid = z.string().uuid();
const timestamp = z.iso.datetime({ offset: true });
const positiveVersion = z.number().int().positive();
export type ContractSchema<T> = z.ZodType<T>;

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export const publicUserSchema = z.object({
  id: uuid,
  email: z.string().nullable(),
  displayName: z.string().nullable(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const authResponseSchema = z.object({
  user: publicUserSchema,
  accessToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});
export type AuthResponse = z.infer<typeof authResponseSchema>;
export const authMeResponseSchema = z.object({ user: publicUserSchema });
export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;

export type AuthRequest = { email: string; password: string };
export type RegisterRequest = AuthRequest & { displayName?: string };

export const privacyCategorySchema = z.enum([
  'banking', 'investments', 'payments', 'ai_platforms', 'government', 'applications', 'sensitive_forms',
]);
export type PrivacyCategory = z.infer<typeof privacyCategorySchema>;
const blockedDomainSchema = z.string().trim().toLowerCase().max(253)
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/);
export const privacySettingsSchema = z.object({
  enabledCategories: z.array(privacyCategorySchema).max(7),
  customBlockedDomains: z.array(blockedDomainSchema).max(200),
});
export type PrivacySettings = z.infer<typeof privacySettingsSchema>;
export const defaultPrivacySettings: PrivacySettings = {
  enabledCategories: [...privacyCategorySchema.options],
  customBlockedDomains: [],
};
export const privacyCategoryDefinitions: { id: PrivacyCategory; label: string; description: string; domains: string[] }[] = [
  { id: 'banking', label: 'Banking and financial accounts', description: 'Bank and credit account sites.',
    domains: ['bankofamerica.com', 'capitalone.com', 'chase.com', 'citi.com', 'discover.com', 'wellsfargo.com', 'americanexpress.com'] },
  { id: 'investments', label: 'Trading and investments', description: 'Brokerage and investment account sites.',
    domains: ['fidelity.com', 'schwab.com', 'vanguard.com', 'robinhood.com', 'etrade.com', 'interactivebrokers.com'] },
  { id: 'payments', label: 'Payments and transactions', description: 'Payment services and transaction pages.',
    domains: ['paypal.com', 'venmo.com', 'cash.app', 'stripe.com'] },
  { id: 'ai_platforms', label: 'AI platforms', description: 'AI chat platforms where private prompts may be entered.',
    domains: ['chatgpt.com', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com'] },
  { id: 'government', label: 'Government and personal records', description: 'Selected government and identity portals.',
    domains: ['irs.gov', 'ssa.gov', 'login.gov', 'my.gov.uk', 'service.gov.uk', 'canada.ca'] },
  { id: 'applications', label: 'Recruitment and applications', description: 'Common hosted job and admissions application forms.',
    domains: ['myworkdayjobs.com', 'boards.greenhouse.io', 'jobs.lever.co', 'jobs.smartrecruiters.com'] },
  { id: 'sensitive_forms', label: 'Sensitive form context', description: 'Best-effort detection for visible financial, identity, job, and admissions forms.', domains: [] },
];

export const captureTypeSchema = z.enum(['text', 'url']);
export type CaptureType = z.infer<typeof captureTypeSchema>;

export const memorySchema = z.object({
  id: uuid,
  captureType: captureTypeSchema,
  title: z.string().nullable(),
  selectedText: z.string().nullable(),
  manualNote: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  pageTitle: z.string().nullable(),
  domain: z.string().nullable(),
  tags: z.array(z.string()),
  topic: z.string().nullable(),
  language: z.string().nullable(),
  isCode: z.boolean(),
  codeLanguage: z.string().nullable(),
  clientCreatedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  lastRevisitedAt: timestamp.nullable(),
  revisitCount: z.number().int().nonnegative(),
  version: positiveVersion,
});
export type Memory = z.infer<typeof memorySchema>;

type MemoryMetadataRequest = {
  title?: string | null; manualNote?: string | null; sourceUrl?: string | null;
  tags?: string[]; topic?: string | null; language?: string | null; isCode?: boolean;
  codeLanguage?: string | null; pageTitle?: string | null; domain?: string | null; clientCreatedAt?: string;
};
export type CreateMemoryRequest =
  | (MemoryMetadataRequest & { captureType: 'text'; selectedText: string })
  | (Omit<MemoryMetadataRequest, 'sourceUrl'> & { captureType: 'url'; sourceUrl: string; selectedText?: string | null });
const nullableTextRequest = (max: number) => z.string().trim().max(max).nullable().optional();
const nullableNonBlankTextRequest = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const httpUrlRequest = z.string().url().refine((value) => {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
}, 'URL must use HTTP or HTTPS');
const memoryRequestMetadata = {
  title: nullableNonBlankTextRequest(500), manualNote: nullableTextRequest(20_000),
  pageTitle: nullableTextRequest(1000), domain: nullableTextRequest(253),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  topic: nullableTextRequest(200), language: nullableTextRequest(100), isCode: z.boolean().optional(),
  codeLanguage: nullableTextRequest(100), clientCreatedAt: timestamp.optional(),
};
export const createMemoryRequestSchema = z.discriminatedUnion('captureType', [
  z.strictObject({ ...memoryRequestMetadata, sourceUrl: httpUrlRequest.nullable().optional(), captureType: z.literal('text'), selectedText: z.string().min(1).max(100_000).refine((value) => value.trim().length > 0) }),
  z.strictObject({ ...memoryRequestMetadata, captureType: z.literal('url'), sourceUrl: httpUrlRequest, selectedText: z.string().min(1).max(100_000).refine((value) => value.trim().length > 0).nullable().optional() }),
]).superRefine((value, context) => {
  if (value.codeLanguage && value.isCode !== true) {
    context.addIssue({ code: 'custom', path: ['codeLanguage'], message: 'Set isCode to true when specifying codeLanguage' });
  }
});
export const updateMemoryRequestSchema = z.strictObject({
  title: nullableNonBlankTextRequest(500), manualNote: nullableTextRequest(20_000),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(), topic: nullableTextRequest(200),
  language: nullableTextRequest(100), pageTitle: nullableTextRequest(1000), domain: nullableTextRequest(253),
  isCode: z.boolean().optional(), codeLanguage: nullableTextRequest(100),
}).refine((value) => Object.keys(value).length > 0)
  .superRefine((value, context) => {
    if (value.isCode === false && value.codeLanguage != null) {
      context.addIssue({ code: 'custom', path: ['codeLanguage'], message: 'codeLanguage must be cleared when isCode is false' });
    }
  });
export type UpdateMemoryRequest = {
  title?: string | null; manualNote?: string | null; tags?: string[]; topic?: string | null;
  language?: string | null; pageTitle?: string | null; domain?: string | null; isCode?: boolean; codeLanguage?: string | null;
};

export const memoryResponseSchema = z.object({ memory: memorySchema });
export type MemoryResponse = z.infer<typeof memoryResponseSchema>;
export const memoryListResponseSchema = z.object({
  memories: z.array(memorySchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
});
export type MemoryListResponse = z.infer<typeof memoryListResponseSchema>;

export type SearchFilters = {
  q?: string; page?: number; limit?: number; domain?: string; tags?: string[]; topic?: string;
  capture_type?: CaptureType; created_from?: string; created_to?: string; language?: string; is_code?: boolean;
};
export const searchResponseSchema = z.object({
  memories: z.array(memorySchema),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  hasMore: z.boolean(),
  nextPage: z.number().int().positive().nullable(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const syncTombstoneSchema = z.object({ id: uuid, version: positiveVersion, deletedAt: timestamp });
export type SyncTombstone = z.infer<typeof syncTombstoneSchema>;
export const syncBootstrapResponseSchema = z.object({
  memories: z.array(memorySchema),
  tombstones: z.array(syncTombstoneSchema),
  cursor: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  hasMore: z.boolean(),
  nextPageToken: z.string().nullable(),
});
export type SyncBootstrapResponse = z.infer<typeof syncBootstrapResponseSchema>;

export const syncChangeSchema = z.object({
  cursor: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  memoryId: uuid,
  operation: z.enum(['create', 'update', 'delete']),
  version: positiveVersion,
  serverCreatedAt: timestamp,
  memory: z.union([memorySchema, syncTombstoneSchema, z.object({ id: uuid, version: positiveVersion, deletedAt: z.null() })]),
});
export type SyncChange = z.infer<typeof syncChangeSchema>;
export const syncChangesResponseSchema = z.object({
  changes: z.array(syncChangeSchema),
  nextCursor: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  hasMore: z.boolean(),
});
export type SyncChangesResponse = z.infer<typeof syncChangesResponseSchema>;

export type SyncMutation =
  | { mutationId: string; operation: 'create'; memoryId: string; memory: CreateMemoryRequest }
  | { mutationId: string; operation: 'update'; memoryId: string; baseVersion: number; patch: UpdateMemoryRequest }
  | { mutationId: string; operation: 'delete'; memoryId: string; baseVersion: number };
export const syncMutationResultSchema = z.object({
  mutationId: uuid,
  status: z.enum(['applied', 'conflict', 'not_found', 'invalid']),
  code: z.string().optional(),
  memory: z.union([memorySchema, syncTombstoneSchema]).optional(),
  version: positiveVersion.optional(),
  baseVersion: positiveVersion.optional(),
  cursor: z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),
  replayed: z.boolean().optional(),
});
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;
export const syncMutationsResponseSchema = z.object({ results: z.array(syncMutationResultSchema) });
export type SyncMutationsResponse = z.infer<typeof syncMutationsResponseSchema>;

export type ApiErrorKind = 'unauthenticated' | 'forbidden' | 'validation' | 'precondition_required' | 'not_found' | 'conflict' | 'rate_limited' | 'server' | 'network' | 'unknown';
