import { z } from 'zod';
import {
  DECISION_CATEGORIES,
  type MeetingActionItem,
  type MeetingDecision,
  type MeetingNotes,
  type UnresolvedIssue,
} from '../../shared/protocol.js';

export const RawIntelligenceZodSchema = z.object({
  summary: z.string().trim().min(1),
  keyPoints: z.array(z.string().trim().min(1)),
  decisions: z.array(
    z.object({
      id: z.string().optional().default(''),
      title: z.string().trim().min(1),
      description: z.string().trim().min(1),
      category: z.enum(DECISION_CATEGORIES).optional().default('agreement'),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
  actionItems: z.array(
    z.object({
      id: z.string().optional().default(''),
      task: z.string().trim().min(1),
      assignee: z.string().nullable().optional().default(null),
      deadline: z.string().nullable().optional().default(null),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
  unresolvedIssues: z.array(
    z.object({
      id: z.string().optional().default(''),
      issue: z.string().trim().min(1),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
});

export type RawIntelligenceOutput = z.infer<typeof RawIntelligenceZodSchema>;

const UNKNOWN_PLACEHOLDERS = new Set([
  '',
  'null',
  'none',
  'n/a',
  'na',
  'unknown',
  'unassigned',
  'tbd',
  'unspecified',
  'someone',
]);

function normalizeOptionalField(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (UNKNOWN_PLACEHOLDERS.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

function validateEvidenceIds(
  rawIds: readonly string[],
  validSegmentIds: ReadonlySet<string>
): string[] {
  const seen = new Set<string>();
  const verifiedIds: string[] = [];
  for (const rawId of rawIds) {
    const clean = rawId.trim();
    if (!clean || seen.has(clean)) continue;
    if (validSegmentIds.has(clean)) {
      seen.add(clean);
      verifiedIds.push(clean);
    }
  }
  return verifiedIds;
}

function ensureUniqueId(rawId: string | undefined, prefix: string, index: number, used: Set<string>): string {
  const candidate = (rawId ?? '').trim();
  if (candidate && !used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  let seq = index + 1;
  while (used.has(`${prefix}-${seq}`)) {
    seq++;
  }
  const fallback = `${prefix}-${seq}`;
  used.add(fallback);
  return fallback;
}

/**
 * Deterministically verifies every cited segment ID against the meeting's actual transcript.
 * Never trusts model-supplied verification flags; forces `verified: false` when valid evidence is absent.
 */
export function validateAndNormalizeNotes(
  raw: RawIntelligenceOutput,
  validSegmentIds: ReadonlySet<string>,
  modelUsed: string,
  generatedAt: number = Date.now()
): MeetingNotes {
  const usedDecisionIds = new Set<string>();
  const decisions: MeetingDecision[] = raw.decisions.map((d, idx) => {
    const evidenceSegmentIds = validateEvidenceIds(d.evidenceSegmentIds, validSegmentIds);
    return {
      id: ensureUniqueId(d.id, 'dec', idx, usedDecisionIds),
      title: d.title.trim(),
      description: d.description.trim(),
      category: d.category ?? 'agreement',
      evidenceSegmentIds,
      verified: evidenceSegmentIds.length > 0,
    };
  });

  const usedActionIds = new Set<string>();
  const actionItems: MeetingActionItem[] = raw.actionItems.map((a, idx) => {
    const evidenceSegmentIds = validateEvidenceIds(a.evidenceSegmentIds, validSegmentIds);
    return {
      id: ensureUniqueId(a.id, 'act', idx, usedActionIds),
      task: a.task.trim(),
      assignee: normalizeOptionalField(a.assignee),
      deadline: normalizeOptionalField(a.deadline),
      evidenceSegmentIds,
      status: 'pending',
      confirmedAt: null,
      verified: evidenceSegmentIds.length > 0,
    };
  });

  const usedIssueIds = new Set<string>();
  const unresolvedIssues: UnresolvedIssue[] = raw.unresolvedIssues.map((u, idx) => {
    const evidenceSegmentIds = validateEvidenceIds(u.evidenceSegmentIds, validSegmentIds);
    return {
      id: ensureUniqueId(u.id, 'issue', idx, usedIssueIds),
      issue: u.issue.trim(),
      evidenceSegmentIds,
      verified: evidenceSegmentIds.length > 0,
    };
  });

  return {
    summary: raw.summary.trim(),
    keyPoints: raw.keyPoints.map((k) => k.trim()).filter(Boolean),
    decisions,
    actionItems,
    unresolvedIssues,
    modelUsed,
    generatedAt,
  };
}
