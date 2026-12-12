export type StoreListener<T> = (state: Readonly<T>) => void;

export interface Store<T extends object> {
  getState(): Readonly<T>;
  setState(patch: Partial<T>): void;
  subscribe(listener: StoreListener<T>): () => void;
}

export function createStore<T extends object>(initialState: T): Store<T> {
  let state = { ...initialState };
  const listeners = new Set<StoreListener<T>>();

  return {
    getState() {
      return state;
    },

    setState(patch) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener(state));
    },

    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}

