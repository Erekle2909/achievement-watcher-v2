'use strict';

// Keep large cached libraries interactive while their tiles are entering the DOM.
module.exports = function renderQueue(paint, { frame = requestAnimationFrame, now = () => performance.now() } = {}) {
  let items = [], index = 0, painting = null;
  const flush = () => {
    if (painting) return painting;
    painting = new Promise((resolve, reject) => {
      const step = () => {
        try {
          const start = now();
          while (index < items.length) {
            paint(items[index++]);
            if (now() - start >= 8) break;
          }
          if (index < items.length) return frame(step);
          items = [];
          index = 0;
          painting = null;
          resolve();
        } catch (err) {
          items = [];
          index = 0;
          painting = null;
          reject(err);
        }
      };
      frame(step);
    });
    return painting;
  };
  let failure = null;
  return {
    push(item) {
      if (failure) return;
      items.push(item);
      flush().catch(err => { failure = err; });
    },
    async done() {
      if (painting) await painting;
      if (failure) throw failure;
    },
  };
};
