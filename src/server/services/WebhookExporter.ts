import dns from 'node:dns/promises';
import net from 'node:net';
import type { WebhookExportFormat } from '../../shared/protocol.js';
import type { MeetingRecordInternal } from '../store/MeetingStore.js';

export class WebhookValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookValidationError';
  }
}

export class WebhookDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookDeliveryError';
  }
}

export type LookupAddressFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;
export type WebhookFetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface WebhookExportResult {
  ok: true;
  status: number;
  format: WebhookExportFormat;
  itemCount: number;
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;

  if (net.isIPv4(ip)) {
    const octets = parseIpv4(ip);
    if (!octets) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    if (ip.startsWith('ff')) return true;
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isBlockedIpAddress(mapped);
    }
    return false;
  }

  return true;
}

export async function validateWebhookUrl(
  rawUrl: string,
  lookupFn: LookupAddressFn = (host) => dns.lookup(host, { all: true })
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new WebhookValidationError('Invalid webhook URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new WebhookValidationError('Webhook URL must use http or https.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new WebhookValidationError('Webhook URL cannot target localhost or internal hostnames.');
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new WebhookValidationError(
        'Webhook URL cannot target loopback, private, or link-local IP addresses.'
      );
    }
    return parsed;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookupFn(host);
  } catch {
    throw new WebhookValidationError('Could not resolve webhook hostname.');
  }

  if (!addresses.length || addresses.some((a) => isBlockedIpAddress(a.address))) {
    throw new WebhookValidationError(
      'Webhook hostname resolves to a private, loopback, or restricted IP address.'
    );
  }

  return parsed;
}

export function formatWebhookPayload(
  meeting: MeetingRecordInternal,
  format: WebhookExportFormat
): Record<string, unknown> {
  const summary = meeting.notes?.summary ?? '';
  const decisions = meeting.notes?.decisions ?? [];
  const actionItems = meeting.notes?.actionItems ?? [];
  const exportedAt = new Date().toISOString();

  if (format === 'jira') {
    return {
      source: 'vinxa-web',
      meetingId: meeting.id,
      meetingTitle: meeting.title,
      summary,
      exportedAt,
      issues: actionItems.map((item) => ({
        id: item.id,
        fields: {
          summary: item.task,
          description: [
            `Meeting: ${meeting.title}`,
            `Assignee: ${item.assignee ?? 'Unassigned'}`,
            `Deadline: ${item.deadline ?? 'No deadline'}`,
            `Status: ${item.status}`,
            `Evidence Segments: ${item.evidenceSegmentIds.join(', ') || 'None'}`,
            `Verified: ${item.verified ? 'Yes' : 'No'}`,
          ].join('\n'),
          duedate: item.deadline ?? undefined,
          assigneeName: item.assignee ?? null,
          status: item.status,
          labels: ['vinxa-web', item.verified ? 'evidence-verified' : 'unverified'],
        },
      })),
    };
  }

  if (format === 'ado') {
    return {
      source: 'vinxa-web',
      meetingId: meeting.id,
      meetingTitle: meeting.title,
      summary,
      exportedAt,
      workItems: actionItems.map((item) => ({
        id: item.id,
        op: 'add',
        fields: {
          'System.Title': item.task,
          'System.Description': `From meeting "${meeting.title}". Evidence: ${
            item.evidenceSegmentIds.join(', ') || 'None'
          }. Verified: ${item.verified ? 'Yes' : 'No'}.`,
          'System.AssignedTo': item.assignee ?? null,
          'System.State': item.status === 'completed' ? 'Done' : 'To Do',
          'Microsoft.VSTS.Scheduling.TargetDate': item.deadline ?? null,
          'System.Tags': item.verified ? 'vinxa-web; evidence-verified' : 'vinxa-web',
        },
      })),
    };
  }

  return {
    event: 'vinxa.meeting.action_items',
    source: 'vinxa-web',
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    language: meeting.language,
    summary,
    decisions,
    actionItems,
    exportedAt,
  };
}

export async function dispatchWebhookExport(
  meeting: MeetingRecordInternal,
  webhookUrl: string,
  format: WebhookExportFormat,
  deps?: {
    lookupFn?: LookupAddressFn;
    fetchFn?: WebhookFetchFn;
  }
): Promise<WebhookExportResult> {
  const validatedUrl = await validateWebhookUrl(webhookUrl, deps?.lookupFn);
  const payload = formatWebhookPayload(meeting, format);
  const fetchFn = deps?.fetchFn ?? ((url, init) => fetch(url, init));

  let res: Response;
  try {
    res = await fetchFn(validatedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Vinxa-Web-Webhook/1.0',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw new WebhookDeliveryError(
      `Webhook delivery failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    throw new WebhookDeliveryError(`Webhook endpoint responded with HTTP ${res.status}.`);
  }

  return {
    ok: true,
    status: res.status,
    format,
    itemCount: meeting.notes?.actionItems.length ?? 0,
  };
}
