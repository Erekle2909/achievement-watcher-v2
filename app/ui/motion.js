'use strict';
/*
  JS side of the motion system (resources/css/motion.css).
  jQuery's fadeIn/fadeOut run in JS, so CSS media queries cannot slow them down
  or turn them off: align its named speeds with the CSS duration tokens and
  disable them entirely when the OS asks for reduced motion.
*/
(function ($) {
  $.fx.speeds.fast = 120;
  $.fx.speeds._default = 200;
  $.fx.speeds.slow = 300;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const apply = () => {
    $.fx.off = reduce.matches;
  };
  apply();
  if (reduce.addEventListener) reduce.addEventListener('change', apply);

  // div-based buttons made focusable in app.html: Enter/Space acts like a click
  // (game cards have their own handler in app.js)
  $(document).on('keydown', '[role="button"][tabindex]:not(.game-box)', function (e) {
    if (e.target !== this || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    $(this).trigger('click');
  });
})(window.jQuery);
