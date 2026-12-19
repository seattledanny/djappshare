// Runs before paint (sync in <head>) so there's no flash. Default = system; a click remembers.
(function () {
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function saved() { try { return localStorage.getItem('theme'); } catch (e) { return null; } }
  function apply() {
    var t = saved();
    if (t !== 'dark' && t !== 'light') t = mq && mq.matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
  }
  apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (!saved()) apply(); });
  window.__theme = {
    toggle: function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', next); } catch (e) {}
      apply();
      return next;
    },
  };
})();

// Final polish (Sloane 12/18), also before paint:
// 1) rain (fun) theme flag: on unless localStorage 'fun' = 'off', so a rain page never flashes paper first.
//    Its font loads only when rain is on.
// 2) intro flag: once per visit (sessionStorage 'djas-intro'), never with reduced motion.
(function () {
  var root = document.documentElement;
  try {
    // Rain is the DEFAULT look (Danny 12/18): on unless the visitor switched it off.
    if (localStorage.getItem('fun') !== 'off') {
      root.setAttribute('data-fun', 'on');
      var l = document.createElement('link'); l.id = 'geistmono'; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;600;700&display=swap';
      l.media = 'print'; l.onload = function () { l.media = 'all'; }; // non-blocking: a slow Google never blanks the page
      document.head.appendChild(l);
    }
  } catch (e) { root.setAttribute('data-fun', 'on'); }
  var rm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seen = false;
  try { seen = sessionStorage.getItem('djas-intro') === '1'; } catch (e) {}
  if (!rm && !seen) root.classList.add('intro-pending');
  // Safety: never leave the page hidden if a script fails or the data is slow. If it fires, count the
  // intro as seen, so a page that never calls intro() hides at most once per visit.
  setTimeout(function () {
    if (!root.classList.contains('intro-pending')) return;
    root.classList.remove('intro-pending');
    try { sessionStorage.setItem('djas-intro', '1'); } catch (e) {}
  }, 1500);
})();
