/* Apply saved themes before first paint: no dark/light or XP flash. */
(function () {
  var root = document.documentElement;
  try {
    var theme = window.localStorage.getItem('primi-theme');
    root.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    var xp = window.localStorage.getItem('primi-xp-theme');
    if (['ocean', 'sunset', 'violet', 'rose', 'gold', 'mint'].indexOf(xp) !== -1) {
      root.setAttribute('data-xp-theme', xp);
    } else {
      root.removeAttribute('data-xp-theme');
    }
  } catch (e) {
    root.setAttribute('data-theme', 'dark');
  }
})();
