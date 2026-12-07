// Mobile menu
const toggle = document.querySelector('.menu-toggle');
if (toggle) {
  toggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Close' : 'Menu';
  });
}

// Lightbox with pinch / wheel / double-tap zoom, swipe and keyboard navigation
const grid = document.querySelector('.grid');
if (grid) {
  const base = new URL('.', import.meta.url);
  const { default: PhotoSwipeLightbox } = await import(new URL('photoswipe-lightbox.esm.min.js', base));
  const lightbox = new PhotoSwipeLightbox({
    gallery: '.grid',
    children: 'a',
    pswpModule: () => import(new URL('photoswipe.esm.min.js', base)),
    bgOpacity: 0.96,
    showHideAnimationType: 'zoom',
    initialZoomLevel: 'fit',
    secondaryZoomLevel: (zoomLevelObject) => Math.max(zoomLevelObject.fit * 2.5, 1),
    maxZoomLevel: 4,
    wheelToZoom: true,
    imageClickAction: 'zoom-or-close',
    tapAction: 'toggle-controls',
    doubleTapAction: 'zoom',
    preload: [1, 2],
    padding: { top: 24, bottom: 24, left: 16, right: 16 },
  });
  // Show the small, already-loaded thumbnail while the big one loads.
  lightbox.addFilter('placeholderSrc', (src, slide) => slide.data.element?.querySelector('img')?.currentSrc || src);
  lightbox.init();

  // Deep links: #photo-3 opens the third photo, so a single photo can be shared.
  lightbox.on('change', () => {
    history.replaceState(null, '', `#photo-${lightbox.pswp.currIndex + 1}`);
  });
  lightbox.on('close', () => history.replaceState(null, '', location.pathname + location.search));
  const m = location.hash.match(/^#photo-(\d+)$/);
  if (m) lightbox.loadAndOpen(Number(m[1]) - 1, { gallery: grid });
}
