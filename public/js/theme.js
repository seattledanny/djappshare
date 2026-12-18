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
