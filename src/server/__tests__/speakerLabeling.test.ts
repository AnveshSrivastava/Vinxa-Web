import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getSpeakerDisplayName,
  type MeetingDto,
  type ShareLinkResponse,
  type SharedMeetingDto,
} from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import { InMemoryMeetingStore } from '../store/MeetingStore.js';

describe('Speaker labeling helpers & InMemoryMeetingStore', () => {
  it('resolves displayName over default label and falls back when cleared', async () => {
    expect(getSpeakerDisplayName({ label: 'Speaker 1', displayName: null })).toBe('Speaker 1');
    expect(getSpeakerDisplayName({ label: 'Speaker 1', displayName: '  Anvesh  ' })).toBe('Anvesh');

    const store = new InMemoryMeetingStore();
    const m = await store.createMeeting({ title: 'Design Sync', source: 'microphone' });
    await store.applyBatchEnrichment(m.id, {
      speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 2500,
          text: 'Hello everyone.',
          speakerId: 'spk_1',
          speakerLabel: 'Speaker 1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });

    const renamed = await store.updateSpeakerName(m.id, 'spk_1', '  Anvesh  ');
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.meeting.speakers[0].label).toBe('Speaker 1');
      expect(renamed.meeting.speakers[0].displayName).toBe('Anvesh');
      expect(renamed.meeting.finalSegments[0].speakerLabel).toBe('Anvesh');
    }

    const reset = await store.updateSpeakerName(m.id, 'spk_1', '   ');
    expect(reset.ok).toBe(true);
    if (reset.ok) {
      expect(reset.meeting.speakers[0].displayName).toBeNull();
      expect(reset.meeting.finalSegments[0].speakerLabel).toBe('Speaker 1');
    }
  });
});

describe('PATCH /api/meetings/:id/speakers/:speakerId route, SQLite persistence & share isolation', () => {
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

  it('renames speakers, resets blank to default, persists across SQLite restarts, and stays read-only on /api/share/:token', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p12-speakers-'));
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

    const m1 = (await (
      await fetch(`${base1}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Architecture Sync', source: 'combined' }),
      })
    ).json()) as MeetingDto;

    await srv1.store.applyBatchEnrichment(m1.id, {
      speakers: [
        { id: `${m1.id}_spk_1`, label: 'Speaker 1', uncertain: false },
        { id: `${m1.id}_spk_2`, label: 'Speaker 2', uncertain: false },
      ],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 3000,
          text: 'Let us finalize the rollout.',
          speakerId: `${m1.id}_spk_1`,
          speakerLabel: 'Speaker 1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
        {
          id: 'S2',
          seqIndex: 2,
          startMs: 3200,
          endMs: 6500,
          text: 'I will own the QA signoff.',
          speakerId: `${m1.id}_spk_2`,
          speakerLabel: 'Speaker 2',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });

    // Reject >60 char displayName
    const tooLongRes = await fetch(
      `${base1}/api/meetings/${m1.id}/speakers/${m1.id}_spk_1`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'x'.repeat(61) }),
      }
    );
    expect(tooLongRes.status).toBe(400);

    // Unknown speaker returns 404
    const missingSpkRes = await fetch(`${base1}/api/meetings/${m1.id}/speakers/nonexistent`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Someone' }),
    });
    expect(missingSpkRes.status).toBe(404);

    // Rename Speaker 1 -> Anvesh
    const renameRes = await fetch(`${base1}/api/meetings/${m1.id}/speakers/${m1.id}_spk_1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: '  Anvesh  ' }),
    });
    expect(renameRes.status).toBe(200);
    const renamedDto = (await renameRes.json()) as MeetingDto;
    expect(renamedDto.speakers[0]).toMatchObject({
      id: `${m1.id}_spk_1`,
      label: 'Speaker 1',
      displayName: 'Anvesh',
    });
    expect(renamedDto.transcript[0].speakerLabel).toBe('Anvesh');
    expect(renamedDto.transcript[1].speakerLabel).toBe('Speaker 2');

    // Rename Speaker 2 -> Priya, then reset Priya -> '' (back to Speaker 2)
    await fetch(`${base1}/api/meetings/${m1.id}/speakers/${m1.id}_spk_2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Priya' }),
    });
    const resetRes = await fetch(`${base1}/api/meetings/${m1.id}/speakers/${m1.id}_spk_2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: '' }),
    });
    expect(resetRes.status).toBe(200);
    const resetDto = (await resetRes.json()) as MeetingDto;
    expect(resetDto.speakers[1].displayName).toBeNull();
    expect(resetDto.transcript[1].speakerLabel).toBe('Speaker 2');

    const shareRes = (await (
      await fetch(`${base1}/api/meetings/${m1.id}/share`, { method: 'POST' })
    ).json()) as ShareLinkResponse;

    await srv1.close();
    closeServer = null;

    // Restart server & verify SQLite durability + /api/share/:token reflection + 405 on share mutations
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

    const ownerAfterRestart = (await (
      await fetch(`${base2}/api/meetings/${m1.id}`)
    ).json()) as MeetingDto;
    expect(ownerAfterRestart.speakers[0].displayName).toBe('Anvesh');
    expect(ownerAfterRestart.transcript[0].speakerLabel).toBe('Anvesh');

    const sharedDto = (await (
      await fetch(`${base2}/api/share/${shareRes.shareToken}`)
    ).json()) as SharedMeetingDto;
    expect(sharedDto.speakers[0].displayName).toBe('Anvesh');
    expect(sharedDto.transcript[0].speakerLabel).toBe('Anvesh');
    expect(sharedDto.transcript[1].speakerLabel).toBe('Speaker 2');

    const sharePatch = await fetch(`${base2}/api/share/${shareRes.shareToken}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Tamper' }),
    });
    expect(sharePatch.status).toBe(405);
  });
});
