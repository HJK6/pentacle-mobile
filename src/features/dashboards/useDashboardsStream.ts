import { selectQuestionDeck } from '../../components/questions/questionSelectors';
import { usePentacleStreamSelector } from '../../services/pentacleStream';

// What the iPhone Dashboards tab reads from the stream: the question deck (for the In review row)
// and whether the connection is up (the Design glance needs the hosted dashboard policy).
export function useDashboardsStream() {
  const deck = usePentacleStreamSelector(selectQuestionDeck);
  const connected = usePentacleStreamSelector((state) => state.connected && !state.connecting);
  return { deck, connected };
}
