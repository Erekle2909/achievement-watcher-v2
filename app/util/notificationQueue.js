'use strict';

// Presentation completes when the preset dismisses the notification. Loading a
// missing schema or icon can fail before a preset ever receives that request.
module.exports = function notificationQueue(present, onError) {
  const pending = [];
  let busy = false;
  async function next() {
    if (busy) return;
    busy = true;
    while (pending.length) {
      const request = pending.shift();
      try {
        await present(request);
        return;
      } catch (err) {
        onError(err);
      }
    }
    busy = false;
  }
  return {
    get busy() { return busy; },
    push(request) { pending.push(request); return next(); },
    dismiss() { busy = false; return next(); },
  };
};
