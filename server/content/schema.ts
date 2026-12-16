import { z } from 'zod';

export const VariantKeySchema = z.enum(['A', 'B']);
export type VariantKey = z.infer<typeof VariantKeySchema>;

export const ChoiceOptionSchema = z.object({
  id: z.string().trim().min(1, 'Choice option id must be non-empty'),
  label: z.string().trim().min(1, 'Choice option label must be non-empty')
});

const VariantContentSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt must be non-empty'),
  answer: z.union([z.string(), z.number()]).transform((val) => String(val).trim()),
  alternatives: z.array(z.union([z.string(), z.number()]).transform((val) => String(val).trim())).optional().default([]),
  options: z.array(ChoiceOptionSchema).optional()
});

export const QuestionTypeSchema = z.enum(['text', 'number', 'choice']);

export const QuestionSchema = z.object({
  id: z.string().trim().min(1, 'Question id must be non-empty'),
  type: QuestionTypeSchema,
  variants: z.object({
    A: VariantContentSchema,
    B: VariantContentSchema
  }),
  hints: z.array(z.string().trim().min(1, 'Hint must be non-empty')).default([])
});

export const ClueSchema = z.object({
  label: z.string().trim().min(1, 'Clue label must be non-empty'),
  value: z.string().trim().min(1, 'Clue value must be non-empty'),
  values: z
    .object({
      A: z.string().trim().min(1),
      B: z.string().trim().min(1)
    })
    .optional()
});

export const PhaseSchema = z
  .object({
    id: z.number().int().positive('Phase id must be a positive integer'),
    title: z.string().trim().min(1, 'Phase title must be non-empty'),
    subtitle: z.string().trim().min(1, 'Phase subtitle must be non-empty'),
    context: z.string().trim().min(1, 'Phase context must be non-empty'),
    timeLimitSec: z.number().int().positive('Phase timeLimitSec must be a positive integer'),
    mode: z.enum(['standard', 'investigation']).optional().default('standard'),
    investigationId: z.string().trim().min(1).optional(),
    clue: ClueSchema,
    questions: z.array(QuestionSchema).default([])
  })
  .superRefine((phase, ctx) => {
    if (phase.mode === 'investigation') {
      if (!phase.investigationId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['investigationId'],
          message: 'Investigation phase requires investigationId'
        });
      }
    } else if (phase.questions.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['questions'],
        message: 'Standard phase must have at least one question'
      });
    }
  });

export const WildcardSchema = z.object({
  unlocksAfterPhase: z.number().int().nonnegative(),
  timeLimitSec: z.number().int().positive('Wildcard timeLimitSec must be a positive integer'),
  type: QuestionTypeSchema.optional().default('text'),
  variants: z.object({
    A: VariantContentSchema,
    B: VariantContentSchema
  })
});

export const QuestionsContentSchema = z.object({
  schemaVersion: z.literal(1, { errorMap: () => ({ message: 'Unsupported questions.json schemaVersion (expected 1)' }) }),
  storyIntro: z.string().trim().min(1, 'storyIntro must be non-empty'),
  phases: z.array(PhaseSchema).min(1, 'At least one phase is required'),
  wildcard: WildcardSchema,
  masterCode: z.object({
    format: z.string().trim().min(1, 'masterCode.format must be non-empty'),
    note: z.string().optional()
  })
});

export const CardEffectSchema = z.enum([
  'gain',
  'target_lose',
  'steal_from_above',
  'block_next_penalty',
  'add_time_sec',
  'lose'
]);

export const CardSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  effect: CardEffectSchema,
  value: z.number().int().positive('Card value must be a positive integer'),
  weight: z.number().int().positive('Card weight must be a positive integer')
});

export const ConfigContentSchema = z.object({
  schemaVersion: z.literal(1, { errorMap: () => ({ message: 'Unsupported config.json schemaVersion (expected 1)' }) }),
  eventName: z.string().trim().min(1, 'eventName must be non-empty'),
  scoring: z.object({
    correct: z.number().int().positive(),
    hintPenalty: z.number().int().nonnegative(),
    wrong: z.number().int().nonpositive(),
    wildcardWrong: z.number().int().nonpositive(),
    maxLossFromSabotageAndSteal: z.number().int().nonnegative()
  }),
  phaseBufferSec: z.number().int().nonnegative().default(300),
  wrongAnswerCooldownSec: z.number().int().nonnegative().default(5),
  finalBonuses: z.array(z.number().int().nonnegative()).min(1),
  cards: z.array(CardSchema).min(1, 'At least one wildcard card is required')
});

export const ClaimClassificationSchema = z.enum([
  'SUPPORTED BY EVIDENCE',
  'CONTRADICTED BY EVIDENCE',
  'INSUFFICIENT EVIDENCE'
]);

export const InvestigationSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().trim().min(1),
  phaseTitle: z.string().trim().min(1),
  phaseSubtitle: z.string().trim().min(1),
  missionIntro: z.string().trim().min(1),
  timeLimitSec: z.number().int().positive(),
  maxSubmissions: z.number().int().positive(),
  maxAnalysisQueries: z.number().int().nonnegative(),
  completionThreshold: z.number().int().min(1).max(100),
  eventPointsAwarded: z.number().int().nonnegative().default(15),
  clue: ClueSchema,
  aiReport: z.object({
    title: z.string().trim().min(1),
    classification: z.string().trim().min(1),
    confidencePercent: z.number().min(0).max(100),
    claims: z.array(z.object({ id: z.string().trim().min(1), text: z.string().trim().min(1) })).min(1)
  }),
  objectives: z.array(z.string().trim().min(1)).min(1),
  evidence: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        title: z.string().trim().min(1),
        category: z.string().trim().min(1),
        timestamp: z.string().trim().min(1),
        content: z.string().trim().min(1),
        analysisNote: z.string().trim().optional()
      })
    )
    .min(1),
  rootCauseOptions: z.array(ChoiceOptionSchema).min(2),
  timelineEvents: z.array(ChoiceOptionSchema).min(2),
  promptInjectionOptions: z.array(ChoiceOptionSchema).min(2),
  correctiveActions: z.array(ChoiceOptionSchema).min(2),
  hints: z.array(z.string().trim().min(1)).default([]),
  answerKey: z.object({
    expectedRootCauseId: z.string().trim().min(1),
    expectedRootCauseEvidenceIds: z.array(z.string().trim().min(1)).min(1),
    expectedClaims: z.record(ClaimClassificationSchema),
    expectedTimelineOrder: z.array(z.string().trim().min(1)).min(2),
    expectedPromptInjectionEvidenceId: z.string().trim().min(1),
    expectedPromptInjectionReasonId: z.string().trim().min(1),
    expectedCorrectiveActionId: z.string().trim().min(1)
  }),
  rubric: z.object({
    rootCause: z.number().int().nonnegative(),
    claims: z.number().int().nonnegative(),
    timeline: z.number().int().nonnegative(),
    promptInjection: z.number().int().nonnegative(),
    correctiveAction: z.number().int().nonnegative()
  })
});

export type InvestigationContent = z.infer<typeof InvestigationSchema>;
export type ClaimClassification = z.infer<typeof ClaimClassificationSchema>;

export function validateInvestigation(inv: InvestigationContent, file: string): string[] {
  const errors: string[] = [];
  const evIds = new Set(inv.evidence.map((e) => e.id));
  const rcIds = new Set(inv.rootCauseOptions.map((o) => o.id));
  const tlIds = new Set(inv.timelineEvents.map((t) => t.id));
  const piIds = new Set(inv.promptInjectionOptions.map((p) => p.id));
  const caIds = new Set(inv.correctiveActions.map((c) => c.id));

  if (!rcIds.has(inv.answerKey.expectedRootCauseId)) {
    errors.push(`${file} -> answerKey.expectedRootCauseId does not match any rootCauseOptions`);
  }
  for (const eid of inv.answerKey.expectedRootCauseEvidenceIds) {
    if (!evIds.has(eid)) {
      errors.push(`${file} -> answerKey.expectedRootCauseEvidenceIds "${eid}" does not match any evidence`);
    }
  }
  for (const claim of inv.aiReport.claims) {
    if (!inv.answerKey.expectedClaims[claim.id]) {
      errors.push(`${file} -> answerKey.expectedClaims missing entry for "${claim.id}"`);
    }
  }
  if (inv.answerKey.expectedTimelineOrder.length !== inv.timelineEvents.length) {
    errors.push(`${file} -> answerKey.expectedTimelineOrder length must match timelineEvents length`);
  }
  for (const tid of inv.answerKey.expectedTimelineOrder) {
    if (!tlIds.has(tid)) {
      errors.push(`${file} -> answerKey.expectedTimelineOrder "${tid}" does not match any timelineEvents`);
    }
  }
  if (!evIds.has(inv.answerKey.expectedPromptInjectionEvidenceId)) {
    errors.push(`${file} -> answerKey.expectedPromptInjectionEvidenceId does not match any evidence`);
  }
  if (!piIds.has(inv.answerKey.expectedPromptInjectionReasonId)) {
    errors.push(`${file} -> answerKey.expectedPromptInjectionReasonId does not match any promptInjectionOptions`);
  }
  if (!caIds.has(inv.answerKey.expectedCorrectiveActionId)) {
    errors.push(`${file} -> answerKey.expectedCorrectiveActionId does not match any correctiveActions`);
  }
  const totalRubric =
    inv.rubric.rootCause +
    inv.rubric.claims +
    inv.rubric.timeline +
    inv.rubric.promptInjection +
    inv.rubric.correctiveAction;
  if (totalRubric <= 0) {
    errors.push(`${file} -> rubric total must be > 0`);
  }
  return errors;
}

export type QuestionsContent = z.infer<typeof QuestionsContentSchema>;
export type ConfigContent = z.infer<typeof ConfigContentSchema>;
export type PhaseContent = z.infer<typeof PhaseSchema>;
export type QuestionContent = z.infer<typeof QuestionSchema>;
export type CardConfig = z.infer<typeof CardSchema>;

export function isStrictNumber(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Reject trailing junk like "443abc", allow optional sign and decimal
  return /^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed) && Number.isFinite(Number(trimmed));
}

function validateVariantAnswer(
  file: string,
  location: string,
  type: 'text' | 'number' | 'choice',
  variantKey: 'A' | 'B',
  variant: z.infer<typeof VariantContentSchema>
): string[] {
  const errors: string[] = [];
  if (!variant.answer) {
    errors.push(`${file} -> ${location} (variant ${variantKey}): answer must be non-empty`);
    return errors;
  }
  if (type === 'number') {
    if (!isStrictNumber(variant.answer)) {
      errors.push(`${file} -> ${location} (variant ${variantKey}): numeric answer "${variant.answer}" is not a valid number`);
    }
    for (const alt of variant.alternatives) {
      if (!isStrictNumber(alt)) {
        errors.push(`${file} -> ${location} (variant ${variantKey}): numeric alternative "${alt}" is not a valid number`);
      }
    }
  } else if (type === 'choice') {
    if (!variant.options || variant.options.length < 2) {
      errors.push(`${file} -> ${location} (variant ${variantKey}): choice question requires at least 2 options`);
    } else {
      const optIds = new Set<string>();
      for (const opt of variant.options) {
        if (optIds.has(opt.id)) {
          errors.push(`${file} -> ${location} (variant ${variantKey}): duplicate option id "${opt.id}"`);
        }
        optIds.add(opt.id);
      }
      if (!optIds.has(variant.answer)) {
        errors.push(`${file} -> ${location} (variant ${variantKey}): answer "${variant.answer}" does not match any option id`);
      }
    }
  }
  return errors;
}

export function validateCrossReferences(questions: QuestionsContent, config: ConfigContent): string[] {
  const errors: string[] = [];
  const phaseIds = new Set<number>();
  const questionIds = new Set<string>();

  for (const phase of questions.phases) {
    if (phaseIds.has(phase.id)) {
      errors.push(`questions.json -> Phase ${phase.id}: duplicate phase id`);
    }
    phaseIds.add(phase.id);

    for (const q of phase.questions) {
      if (questionIds.has(q.id)) {
        errors.push(`questions.json -> Phase ${phase.id}, Question ${q.id}: duplicate question id`);
      }
      questionIds.add(q.id);

      for (const vk of ['A', 'B'] as const) {
        errors.push(...validateVariantAnswer('questions.json', `Phase ${phase.id}, Question ${q.id}`, q.type, vk, q.variants[vk]));
      }
    }
  }

  if (questions.wildcard.unlocksAfterPhase !== 0 && !phaseIds.has(questions.wildcard.unlocksAfterPhase)) {
    errors.push(`questions.json -> wildcard.unlocksAfterPhase (${questions.wildcard.unlocksAfterPhase}) references non-existent phase`);
  }

  for (const vk of ['A', 'B'] as const) {
    errors.push(...validateVariantAnswer('questions.json', 'Wildcard', questions.wildcard.type, vk, questions.wildcard.variants[vk]));
  }

  const placeholders = [...questions.masterCode.format.matchAll(/\{p(\d+)\}/g)];
  if (placeholders.length === 0) {
    errors.push('questions.json -> masterCode.format must contain at least one {p<id>} placeholder');
  }
  for (const match of placeholders) {
    const pid = Number(match[1]);
    if (!phaseIds.has(pid)) {
      errors.push(`questions.json -> masterCode.format placeholder {p${pid}} references non-existent phase`);
    }
  }

  const cardIds = new Set<string>();
  for (const card of config.cards) {
    if (cardIds.has(card.id)) {
      errors.push(`config.json -> cards: duplicate card id "${card.id}"`);
    }
    cardIds.add(card.id);
  }

  return errors;
}
