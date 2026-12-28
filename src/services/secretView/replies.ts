export const SECRET_REVEAL_CAPABILITY = 'secret_reveal_v2';
export const SECRET_VIEW_RPC_PREFIX = 'secret-view-';

export type SecretViewCommand = { question_id: string } & (
  | { type: 'secret.reveal_open' }
  | { type: 'secret.reveal'; challenge_id: string; signature: string }
);

export type SecretViewReplyMatch = {
  request_id: string;
  question_id: string;
  credential_id: string;
  verb: SecretViewCommand['type'];
  challenge_id?: string;
};

export type SecretViewFrame = Record<string, unknown>;
// receivedAt is a displayNow() reading taken when the socket delivered the frame.
export type SecretViewDirectReply = { frame: SecretViewFrame; receivedAt: number };

// Reserve the reply family and correlation IDs before the generic dispatcher.
export function isSecretViewFrame(message: unknown): message is SecretViewFrame {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
  const { type, request_id } = message as SecretViewFrame;
  return (typeof type === 'string' && type.startsWith('secret.reveal')) ||
    (typeof request_id === 'string' && request_id.startsWith(SECRET_VIEW_RPC_PREFIX)) ||
    Object.hasOwn(message, 'padded_value');
}

export function matchesSecretViewReply(message: SecretViewFrame, pending: SecretViewReplyMatch): boolean {
  return (message.type === `${pending.verb}.ok` || message.type === `${pending.verb}.error`) &&
    message.request_id === pending.request_id &&
    message.question_id === pending.question_id &&
    message.credential_id === pending.credential_id &&
    (pending.verb === 'secret.reveal_open' || message.challenge_id === pending.challenge_id);
}
