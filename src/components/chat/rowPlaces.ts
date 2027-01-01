type Place = { index: number; length: number; offset: number; isMounted: boolean };
type ListProps = { data: ArrayLike<{ id: string }> };
/** The part of React Native's own list memory that is replaced here. tests/rowPlaces.test.tsx runs the real list and fails if it changes. */
type ListMetrics = {
  getAverageCellLength: () => number;
  getCellMetrics: (index: number, props: ListProps) => Place | null | undefined;
  getCellMetricsApprox: (index: number, props: ListProps) => Place;
};

/**
 * Where the rows of a chat stand, also those the list does not draw.
 *
 * React Native remembers a measured row by its number. An arrival renumbers every row, and the list
 * then adds measured and guessed places of undrawn rows. The chat changes its length by thousands of
 * points at once, or back and forth on every step, and a reader of old messages loses the place.
 * Here a height belongs to its row, and every place is the sum of the heights before it.
 */
export function createRowPlaces(reading: () => boolean) {
  const heights = new Map<string, number>();
  let start = 0, guess = 0, data: ListProps['data'] | null = null, offsets: number[] = [];
  const lengthOf = (id: string) => heights.get(id) ?? guess;
  return {
    measured: (id: string, index: number, { y, height }: { y: number; height: number }) => {
      if (index === 0) start = y;
      if (heights.get(id) === height) return;
      heights.set(id, height);
      data = null;
    },
    /** Lets `list` ask here. Safe to repeat. */
    serve: (list: unknown) => {
      const metrics = (list as { _listRef?: { _listMetrics?: ListMetrics } } | null)?._listRef?._listMetrics;
      if (!metrics || Object.hasOwn(metrics, 'getCellMetricsApprox')) return;
      metrics.getCellMetricsApprox = (index, props) => {
        // A new guess moves all undrawn rows at once, so it stands still while somebody reads above the newest.
        const average = metrics.getAverageCellLength();
        if (average !== guess && (!guess || !reading())) { guess = average; data = null; }
        if (props.data !== data) {
          data = props.data;
          offsets = [];
          for (let i = 0, y = 0; i < data.length; i++) { offsets.push(y); y += lengthOf(data[i].id); }
        }
        return { index, length: lengthOf(props.data[index].id), offset: start + offsets[index],
          isMounted: metrics.getCellMetrics(index, props)?.isMounted ?? false };
      };
    },
  };
}
