/* Browser shims for bundled vendor libraries. */
if (typeof window !== 'undefined') {
  window.global = window.global || window;
  window.process = window.process || {
    env: {}, browser: true, version: '', platform: 'browser',
    nextTick: function (fn) { setTimeout(fn, 0); }
  };
}
