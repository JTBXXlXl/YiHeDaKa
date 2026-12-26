interface IAppOption {
  globalData: {
    bootstrapped: boolean;
    /** automator 注入 storage 后同步 authStore */
    applyInjectedSession: null | (() => void);
  };
}

type Nullable<T> = T | null;

