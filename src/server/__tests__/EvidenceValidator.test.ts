import { describe, expect, it } from 'vitest';
import {
  RawIntelligenceZodSchema,
  validateAndNormalizeNotes,
} from '../intelligence/EvidenceValidator.js';

describe('EvidenceValidator', () => {
  const validIds = new Set(['S1', 'S2', 'S3']);

  it('marks items with valid segment IDs as verified and deduplicates refs', () => {
    const raw = RawIntelligenceZodSchema.parse({
      summary: 'Team agreed on Friday launch.',
      keyPoints: ['Launch set for Friday'],
      decisions: [
        {
          id: 'd1',
          title: 'Ship Friday',
          description: 'Proceed with Friday launch.',
          evidenceSegmentIds: ['S2', 'S2', 'S3'],
        },
      ],
      actionItems: [
        {
          id: 'a1',
          task: 'Prepare prototype',
          assignee: 'Rahul',
          deadline: 'Wednesday',
          evidenceSegmentIds: ['S3'],
        },
      ],
      unresolvedIssues: [],
    });

    const notes = validateAndNormalizeNotes(raw, validIds, 'gemini-3.5-flash', 1000);
    expect(notes.decisions[0]).toMatchObject({
      id: 'd1',
      evidenceSegmentIds: ['S2', 'S3'],
      verified: true,
    });
    expect(notes.actionItems[0]).toMatchObject({
      id: 'a1',
      assignee: 'Rahul',
      deadline: 'Wednesday',
      status: 'pending',
      verified: true,
    });
  });

  it('strips hallucinated segment IDs and forces verified=false when no valid evidence remains', () => {
    const raw = RawIntelligenceZodSchema.parse({
      summary: 'Summary text',
      keyPoints: ['Point 1'],
      decisions: [
        {
          id: '',
          title: 'Mixed evidence',
          description: 'One valid, one fake.',
          evidenceSegmentIds: ['S99', 'S1'],
        },
        {
          id: '',
          title: 'Fake only',
          description: 'Only nonexistent segment.',
          evidenceSegmentIds: ['S404'],
        },
      ],
      actionItems: [
        {
          id: '',
          task: 'Audit tags',
          assignee: 'Unassigned',
          deadline: 'TBD',
          evidenceSegmentIds: [],
        },
      ],
      unresolvedIssues: [
        {
          id: '',
          issue: 'Pricing tier',
          evidenceSegmentIds: ['S888'],
        },
      ],
    });

    const notes = validateAndNormalizeNotes(raw, validIds, 'gemini-3.5-flash');
    expect(notes.decisions[0]).toMatchObject({
      id: 'dec-1',
      evidenceSegmentIds: ['S1'],
      verified: true,
    });
    expect(notes.decisions[1]).toMatchObject({
      id: 'dec-2',
      evidenceSegmentIds: [],
      verified: false,
    });
    expect(notes.actionItems[0]).toMatchObject({
      id: 'act-1',
      assignee: null,
      deadline: null,
      evidenceSegmentIds: [],
      verified: false,
    });
    expect(notes.unresolvedIssues[0]).toMatchObject({
      id: 'issue-1',
      evidenceSegmentIds: [],
      verified: false,
    });
  });

  it('preserves Phase 10 decision categories and initializes confirmedAt to null', () => {
    const raw = RawIntelligenceZodSchema.parse({
      summary: 'Pricing and commitments settled.',
      keyPoints: ['Vote passed'],
      decisions: [
        {
          id: 'd1',
          title: 'Use PostgreSQL',
          description: 'Team agreed on primary DB.',
          category: 'agreement',
          evidenceSegmentIds: ['S1'],
        },
        {
          id: 'd2',
          title: 'Freeze scope Friday',
          description: 'Engineering committed to feature freeze.',
          category: 'commitment',
          evidenceSegmentIds: ['S2'],
        },
        {
          id: 'd3',
          title: '3-1 vote for SSO',
          description: 'Poll favored SAML first.',
          category: 'poll_result',
          evidenceSegmentIds: ['S3'],
        },
        {
          id: 'd4',
          title: 'Drop mobile v1',
          description: 'Deferred mobile launch to Q3.',
          category: 'deviation',
          evidenceSegmentIds: ['S2', 'S3'],
        },
      ],
      actionItems: [
        {
          id: 'a1',
          task: 'Draft SAML spec',
          assignee: 'Alice',
          deadline: 'Thursday',
          evidenceSegmentIds: ['S3'],
        },
      ],
      unresolvedIssues: [],
    });

    const notes = validateAndNormalizeNotes(raw, validIds, 'gemini-3.5-flash', 2000);
    expect(notes.decisions.map((d) => d.category)).toEqual([
      'agreement',
      'commitment',
      'poll_result',
      'deviation',
    ]);
    expect(notes.decisions.every((d) => d.verified)).toBe(true);
    expect(notes.actionItems[0]).toMatchObject({
      id: 'a1',
      status: 'pending',
      confirmedAt: null,
      verified: true,
    });
  });
});
