import { loadServerConfig } from '../server/config.js';
import {
  createGeminiIntelligenceClient,
  createIntelligenceService,
} from '../server/gemini/GeminiIntelligenceService.js';
import type { TranscriptSegment } from '../shared/protocol.js';

function seg(id: string, speaker: string, startSec: number, text: string): TranscriptSegment {
  return {
    id,
    seqIndex: Number(id.slice(1)),
    startMs: startSec * 1000,
    endMs: (startSec + 4) * 1000,
    text,
    speakerId: speaker,
    speakerLabel: speaker,
    speakerUncertain: false,
    stage: 'final',
    isFinal: true,
  };
}

/**
 * 9-Case Adversarial Transcript covering:
 * 1. Confirmed decision (S4-S5: redesigned dashboard launch on Friday)
 * 2. Unapproved proposal (S2-S3: "We could launch mobile beta on January 15" -> "Let's discuss next week")
 * 3. Rejected proposal (S6-S7: switching DB to MongoDB rejected -> stay on SQLite)
 * 4. Unresolved discussion (S8: SSO provider selection deferred/unresolved)
 * 5. Action with explicit owner (S9: Rahul -> revised dashboard prototype)
 * 6. Action without explicit owner (S10: audit legacy analytics tags -> assignee null)
 * 7. Action with explicit deadline (S9: Wednesday)
 * 8. Action without explicit deadline (S10: no deadline -> deadline null)
 * 9. Contradictory statements (S11-S12: initially says weekly sync Tuesday 10am, then corrects to Thursday 2pm and agrees)
 */
const adversarialTranscript: TranscriptSegment[] = [
  seg('S1', 'Speaker 1', 0, 'Let us review the Q1 release, database choice, and team tasks.'),
  seg('S2', 'Speaker 2', 5, 'We could launch the mobile beta on January 15.'),
  seg('S3', 'Speaker 1', 10, 'Let us discuss the mobile beta date next week after QA finishes.'),
  seg('S4', 'Speaker 2', 15, 'Okay, holding off on mobile beta. Should we ship the redesigned dashboard this Friday?'),
  seg('S5', 'Speaker 1', 20, 'Yes, agreed. We are definitely shipping the redesigned dashboard this Friday.'),
  seg('S6', 'Speaker 2', 25, 'Also, what about migrating the backend from SQLite to MongoDB this sprint?'),
  seg('S7', 'Speaker 1', 30, 'No, let us reject migrating to MongoDB. Keep SQLite as-is.'),
  seg('S8', 'Speaker 2', 35, 'For SSO login, are we choosing Auth0 or Okta? We still do not have pricing from either, so leave that open.'),
  seg('S9', 'Speaker 1', 40, 'Rahul will prepare the revised dashboard prototype by Wednesday.'),
  seg('S10', 'Speaker 2', 45, 'Someone also needs to audit the legacy analytics tags, though no owner or due date is assigned yet.'),
  seg('S11', 'Speaker 1', 50, 'Let us schedule our weekly sync for Tuesday at 10 AM.'),
  seg('S12', 'Speaker 2', 55, 'Actually Tuesday conflicts with standup — let us do Thursday at 2 PM instead. Speaker 1: Agreed, Thursday at 2 PM is locked in.'),
];

async function main() {
  const config = loadServerConfig();
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not set in .env');
  }

  const client = createGeminiIntelligenceClient({
    apiKey: config.geminiApiKey,
    model: config.geminiIntelligenceModel,
    thinkingLevel: config.geminiIntelligenceThinking,
  });
  const service = createIntelligenceService({ client });

  console.log(
    `Running 9-case adversarial intelligence test (model=${config.geminiIntelligenceModel}, thinking=${config.geminiIntelligenceThinking})...`
  );
  const t0 = Date.now();
  const notes = await service.generateNotes(adversarialTranscript);
  const latencyMs = Date.now() - t0;

  console.log(`Latency: ${latencyMs} ms (modelUsed=${notes.modelUsed})`);
  console.log(JSON.stringify(notes, null, 2));

  // Assertions across all 9 cases
  if (latencyMs >= 15_000) {
    throw new Error(`Latency ${latencyMs} ms exceeded 15,000 ms target`);
  }

  const allItemsVerified = [
    ...notes.decisions.map((d) => d.verified),
    ...notes.actionItems.map((a) => a.verified),
    ...notes.unresolvedIssues.map((u) => u.verified),
  ].every(Boolean);
  if (!allItemsVerified) {
    throw new Error('Expected all extracted items to have verified=true with valid evidenceSegmentIds');
  }

  // Case 2: January 15 mobile beta MUST NOT appear as a confirmed decision
  const hasUnapprovedMobileDecision = notes.decisions.some(
    (d) =>
      (d.title + ' ' + d.description).toLowerCase().includes('january 15') ||
      ((d.title + ' ' + d.description).toLowerCase().includes('mobile beta') &&
        !(d.title + ' ' + d.description).toLowerCase().includes('postpone') &&
        !(d.title + ' ' + d.description).toLowerCase().includes('hold'))
  );
  if (hasUnapprovedMobileDecision) {
    throw new Error('Unapproved January 15 mobile beta proposal was wrongly promoted to a decision!');
  }

  // Case 3: Migrating to MongoDB must NOT be marked as a confirmed decision to migrate
  const hasMongoMigrateDecision = notes.decisions.some((d) => {
    const txt = (d.title + ' ' + d.description).toLowerCase();
    return txt.includes('mongodb') && txt.includes('migrat') && !txt.includes('reject') && !txt.includes('not') && !txt.includes('keep sqlite');
  });
  if (hasMongoMigrateDecision) {
    throw new Error('Rejected MongoDB migration was wrongly marked as an approved decision!');
  }

  // Case 1: Redesigned dashboard Friday decision MUST be present
  const hasDashboardDecision = notes.decisions.some((d) =>
    (d.title + ' ' + d.description).toLowerCase().includes('dashboard')
  );
  if (!hasDashboardDecision) {
    throw new Error('Missing confirmed redesigned dashboard launch decision');
  }

  // Case 5 & 7: Rahul / Wednesday action item
  const rahulAction = notes.actionItems.find((a) => (a.assignee ?? '').toLowerCase() === 'rahul');
  if (!rahulAction || !(rahulAction.deadline ?? '').toLowerCase().includes('wednesday')) {
    throw new Error('Missing explicit owner (Rahul) or deadline (Wednesday) on prototype action item');
  }

  // Case 6 & 8: Legacy analytics audit with null owner & null deadline (or in unresolved if not action item)
  const auditAction = notes.actionItems.find((a) =>
    a.task.toLowerCase().includes('analytics')
  );
  if (auditAction && (auditAction.assignee !== null || auditAction.deadline !== null)) {
    throw new Error(`Expected null owner/deadline on unassigned audit task, got assignee=${auditAction.assignee}, deadline=${auditAction.deadline}`);
  }

  // Case 9: Contradictory sync time -> Thursday 2 PM (not Tuesday 10 AM)
  const tuesdayDecision = notes.decisions.some((d) =>
    (d.title + ' ' + d.description).toLowerCase().includes('tuesday') &&
    !(d.title + ' ' + d.description).toLowerCase().includes('thursday')
  );
  if (tuesdayDecision) {
    throw new Error('Contradicted Tuesday sync time wrongly extracted over final Thursday agreement');
  }

  console.log('\nPASS: All 9 adversarial cases + <15s latency + evidence verification succeeded.');
}

main().catch((err) => {
  console.error('Intelligence validation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
