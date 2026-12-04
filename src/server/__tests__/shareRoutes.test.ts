import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeetingDto, ShareLinkResponse, SharedMeetingDto } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';

describe('share routes, read-only enforcement, and restart persistence', () => {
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

  it('keeps GET /api/meetings disabled, enforces read-only sanitized /api/share/:token, and survives server restarts', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-share-'));
    tempDirs.push(tempDir);
    const dbPath = path.join(tempDir, 'vinxa.db');
    const tempAudioDir = path.join(tempDir, 'audio');

    // 1. Start first server instance
    const srv1 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv1.close;

    await new Promise<void>((res) => srv1.httpServer.listen(0, '127.0.0.1', res));
    const port1 = (srv1.httpServer.address() as AddressInfo).port;
    const base1 = `http://127.0.0.1:${port1}`;

    // Verify global meeting listing is NOT exposed
    const listRes = await fetch(`${base1}/api/meetings`);
    expect(listRes.status).toBe(404);

    // Create meeting & populate enriched transcript + insights
    const created = (await (
      await fetch(`${base1}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Public Share Verification', source: 'microphone' }),
      })
    ).json()) as MeetingDto;

    await srv1.store.applyBatchEnrichment(created.id, {
      speakers: [{ id: `${created.id}_spk_1`, label: 'Speaker 1', uncertain: false }],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 2500,
          text: 'Agreed to ship on Friday.',
          speakerId: `${created.id}_spk_1`,
          speakerLabel: 'Speaker 1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });
    await srv1.store.saveInsights(created.id, {
      summary: 'Ship confirmed for Friday.',
      keyPoints: ['Friday launch'],
      decisions: [
        {
          id: 'dec-1',
          title: 'Ship Friday',
          description: 'Ship on Friday.',
          evidenceSegmentIds: ['S1'],
          verified: true,
        },
      ],
      actionItems: [],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: Date.now(),
    });

    // Generate share token (idempotent on repeat call)
    const shareRes1 = await fetch(`${base1}/api/meetings/${created.id}/share`, { method: 'POST' });
    expect(shareRes1.status).toBe(200);
    const shareData1 = (await shareRes1.json()) as ShareLinkResponse;
    expect(shareData1.sharePath).toBe(`/s/${shareData1.shareToken}`);

    const shareRes2 = await fetch(`${base1}/api/meetings/${created.id}/share`, { method: 'POST' });
    const shareData2 = (await shareRes2.json()) as ShareLinkResponse;
    expect(shareData2.shareToken).toBe(shareData1.shareToken);

    // 2. Shut down server 1 completely and start server 2 against same SQLite DB
    await srv1.close();
    closeServer = null;

    const srv2 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv2.close;

    await new Promise<void>((res) => srv2.httpServer.listen(0, '127.0.0.1', res));
    const port2 = (srv2.httpServer.address() as AddressInfo).port;
    const base2 = `http://127.0.0.1:${port2}`;

    // 3. Retrieve shared report after restart & assert strict DTO sanitization
    const publicRes = await fetch(`${base2}/api/share/${shareData1.shareToken}`);
    expect(publicRes.status).toBe(200);
    const shared = (await publicRes.json()) as SharedMeetingDto & Record<string, unknown>;

    expect(shared.shared).toBe(true);
    expect(shared.title).toBe('Public Share Verification');
    expect(shared.notes?.summary).toBe('Ship confirmed for Friday.');
    expect(shared.transcript).toHaveLength(1);
    expect('id' in shared).toBe(false);
    expect('audioPath' in shared).toBe(false);
    expect('processingError' in shared).toBe(false);
    expect('retryCount' in shared).toBe(false);
    expect('canRetry' in shared).toBe(false);
    expect('canAnalyze' in shared).toBe(false);
    expect('liveFallbackSegments' in shared).toBe(false);
    expect('shareToken' in shared).toBe(false);

    // 4. Invalid tokens return 404
    expect((await fetch(`${base2}/api/share/bad`)).status).toBe(404);
    expect((await fetch(`${base2}/api/share/nonexistent_token_1234567890`)).status).toBe(404);

    // 5. All mutation methods against /api/share/:token are rejected with 405
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const mutRes = await fetch(`${base2}/api/share/${shareData1.shareToken}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Hacked Title' }),
      });
      expect(mutRes.status).toBe(405);
    }

    // Verify original meeting title was untouched
    const ownerRes = await fetch(`${base2}/api/meetings/${created.id}`);
    const ownerDto = (await ownerRes.json()) as MeetingDto;
    expect(ownerDto.title).toBe('Public Share Verification');
  });
});
