import React, { useCallback, useRef, useState } from 'react';
import type { InlineSecretView } from '../../services/agentQuestionNotifications';
import SecretViewCard from '../questions/typed/SecretViewCard';

export default function InlineSecretViewCards({ cards, active, accent, sourceMark, chatTitle }: {
  cards: InlineSecretView[];
  active: boolean;
  accent: string;
  chatTitle: string;
  sourceMark?: React.ReactNode;
}) {
  // An attempt and its display own the slot until cleared. Only the card holds the value.
  const owner = useRef<string | null>(null);
  const [heldBy, setHeldBy] = useState<string | null>(null);
  const claim = useCallback((id: string) => {
    if (owner.current !== null) return false;
    owner.current = id;
    setHeldBy(id);
    return true;
  }, []);
  const release = useCallback((id: string) => {
    if (owner.current !== id) return;
    owner.current = null;
    setHeldBy(null);
  }, []);
  return cards.map(card => {
    const id = JSON.stringify([card.request_id, card.store, card.name, card.asker_stream_id, card.asker_generation, card.expires_at]);
    return <SecretViewCard key={id} card={card} active={active && (heldBy === null || heldBy === id)}
      chatTitle={chatTitle} sourceMark={sourceMark} accent={accent} binding={id} claim={claim} release={release} />;
  });
}
