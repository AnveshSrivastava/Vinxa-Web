import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  MeetingActionItem,
  MeetingDto,
  ShareLinkResponse,
  SharedMeetingDto,
} from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import {
  dispatchWebhookExport,
  formatWebhookPayload,
  isBlockedIpAddress,
  validateWebhookUrl,
  WebhookDeliveryError,
  WebhookValidationError,
} from '../services/WebhookExporter.js';
import type { MeetingRecordInternal } from '../store/MeetingStore.js';

function makeSampleMeetingRecord(): MeetingRecordInternal {
  return {
    id: 'mtg-webhook-1',
    title: 'Architecture Review',
    source: 'combined',
    language: 'en-US',
    bookmarks: [],
    status: 'completed',
    processingStage: 'done',
    processingError: null,
    retryCount: 0,
    startedAt: 1700000000000,
    endedAt: 1700000120000,
    durationMs: 120000,
    audioPath: null,
    audioMimeType: null,
    audioDeletedAt: null,
    shareToken: null,
    speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
    liveSegments: [],
    finalSegments: [],
    createdAt: 1700000000000,
    updatedAt: 1700000125000,
    notes: {
      summary: 'Agreed to deploy SAML SSO next sprint.',
      keyPoints: ['Reviewed SSO timeline'],
      decisions: [
        {
          id: 'dec-1',
          title: 'Adopt SAML SSO',
          description: 'Engineering committed to SAML first.',
          category: 'commitment',
          evidenceSegmentIds: ['S1'],
          verified: true,
        },
      ],
      actionItems: [
        {
          id: 'act-1',
          task: 'Publish SSO rollout checklist',
          assignee: 'Speaker 1',
          deadline: 'Friday',
          evidenceSegmentIds: ['S1'],
          status: 'pending',
          confirmedAt: null,
          verified: true,
        },
      ],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: 1700000125000,
    },
  };
}

describe('WebhookExporter', () => {
  it('blocks localhost, internal hostnames, private CIDRs, link-local metadata, and private DNS resolutions', async () => {
    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('10.0.0.5')).toBe(true);
    expect(isBlockedIpAddress('172.16.4.2')).toBe(true);
    expect(isBlockedIpAddress('192.168.1.25')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('100.64.0.1')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('fe80::1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

    const blockedUrls = [
      'http://localhost:3001/hook',
      'http://api.local/hook',
      'http://metadata.internal/hook',
      'http://127.0.0.1:8080/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.1/webhook',
      'file:///etc/passwd',
    ];

    for (const url of blockedUrls) {
      await expect(validateWebhookUrl(url)).rejects.toBeInstanceOf(WebhookValidationError);
    }

    await expect(
      validateWebhookUrl('https://hooks.example.com/jira', async () => [
        { address: '192.168.1.10', family: 4 },
      ])
    ).rejects.toBeInstanceOf(WebhookValidationError);

    const valid = await validateWebhookUrl('https://hooks.example.com/jira', async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    expect(valid.hostname).toBe('hooks.example.com');
  });

  it('formats generic, jira, and ado payloads accurately and maps non-2xx responses to WebhookDeliveryError', async () => {
    const record = makeSampleMeetingRecord();

    const generic = formatWebhookPayload(record, 'generic') as Record<string, unknown>;
    expect(generic.event).toBe('vinxa.meeting.action_items');
    expect((generic.actionItems as MeetingActionItem[]).length).toBe(1);

    const jira = formatWebhookPayload(record, 'jira') as {
      issues: Array<{ id: string; fields: Record<string, unknown> }>;
    };
    expect(jira.issues[0].id).toBe('act-1');
    expect(jira.issues[0].fields.summary).toBe('Publish SSO rollout checklist');
    expect(jira.issues[0].fields.assigneeName).toBe('Speaker 1');

    const ado = formatWebhookPayload(record, 'ado') as {
      workItems: Array<{ id: string; op: string; fields: Record<string, unknown> }>;
    };
    expect(ado.workItems[0].op).toBe('add');
    expect(ado.workItems[0].fields['System.Title']).toBe('Publish SSO rollout checklist');
    expect(ado.workItems[0].fields['System.State']).toBe('To Do');

    const fetchMock = vi.fn(async () => new Response('ok', { status: 202 }));
    const res = await dispatchWebhookExport(record, 'https://hooks.example.com/ado', 'ado', {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: fetchMock,
    });
    expect(res).toEqual({
      ok: true,
      status: 202,
      format: 'ado',
      itemCount: 1,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://hooks.example.com/ado',
      expect.objectContaining({ method: 'POST', redirect: 'error' })
    );

    await expect(
      dispatchWebhookExport(record, 'https://hooks.example.com/fail', 'generic', {
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () => new Response('upstream error', { status: 500 }),
      })
    ).rejects.toBeInstanceOf(WebhookDeliveryError);
  });
});

describe('Phase 10 task workflows, merge-tasks, and webhook routes', () => {
  const tempDirs: string[] = [];
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('persists inline owner assignment, confirmDone timestamps, task pack merges, and blocks SSRF webhook URLs', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p10-routes-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'vinxa.db');

    const srv1 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir: path.join(dir, 'tmp') },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv1.close;

    await new Promise<void>((res) => srv1.httpServer.listen(0, '127.0.0.1', res));
    const port1 = (srv1.httpServer.address() as AddressInfo).port;
    const base1 = `http://127.0.0.1:${port1}`;

    const created = (await (
      await fetch(`${base1}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Sprint 2 Sync', source: 'combined', language: 'en-US' }),
      })
    ).json()) as MeetingDto;

    await srv1.store.applyBatchEnrichment(created.id, {
      speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 3000,
          text: 'Prepare release notes by Friday.',
          speakerId: 'spk_1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });

    await srv1.store.saveInsights(created.id, {
      summary: 'Sprint commitments captured.',
      keyPoints: ['Release checklist'],
      decisions: [
        {
          id: 'dec-1',
          title: 'Commit to Friday release',
          description: 'Team committed to shipping Friday.',
          category: 'commitment',
          evidenceSegmentIds: ['S1'],
          verified: true,
        },
      ],
      actionItems: [
        {
          id: 'act-1',
          task: 'Prepare release notes',
          assignee: null,
          deadline: 'Friday',
          evidenceSegmentIds: ['S1'],
          status: 'pending',
          confirmedAt: null,
          verified: true,
        },
      ],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: Date.now(),
    });

    // 1. Inline owner assignment
    const assignRes = await fetch(`${base1}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignee: 'Speaker 1' }),
    });
    expect(assignRes.status).toBe(200);
    const assigned = (await assignRes.json()) as MeetingDto;
    expect(assigned.notes?.actionItems[0].assignee).toBe('Speaker 1');
    expect(assigned.notes?.actionItems[0].status).toBe('pending');
    expect(assigned.notes?.actionItems[0].confirmedAt).toBeNull();

    // 2. Confirm Done sets status='completed' and confirmedAt timestamp
    const confirmRes = await fetch(`${base1}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmDone: true }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmed = (await confirmRes.json()) as MeetingDto;
    expect(confirmed.notes?.actionItems[0].status).toBe('completed');
    expect(typeof confirmed.notes?.actionItems[0].confirmedAt).toBe('number');

    // 3. Reopen clears confirmedAt
    const reopenRes = await fetch(`${base1}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pending' }),
    });
    expect(reopenRes.status).toBe(200);
    const reopened = (await reopenRes.json()) as MeetingDto;
    expect(reopened.notes?.actionItems[0].status).toBe('pending');
    expect(reopened.notes?.actionItems[0].confirmedAt).toBeNull();

    // Re-confirm for restart & share check
    await fetch(`${base1}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmDone: true }),
    });

    // 4. Merge task pack deduplicates by ID and re-evaluates evidence against target transcript
    const mergeRes = await fetch(`${base1}/api/meetings/${created.id}/merge-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actionItems: [
          {
            id: 'act-1',
            task: 'Duplicate should be skipped',
            assignee: 'Someone Else',
            deadline: null,
            evidenceSegmentIds: ['S1'],
            status: 'pending',
            verified: true,
          },
          {
            id: 'act-ext-2',
            task: 'Verify staging webhook endpoint',
            assignee: 'Speaker 2',
            deadline: 'Monday',
            evidenceSegmentIds: ['S99'],
            status: 'pending',
            confirmedAt: null,
            verified: true,
          },
        ],
      }),
    });
    expect(mergeRes.status).toBe(200);
    const mergedBody = (await mergeRes.json()) as {
      mergedCount: number;
      skippedCount: number;
      meeting: MeetingDto;
    };
    expect(mergedBody.mergedCount).toBe(1);
    expect(mergedBody.skippedCount).toBe(1);
    expect(mergedBody.meeting.notes?.actionItems).toHaveLength(2);
    expect(mergedBody.meeting.notes?.actionItems[1]).toMatchObject({
      id: 'act-ext-2',
      assignee: 'Speaker 2',
      verified: false, // S99 does not exist in target transcript
      confirmedAt: null,
    });

    // 5. SSRF rejection returns 400 on /export-webhook
    const ssrfRes = await fetch(`${base1}/api/meetings/${created.id}/export-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhookUrl: 'http://127.0.0.1:9999/hook',
        format: 'jira',
      }),
    });
    expect(ssrfRes.status).toBe(400);

    // 6. Generate share token and restart server to verify SQLite durability
    const shareRes = (await (
      await fetch(`${base1}/api/meetings/${created.id}/share`, { method: 'POST' })
    ).json()) as ShareLinkResponse;
    await srv1.close();
    closeServer = null;

    const srv2 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir: path.join(dir, 'tmp') },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv2.close;
    await new Promise<void>((res) => srv2.httpServer.listen(0, '127.0.0.1', res));
    const port2 = (srv2.httpServer.address() as AddressInfo).port;
    const base2 = `http://127.0.0.1:${port2}`;

    const sharedDto = (await (
      await fetch(`${base2}/api/share/${shareRes.shareToken}`)
    ).json()) as SharedMeetingDto;
    expect(sharedDto.notes?.decisions[0].category).toBe('commitment');
    expect(sharedDto.notes?.actionItems).toHaveLength(2);
    expect(sharedDto.notes?.actionItems[0].assignee).toBe('Speaker 1');
    expect(typeof sharedDto.notes?.actionItems[0].confirmedAt).toBe('number');
    expect(sharedDto.notes?.actionItems[1].id).toBe('act-ext-2');
  });
});
