// Terms / privacy / cookie pages: apply the visitor's light or dark choice before first paint (this file
// loads in <head>), and wire up the theme button once the page is there. Same setting as the main site.
(() => {
  const root = document.documentElement;
  try {
    root.dataset.theme = localStorage.getItem('ad.theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  } catch {
    root.dataset.theme = 'dark';
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      try { localStorage.setItem('ad.theme', next); } catch {}
    });
  });
})();
