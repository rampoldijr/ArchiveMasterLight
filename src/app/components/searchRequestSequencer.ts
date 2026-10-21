// AM-F5 — Request sequencer for Global Search concurrency and race protection.
// Enforces monotonic request ordering, discarding stale out-of-order responses,
// preserving loading indicators while newer searches are pending, and guarding
// against unmounted state updates.

export interface SearchSequencerHandlers<TResult, TError = any> {
  onLoadingChange: (loading: boolean) => void;
  onSuccess: (result: TResult) => void;
  onError?: (error: TError) => void;
  onClear?: () => void;
}

export class SearchRequestSequencer<TResult = any, TError = any> {
  private currentRequestId = 0;
  private isMounted = true;
  private handlers: SearchSequencerHandlers<TResult, TError>;

  constructor(handlers: SearchSequencerHandlers<TResult, TError>) {
    this.handlers = handlers;
  }

  public get activeRequestId(): number {
    return this.currentRequestId;
  }

  public get mounted(): boolean {
    return this.isMounted;
  }

  public execute(searchFn: () => Promise<TResult>): { requestId: number; promise: Promise<void> } {
    if (!this.isMounted) {
      return { requestId: -1, promise: Promise.resolve() };
    }
    const reqId = ++this.currentRequestId;
    this.handlers.onLoadingChange(true);

    const promise = (async () => {
      try {
        const result = await searchFn();
        if (!this.isMounted || reqId !== this.currentRequestId) {
          return;
        }
        this.handlers.onLoadingChange(false);
        this.handlers.onSuccess(result);
      } catch (err) {
        if (!this.isMounted || reqId !== this.currentRequestId) {
          return;
        }
        this.handlers.onLoadingChange(false);
        if (this.handlers.onError) {
          this.handlers.onError(err as TError);
        }
      }
    })();

    return { requestId: reqId, promise };
  }

  public clear(): void {
    if (!this.isMounted) return;
    this.currentRequestId++;
    this.handlers.onLoadingChange(false);
    if (this.handlers.onClear) {
      this.handlers.onClear();
    }
  }

  public unmount(): void {
    this.isMounted = false;
    this.currentRequestId++;
  }
}
