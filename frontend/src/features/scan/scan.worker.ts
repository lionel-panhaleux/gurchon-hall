import { createScanHandler, type ScanRequest } from "./scanProtocol";

/** Hors du fil principal : la lecture d'une carte prend plusieurs secondes. */
const handle = createScanHandler();

self.addEventListener("message", (event: MessageEvent<ScanRequest>) => {
  void handle(event.data).then((response) => self.postMessage(response));
});
