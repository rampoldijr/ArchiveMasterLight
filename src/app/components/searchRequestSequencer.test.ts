import { describe, expect, it } from "vitest";
import { SearchRequestSequencer } from "./searchRequestSequencer";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: any) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Global Search — Request Sequencing & Concurrency Race Protection (F5 Behavioral)", () => {
  it("Scenario 1: Start query A, then query B; resolve B first and A second. Only B's results remain visible.", async () => {
    let loadingState = false;
    let displayedResults: any[] = [];

    const sequencer = new SearchRequestSequencer<{ ok: boolean; results: any[] }>({
      onLoadingChange: (loading) => {
        loadingState = loading;
      },
      onSuccess: (res) => {
        displayedResults = res.results;
      },
    });

    const queryADeferred = createDeferred<{ ok: boolean; results: any[] }>();
    const queryBDeferred = createDeferred<{ ok: boolean; results: any[] }>();

    // 1. Start Query A
    const reqA = sequencer.execute(() => queryADeferred.promise);
    expect(reqA.requestId).toBe(1);
    expect(loadingState).toBe(true);

    // 2. Start Query B (user typed another character before A finished)
    const reqB = sequencer.execute(() => queryBDeferred.promise);
    expect(reqB.requestId).toBe(2);
    expect(loadingState).toBe(true);

    // 3. Resolve B first
    queryBDeferred.resolve({ ok: true, results: [{ name: "photo_japan.jpg" }] });
    await reqB.promise;

    expect(displayedResults).toEqual([{ name: "photo_japan.jpg" }]);
    expect(loadingState).toBe(false);

    // 4. Resolve A second (slower out-of-order response)
    queryADeferred.resolve({ ok: true, results: [{ name: "photo_italy.jpg" }] });
    await reqA.promise;

    // A's response MUST have been discarded because its requestId was 1 (< 2)
    expect(displayedResults).toEqual([{ name: "photo_japan.jpg" }]);
    expect(loadingState).toBe(false);
  });

  it("Scenario 2: Start a search and clear filters before it resolves. The stale response must not repopulate results.", async () => {
    let loadingState = false;
    let displayedResults: any[] = [{ name: "initial.jpg" }];

    const sequencer = new SearchRequestSequencer<{ ok: boolean; results: any[] }>({
      onLoadingChange: (loading) => {
        loadingState = loading;
      },
      onSuccess: (res) => {
        displayedResults = res.results;
      },
      onClear: () => {
        displayedResults = [];
      },
    });

    const queryDeferred = createDeferred<{ ok: boolean; results: any[] }>();

    // 1. Start search
    const req = sequencer.execute(() => queryDeferred.promise);
    expect(loadingState).toBe(true);

    // 2. Clear filters before search resolves
    sequencer.clear();
    expect(loadingState).toBe(false);
    expect(displayedResults).toEqual([]);

    // 3. Pending search completes later
    queryDeferred.resolve({ ok: true, results: [{ name: "stale_result.jpg" }] });
    await req.promise;

    // Results must remain cleared
    expect(displayedResults).toEqual([]);
    expect(loadingState).toBe(false);
  });

  it("Scenario 3: Start two searches and verify that the older request cannot incorrectly clear the newer request's loading state.", async () => {
    const loadingChanges: boolean[] = [];

    const sequencer = new SearchRequestSequencer<{ ok: boolean; results: any[] }>({
      onLoadingChange: (loading) => {
        loadingChanges.push(loading);
      },
      onSuccess: () => {},
    });

    const queryADeferred = createDeferred<{ ok: boolean; results: any[] }>();
    const queryBDeferred = createDeferred<{ ok: boolean; results: any[] }>();

    // 1. Start Search A
    const reqA = sequencer.execute(() => queryADeferred.promise);
    expect(loadingChanges).toEqual([true]);

    // 2. Start Search B
    const reqB = sequencer.execute(() => queryBDeferred.promise);
    expect(loadingChanges).toEqual([true, true]);

    // 3. Resolve older Search A first
    queryADeferred.resolve({ ok: true, results: [{ name: "a.jpg" }] });
    await reqA.promise;

    // Crucial: Older request A MUST NOT call onLoadingChange(false) because B is still in flight!
    expect(loadingChanges).toEqual([true, true]);

    // 4. Now resolve newer Search B
    queryBDeferred.resolve({ ok: true, results: [{ name: "b.jpg" }] });
    await reqB.promise;

    // Newer request B properly clears loading
    expect(loadingChanges).toEqual([true, true, false]);
  });

  it("Scenario 4: Reject a superseded request and verify that it cannot overwrite the current request's results or error state.", async () => {
    let loadingState = false;
    let errorReported: any = null;
    let displayedResults: any[] = [];

    const sequencer = new SearchRequestSequencer<{ ok: boolean; results: any[] }>({
      onLoadingChange: (loading) => {
        loadingState = loading;
      },
      onSuccess: (res) => {
        displayedResults = res.results;
      },
      onError: (err) => {
        errorReported = err;
      },
    });

    const queryADeferred = createDeferred<{ ok: boolean; results: any[] }>();
    const queryBDeferred = createDeferred<{ ok: boolean; results: any[] }>();

    // Start A, then B
    const reqA = sequencer.execute(() => queryADeferred.promise);
    const reqB = sequencer.execute(() => queryBDeferred.promise);

    // Reject superseded request A (simulating network or disk error on aborted search)
    queryADeferred.reject(new Error("Superseded query IPC failure"));
    await reqA.promise;

    // Superseded error MUST NOT be reported or affect loading state
    expect(errorReported).toBeNull();
    expect(loadingState).toBe(true);

    // Now resolve current request B
    queryBDeferred.resolve({ ok: true, results: [{ name: "valid_b.jpg" }] });
    await reqB.promise;

    expect(displayedResults).toEqual([{ name: "valid_b.jpg" }]);
    expect(errorReported).toBeNull();
    expect(loadingState).toBe(false);
  });

  it("Scenario 5: Unmount while a request is pending and verify that the component does not apply stale state updates.", async () => {
    let loadingState = false;
    let successCalled = false;
    let errorCalled = false;

    const sequencer = new SearchRequestSequencer<{ ok: boolean; results: any[] }>({
      onLoadingChange: (loading) => {
        loadingState = loading;
      },
      onSuccess: () => {
        successCalled = true;
      },
      onError: () => {
        errorCalled = true;
      },
    });

    const queryDeferred = createDeferred<{ ok: boolean; results: any[] }>();

    // Start search
    const req = sequencer.execute(() => queryDeferred.promise);
    expect(loadingState).toBe(true);

    // Component unmounts (e.g. user navigated to another tab/page)
    sequencer.unmount();
    expect(sequencer.mounted).toBe(false);

    // Pending request settles after unmount
    queryDeferred.resolve({ ok: true, results: [{ name: "after_unmount.jpg" }] });
    await req.promise;

    // Guard ensures no state updates fire after unmount
    expect(successCalled).toBe(false);
    expect(errorCalled).toBe(false);
  });
});
