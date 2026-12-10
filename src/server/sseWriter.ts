// Zápis do SSE streamu s ohledem na backpressure: když `write()` vrátí false, další data čekají ve frontě do `drain`.
// Když fronta (plus buffer socketu) přeroste limit, zavolá se `onOverflow` (pomalý / nečtoucí odběratel se odpojí).

export interface SseSink {
  write(chunk: string): boolean;
  readonly writableLength: number;
  on(event: 'drain', listener: () => void): unknown;
}

export function createSseWriter(sink: SseSink, maxBufferBytes: number, onOverflow: () => void): (chunk: string) => void {
  const pending: string[] = [];
  let pendingBytes = 0;
  let waitingDrain = false;
  let overflowed = false;

  sink.on('drain', () => {
    waitingDrain = false;
    while (pending.length > 0 && !waitingDrain) {
      const chunk = pending.shift() as string;
      pendingBytes -= Buffer.byteLength(chunk);
      if (!sink.write(chunk)) waitingDrain = true;
    }
  });

  return (chunk: string): void => {
    if (overflowed) return;
    if (waitingDrain) {
      pending.push(chunk);
      pendingBytes += Buffer.byteLength(chunk);
      if (pendingBytes + sink.writableLength > maxBufferBytes) {
        overflowed = true;
        pending.length = 0;
        onOverflow();
      }
      return;
    }
    if (!sink.write(chunk)) waitingDrain = true;
  };
}
