import type { ThreadIntentEntry } from './outboxStore';

/** Use the approved recovery labels for this request's evidence. */
export function threadIntentStatus(entry: ThreadIntentEntry): string {
  if (entry.refusalCode) return 'Refused';
  if (!entry.transportStarted) return 'Unsent draft';
  switch (entry.state) {
    case 'admitted': return 'Pending';
    case 'delivered': return 'Delivered';
    case 'answered': return 'Settled';
    case 'failed_after_delivery': return 'Failed after delivery';
    case 'not_delivered': return 'Not delivered';
    default: return 'Pending';
  }
}
export function threadIntentDetail(entry: ThreadIntentEntry, title: string): string {
  if (entry.refusalCode) return 'Request declined';
  if (!entry.transportStarted) return 'Saved on this device';
  switch (entry.state) {
    case 'admitted': return 'Waiting for delivery';
    case 'delivered': return 'Waiting for a reply';
    case 'answered': return 'Reply received';
    case 'failed_after_delivery': return 'No reply received';
    case 'not_delivered': return `Original message · ${title}`;
    default: return 'Delivery unknown';
  }
}
