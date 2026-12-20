import type { ThreadIntentEntry } from './outboxStore';

/** Presentation is based on this request's evidence, never on a neighbouring row. */
export function threadIntentStatus(entry: ThreadIntentEntry): string {
  if (entry.refusalCode) return 'Not sent';
  if (!entry.transportStarted) return 'Not sent';
  switch (entry.state) {
    case 'admitted': return 'Waiting for delivery';
    case 'delivered': return 'Waiting for reply';
    case 'answered': return 'Answered';
    case 'failed_after_delivery': return 'Delivery failed after sending';
    case 'not_delivered': return 'Not delivered';
    default: return 'Delivery unresolved';
  }
}
