import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeetingDto, ShareLinkResponse, SharedMeetingDto } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';

describe('action item toggles, title editing, and production SPA fallback', () => {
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

  it('persists title edits and action-item status toggles to SQLite and reflects them in /api/share/:token', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p7-actions-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'vinxa.db');

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir: path.join(dir, 'tmp') },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const created = (await (
      await fetch(`${base}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Initial Title', source: 'microphone' }),
      })
    ).json()) as MeetingDto;

    await srv.store.saveInsights(created.id, {
      summary: 'Summary',
      keyPoints: ['Point 1'],
      decisions: [],
      actionItems: [
        {
          id: 'act-1',
          task: 'Send prototype',
          assignee: 'Rahul',
          deadline: 'Friday',
          evidenceSegmentIds: [],
          status: 'pending',
          verified: false,
        },
      ],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: Date.now(),
    });

    // 1. Update title
    const patchTitleRes = await fetch(`${base}/api/meetings/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Sync' }),
    });
    expect(patchTitleRes.status).toBe(200);
    expect(((await patchTitleRes.json()) as MeetingDto).title).toBe('Renamed Sync');

    // 2. Toggle action item -> completed
    const toggleRes = await fetch(`${base}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    expect(toggleRes.status).toBe(200);
    const toggled = (await toggleRes.json()) as MeetingDto;
    expect(toggled.notes?.actionItems[0].status).toBe('completed');

    // 3. Invalid payload / unknown item checks
    const badStatus = await fetch(`${base}/api/meetings/${created.id}/action-items/act-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'invalid' }),
    });
    expect(badStatus.status).toBe(400);

    const missingItem = await fetch(`${base}/api/meetings/${created.id}/action-items/act-404`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    expect(missingItem.status).toBe(404);

    // 4. Verify shared view reflects both updates after store reload
    const { shareToken } = (await (
      await fetch(`${base}/api/meetings/${created.id}/share`, { method: 'POST' })
    ).json()) as ShareLinkResponse;

    const shared = (await (await fetch(`${base}/api/share/${shareToken}`)).json()) as SharedMeetingDto;
    expect(shared.title).toBe('Renamed Sync');
    expect(shared.notes?.actionItems[0].status).toBe('completed');
  });

  it('serves built dist/ static assets, worklet JS, and SPA fallback without hijacking /api/*', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p7-spa-'));
    tempDirs.push(dir);
    const fakeDist = path.join(dir, 'dist');
    await fs.mkdir(path.join(fakeDist, 'worklets'), { recursive: true });
    await fs.writeFile(path.join(fakeDist, 'index.html'), '<!doctype html><title>Vinxa</title>');
    await fs.writeFile(path.join(fakeDist, 'worklets', 'pcm-processor.js'), 'class PcmProcessor {}');

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: ':memory:' },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
      distDir: fakeDist,
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const rootRes = await fetch(`${base}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');

    const meetingRouteRes = await fetch(`${base}/meetings/1234`);
    expect(meetingRouteRes.status).toBe(200);
    expect(await meetingRouteRes.text()).toContain('<title>Vinxa</title>');

    const shareRouteRes = await fetch(`${base}/s/abc_token_123`);
    expect(shareRouteRes.status).toBe(200);
    expect(await shareRouteRes.text()).toContain('<title>Vinxa</title>');

    const workletRes = await fetch(`${base}/worklets/pcm-processor.js`);
    expect(workletRes.status).toBe(200);
    expect(workletRes.headers.get('content-type')).toContain('javascript');

    const unknownApiRes = await fetch(`${base}/api/nonexistent-route`);
    expect(unknownApiRes.status).toBe(404);
    expect(unknownApiRes.headers.get('content-type')).toContain('application/json');
  });
});
