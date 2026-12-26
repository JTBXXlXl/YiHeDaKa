Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    visible: Boolean,
    placement: { type: String, value: 'bottom' },
    layer: { type: Number, value: 1000 },
  },
  methods: {
    noop() {},
    close() { this.triggerEvent('close'); },
  },
});
