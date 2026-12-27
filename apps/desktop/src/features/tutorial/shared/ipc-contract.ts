/** IPC of the practice quotations. The request carries nothing and the answer never carries a path. */
export const ADD_TUTORIAL_QUOTES_CHANNEL = "maginalia:tutorial:add-quotes";

export type AddTutorialQuotesResult =
  /** `conflicts`: records with the same id and other content, left as they are. */
  | { readonly kind: "ready"; readonly added: number; readonly conflicts: number }
  | { readonly kind: "no-shelf" }
  | { readonly kind: "error" };

export interface TutorialPreloadApi {
  addQuotes(): Promise<AddTutorialQuotesResult>;
}

export function createTutorialPreloadApi(invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>): TutorialPreloadApi {
  return { addQuotes: () => invoke(ADD_TUTORIAL_QUOTES_CHANNEL) as Promise<AddTutorialQuotesResult> };
}
