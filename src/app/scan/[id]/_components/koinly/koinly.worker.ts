// M3-05 / M3-08: the Koinly Web Worker. It reads and parses the file (the only place that holds its text) and matches
// the kept rows to the scan's events, off the main thread. One request in, one reply out (koinly-worker-core.ts).
// Nothing here touches the network.
import { handle, type WorkerRequest } from "./koinly-worker-core";

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  self.postMessage(await handle(event.data));
};
