/** Preload exposure: `window.maginalia.shelfCapture`. Forwards only the contract's fields. */
import { SHELF_CAPTURE_ADD_CHANNEL, type ShelfCaptureRequest, type ShelfCaptureResult } from "./ipc-contract";

export interface ShelfCapturePreloadApi {
  add(request: ShelfCaptureRequest): Promise<ShelfCaptureResult>;
}

export type ShelfCaptureInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createShelfCapturePreloadApi(invoke: ShelfCaptureInvoke): ShelfCapturePreloadApi {
  return {
    add: (request) => invoke(SHELF_CAPTURE_ADD_CHANNEL, {
      quote: request.quote,
      ...(request.url === undefined ? {} : { url: request.url }),
      ...(request.title === undefined ? {} : { title: request.title }),
      ...(request.authors === undefined ? {} : { authors: [...request.authors] }),
      ...(request.comment === undefined ? {} : { comment: request.comment })
    }) as Promise<ShelfCaptureResult>
  };
}
