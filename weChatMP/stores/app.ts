import { createStore } from './create-store';

interface AppState {
  isOnline: boolean;
  isBootstrapped: boolean;
}

const store = createStore<AppState>({
  isOnline: true,
  isBootstrapped: false,
});

export const appStore = {
  ...store,
  setNetworkStatus(isOnline: boolean): void {
    store.setState({ isOnline });
  },
  finishBootstrap(): void {
    store.setState({ isBootstrapped: true });
  },
};

