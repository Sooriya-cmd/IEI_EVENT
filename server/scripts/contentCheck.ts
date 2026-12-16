import { loadAndValidateContent } from '../content/loader.js';

try {
  const { questions, config, investigations } = loadAndValidateContent();

  console.log(`\nOperation Blackout — Content Validation PASSED`);
  console.log(`Event: ${config.eventName}`);
  console.log(`Phases: ${questions.phases.length} | Master Code Format: ${questions.masterCode.format}`);
  console.log(`Scoring: +${config.scoring.correct} correct, -${config.scoring.hintPenalty} hint, ${config.scoring.wrong} wrong, ${config.scoring.wildcardWrong} wildcard wrong, max sabotage/steal loss ${config.scoring.maxLossFromSabotageAndSteal}`);
  console.log(`Final Bonuses: ${config.finalBonuses.map((b, i) => `#${i + 1}: +${b}`).join(', ')}\n`);

  console.log('Phase | Title                | Time(s) | Qs | Hints | Clue Label');
  console.log('------+----------------------+---------+----+-------+------------------------------');
  for (const phase of questions.phases) {
    const totalHints = phase.questions.reduce((acc, q) => acc + q.hints.length, 0);
    const hasVariantClues = Boolean(phase.clue.values);
    const clueInfo = `${phase.clue.label}${hasVariantClues ? ' [A/B]' : ''}`;
    console.log(
      `${String(phase.id).padEnd(5)} | ${phase.title.slice(0, 20).padEnd(20)} | ${String(phase.timeLimitSec).padEnd(7)} | ${String(phase.questions.length).padEnd(2)} | ${String(totalHints).padEnd(5)} | ${clueInfo}`
    );
  }

  console.log(`\nWildcard: unlocks after phase ${questions.wildcard.unlocksAfterPhase}, timeLimit ${questions.wildcard.timeLimitSec}s, type=${questions.wildcard.type}`);
  console.log(`Cards (${config.cards.length}): ${config.cards.map((c) => `${c.label}(w=${c.weight})`).join(', ')}`);
  for (const [id, inv] of Object.entries(investigations)) {
    console.log(`Investigation [${id}]: "${inv.phaseTitle}" | ${inv.evidence.length} evidence files | ${inv.aiReport.claims.length} AI claims | threshold ${inv.completionThreshold}/100`);
  }
  console.log('');
  process.exit(0);
} catch (err) {
  console.error(`\n[content:check] FAILED:\n${(err as Error).message}\n`);
  process.exit(1);
}
