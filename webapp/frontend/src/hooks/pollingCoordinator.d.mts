export function createPollingCoordinator<T>(): {
  start(): void;
  stop(): void;
  refresh(callbacks: {
    fetch: () => Promise<T>;
    success: (value: T) => void;
    failure: (error: unknown) => void;
    settled: () => void;
  }, options?: { force?: boolean }): Promise<void>;
};
