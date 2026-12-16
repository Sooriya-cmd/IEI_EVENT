import fs from 'node:fs';
import path from 'node:path';
import {
  ConfigContent,
  ConfigContentSchema,
  InvestigationContent,
  InvestigationSchema,
  PhaseContent,
  QuestionContent,
  QuestionsContent,
  QuestionsContentSchema,
  VariantKey,
  isStrictNumber,
  validateCrossReferences,
  validateInvestigation
} from './schema.js';

export interface LoadedContent {
  questions: QuestionsContent;
  config: ConfigContent;
  investigations: Record<string, InvestigationContent>;
  loadedAt: string;
}

function formatZodErrors(file: string, issues: { path: (string | number)[]; message: string }[]): string[] {
  return issues.map((issue) => {
    const loc = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${file} -> ${loc}: ${issue.message}`;
  });
}

export function loadAndValidateContent(contentDir = path.resolve(process.cwd(), 'content')): LoadedContent {
  const questionsPath = path.join(contentDir, 'questions.json');
  const configPath = path.join(contentDir, 'config.json');

  if (!fs.existsSync(questionsPath)) {
    throw new Error(`Missing content file: ${questionsPath}`);
  }
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing content file: ${configPath}`);
  }

  let rawQuestions: unknown;
  let rawConfig: unknown;

  try {
    rawQuestions = JSON.parse(fs.readFileSync(questionsPath, 'utf-8'));
  } catch (err) {
    throw new Error(`questions.json -> Invalid JSON: ${(err as Error).message}`);
  }

  try {
    rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (err) {
    throw new Error(`config.json -> Invalid JSON: ${(err as Error).message}`);
  }

  const qParsed = QuestionsContentSchema.safeParse(rawQuestions);
  const cParsed = ConfigContentSchema.safeParse(rawConfig);

  const errors: string[] = [];
  if (!qParsed.success) {
    errors.push(...formatZodErrors('questions.json', qParsed.error.issues));
  }
  if (!cParsed.success) {
    errors.push(...formatZodErrors('config.json', cParsed.error.issues));
  }

  if (errors.length > 0) {
    throw new Error(`Content validation failed:\n- ${errors.join('\n- ')}`);
  }

  const questions = qParsed.data!;
  const config = cParsed.data!;

  const crossErrors = validateCrossReferences(questions, config);
  if (crossErrors.length > 0) {
    throw new Error(`Content validation failed:\n- ${crossErrors.join('\n- ')}`);
  }

  const investigations: Record<string, InvestigationContent> = {};
  for (const phase of questions.phases) {
    if (phase.mode === 'investigation' && phase.investigationId) {
      const invFile = `investigations/${phase.investigationId}.json`;
      const invPath = path.join(contentDir, invFile);
      if (!fs.existsSync(invPath)) {
        throw new Error(`Missing investigation content file: ${invPath}`);
      }
      let rawInv: unknown;
      try {
        rawInv = JSON.parse(fs.readFileSync(invPath, 'utf-8'));
      } catch (err) {
        throw new Error(`${invFile} -> Invalid JSON: ${(err as Error).message}`);
      }
      const invParsed = InvestigationSchema.safeParse(rawInv);
      if (!invParsed.success) {
        throw new Error(`Content validation failed:\n- ${formatZodErrors(invFile, invParsed.error.issues).join('\n- ')}`);
      }
      const invErrors = validateInvestigation(invParsed.data, invFile);
      if (invErrors.length > 0) {
        throw new Error(`Content validation failed:\n- ${invErrors.join('\n- ')}`);
      }
      investigations[phase.investigationId] = invParsed.data;
    }
  }

  return {
    questions,
    config,
    investigations,
    loadedAt: new Date().toISOString()
  };
}

export function normalizeTextAnswer(input: string): string {
  return input.normalize('NFC').trim().toLowerCase();
}

export function checkAnswer(
  question: Pick<QuestionContent, 'type' | 'variants'>,
  variant: VariantKey,
  submittedRaw: string
): { validFormat: boolean; correct: boolean } {
  const trimmed = submittedRaw.normalize('NFC').trim();
  if (!trimmed) {
    return { validFormat: false, correct: false };
  }

  const target = question.variants[variant];
  const accepted = [target.answer, ...(target.alternatives ?? [])];

  if (question.type === 'number') {
    if (!isStrictNumber(trimmed)) {
      return { validFormat: false, correct: false };
    }
    const submittedNum = Number(trimmed);
    const correct = accepted.some((ans) => isStrictNumber(ans) && Number(ans) === submittedNum);
    return { validFormat: true, correct };
  }

  if (question.type === 'choice') {
    const validIds = new Set((target.options ?? []).map((o) => o.id));
    if (!validIds.has(trimmed)) {
      return { validFormat: false, correct: false };
    }
    return { validFormat: true, correct: trimmed === target.answer };
  }

  // text
  const normSubmitted = normalizeTextAnswer(trimmed);
  const correct = accepted.some((ans) => normalizeTextAnswer(ans) === normSubmitted);
  return { validFormat: true, correct };
}

export function getPhaseClueValue(phase: PhaseContent, variant: VariantKey): string {
  if (phase.clue.values && phase.clue.values[variant]) {
    return phase.clue.values[variant];
  }
  return phase.clue.value;
}

export function buildExpectedMasterCode(questions: QuestionsContent, variant: VariantKey): string {
  const byId = new Map<number, PhaseContent>();
  for (const p of questions.phases) {
    byId.set(p.id, p);
  }
  return questions.masterCode.format.replace(/\{p(\d+)\}/g, (_m, idStr) => {
    const phase = byId.get(Number(idStr));
    if (!phase) return '';
    return getPhaseClueValue(phase, variant);
  });
}

export class ContentStore {
  private current: LoadedContent;
  private contentDir: string;

  constructor(contentDir = path.resolve(process.cwd(), 'content')) {
    this.contentDir = contentDir;
    this.current = loadAndValidateContent(contentDir);
  }

  get(): LoadedContent {
    return this.current;
  }

  reload(): { ok: true; loadedAt: string } | { ok: false; error: string } {
    try {
      const next = loadAndValidateContent(this.contentDir);
      this.current = next;
      return { ok: true, loadedAt: next.loadedAt };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }
}
