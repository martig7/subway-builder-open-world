export const MANAGER_FARE_PIPELINE_VERSION = 'manager-fare-pipeline-v1';

/** A bounded window hides round-trip latency; replies may arrive out of order. */
export async function pipelineManagerFares({ requests, stations, sharedStations, send, nextReply,
  window = 4, batchSize = 64 }) {
  const quotes = new Map(), pending = new Map();
  let offset = 0, sequence = 0;
  while (offset < requests.length || pending.size) {
    while (offset < requests.length && pending.size < window) {
      const batch = requests.slice(offset, offset + batchSize), id = sequence++;
      pending.set(id, batch);
      await send({ type: 'fare-requests', sequence: id, ...(sharedStations ? {} : { stations }), requests: batch });
      offset += batch.length;
    }
    const reply = await nextReply(), batch = pending.get(reply.sequence);
    if (!batch || !Array.isArray(reply.quotes) || reply.quotes.length !== batch.length
      || reply.quotes.some(([key], i) => key !== batch[i].key)) throw Error('Unexpected fare reply');
    pending.delete(reply.sequence);
    for (const [key, value] of reply.quotes) quotes.set(key, value);
  }
  return quotes;
}
