import { AppError } from '../../services/http';
import {
  LOCATION_PRIVACY_COPY,
  LocationPreciseView,
  LocationPublicView,
  LocationSnapshot,
  hasPreciseCoordinates,
  locationReady,
  locationSourceLabel,
  presentLocation,
} from '../../services/locations';
import {
  captureChooseLocation,
  captureCurrentLocation,
  openPreciseLocation,
} from '../../utils/location-capture';

type ViewerRole = 'owner' | 'activityOwner' | 'member';

function viewerFlags(role: ViewerRole) {
  return {
    isOwner: role === 'owner',
    isActivityOwner: role === 'activityOwner',
    canViewSubmission: true,
  };
}

function errorText(error: unknown): string {
  return error instanceof AppError ? error.message : '获取位置失败，请重试';
}

Component({
  properties: {
    /** Activity rule: show picker only when location is enabled. */
    enabled: { type: Boolean, value: true },
    required: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    /** Who is viewing the captured snapshot for desensitization preview. */
    viewerRole: { type: String, value: 'owner' },
  },

  data: {
    privacyCopy: LOCATION_PRIVACY_COPY,
    busy: false,
    busyAction: '' as '' | 'choose' | 'current',
    error: '',
    rejected: false,
    snapshot: null as LocationSnapshot | null,
    view: null as LocationPublicView | LocationPreciseView | null,
    precise: false,
    sourceLabel: '',
    ready: true,
  },

  observers: {
    'enabled, required, viewerRole'() {
      this.refreshView();
      this.emitChange();
    },
  },

  lifetimes: {
    attached() {
      this.refreshView();
      this.emitChange();
    },
  },

  methods: {
    refreshView() {
      const snapshot = this.data.snapshot;
      if (!snapshot) {
        this.setData({
          view: null,
          precise: false,
          sourceLabel: '',
          ready: locationReady({
            enabled: this.properties.enabled,
            required: this.properties.required,
            snapshot: null,
          }),
        });
        return;
      }
      const role = (this.properties.viewerRole || 'owner') as ViewerRole;
      try {
        const view = presentLocation(snapshot, viewerFlags(role));
        const precise = hasPreciseCoordinates(view);
        this.setData({
          view,
          precise,
          sourceLabel: locationSourceLabel(snapshot.source),
          ready: locationReady({
            enabled: this.properties.enabled,
            required: this.properties.required,
            snapshot,
          }),
          error: '',
        });
      } catch (error) {
        this.setData({
          view: null,
          precise: false,
          ready: false,
          error: errorText(error),
        });
      }
    },

    emitChange() {
      const snapshot = this.data.snapshot;
      const ready = locationReady({
        enabled: this.properties.enabled,
        required: this.properties.required,
        snapshot,
      });
      this.setData({ ready });
      this.triggerEvent('change', {
        ready,
        rejected: this.data.rejected,
        snapshot,
        view: this.data.view,
        precise: this.data.precise,
        // No write API until M4-BE-01 — payload for draft/local only.
        pendingApi: true,
      });
    },

    async onChoose() {
      if (this.properties.disabled || this.data.busy || !this.properties.enabled) return;
      this.setData({ busy: true, busyAction: 'choose', error: '' });
      try {
        const snapshot = await captureChooseLocation();
        this.setData({ snapshot, rejected: false });
        this.refreshView();
        this.emitChange();
      } catch (error) {
        const code = error instanceof AppError ? error.code : '';
        if (code === 'LOCATION_CANCELED') {
          this.setData({ error: '' });
          return;
        }
        if (code === 'LOCATION_AUTH_DENIED' && !this.properties.required) {
          this.setData({ rejected: true, error: errorText(error) });
          this.emitChange();
          return;
        }
        this.setData({ error: errorText(error) });
        this.emitChange();
      } finally {
        this.setData({ busy: false, busyAction: '' });
      }
    },

    async onCurrent() {
      if (this.properties.disabled || this.data.busy || !this.properties.enabled) return;
      this.setData({ busy: true, busyAction: 'current', error: '' });
      try {
        const snapshot = await captureCurrentLocation();
        this.setData({ snapshot, rejected: false });
        this.refreshView();
        this.emitChange();
      } catch (error) {
        const code = error instanceof AppError ? error.code : '';
        if (code === 'LOCATION_CANCELED') {
          this.setData({ error: '' });
          return;
        }
        if (code === 'LOCATION_AUTH_DENIED' && !this.properties.required) {
          this.setData({ rejected: true, error: errorText(error) });
          this.emitChange();
          return;
        }
        this.setData({ error: errorText(error) });
        this.emitChange();
      } finally {
        this.setData({ busy: false, busyAction: '' });
      }
    },

    onSkip() {
      if (this.properties.disabled || this.properties.required || !this.properties.enabled) return;
      this.setData({ snapshot: null, rejected: true, error: '', view: null, precise: false });
      this.refreshView();
      this.emitChange();
    },

    onClear() {
      if (this.properties.disabled) return;
      this.setData({ snapshot: null, rejected: false, error: '', view: null, precise: false });
      this.refreshView();
      this.emitChange();
    },

    onOpenMap() {
      const view = this.data.view;
      if (!view || !hasPreciseCoordinates(view)) return;
      openPreciseLocation(view);
    },
  },
});
