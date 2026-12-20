'use strict';

(() => {
  const $ = (sel, scope = document) => scope.querySelector(sel);
  const $$ = (sel, scope = document) => Array.from(scope.querySelectorAll(sel));
  const root = document.documentElement;
  const header = $('header');
  const bar = $('.bar');
  const menuBtn = $('.menu');
  const drawer = $('#drawer');
  const viewer = $('#viewer');

  /* Header overflow & scroll-padding sync */
  function sizeHeader() {
    if (!bar || !header) return;
    root.classList.remove('compact');
    if (bar.scrollWidth > bar.clientWidth) root.classList.add('compact');
    root.style.setProperty('--head', header.offsetHeight + 'px');
    if (drawer && drawer.open && menuBtn && !menuBtn.offsetWidth) drawer.close();
  }

  if (drawer && drawer.showModal) {
    root.classList.add('enhanced');
    if (menuBtn) {
      menuBtn.addEventListener('click', () => {
        menuBtn.setAttribute('aria-expanded', 'true');
        drawer.showModal();
      });
    }
    drawer.addEventListener('close', () => {
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    });
  }

  /* Dialog close & backdrop dismiss */
  for (const dlg of [drawer, viewer].filter(Boolean)) {
    const closeBtn = dlg.querySelector('.close');
    if (closeBtn) closeBtn.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (event) => {
      if (event.target !== dlg) return;
      const r = dlg.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      ) {
        dlg.close();
      }
    });
  }

  /* Drawer navigation jump */
  if (drawer) {
    $$('a[href^="#"]', drawer).forEach((link) => {
      link.addEventListener('click', (event) => {
        const target = $(link.hash);
        if (!target) return;
        event.preventDefault();
        drawer.close();
        history.pushState(null, '', link.hash);
        target.scrollIntoView();
        const heading = target.querySelector('h2, h3') || target;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      });
    });
  }

  sizeHeader();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(sizeHeader);
  }
  window.addEventListener('resize', sizeHeader);

  /* Active section highlight on scroll */
  const navLinks = $$('.desktop a[href^="#"], .bar > .btn[href^="#"]');
  const sections = $$('main section[id]');
  let scrollQueued = false;

  function updateNavHighlight() {
    scrollQueued = false;
    const active = sections
      .filter((sec) => sec.getBoundingClientRect().top < window.innerHeight * 0.35)
      .pop();
    const id = active ? '#' + active.id : '#atas';
    for (const link of navLinks) {
      if (link.getAttribute('href') === id) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  window.addEventListener(
    'scroll',
    () => {
      if (!scrollQueued) {
        scrollQueued = true;
        requestAnimationFrame(updateNavHighlight);
      }
    },
    { passive: true }
  );
  updateNavHighlight();

  /* Accessible UI Showcase Tabs */
  const tabList = $('[role="tablist"]');
  if (tabList) {
    const tabs = $$('[role="tab"]', tabList);
    const panels = tabs.map((t) => $('#' + t.getAttribute('aria-controls'))).filter(Boolean);

    function activateTab(tab, focusTab = false) {
      tabs.forEach((t, idx) => {
        const selected = t === tab;
        t.setAttribute('aria-selected', String(selected));
        t.tabIndex = selected ? 0 : -1;
        if (panels[idx]) panels[idx].hidden = !selected;
      });
      if (focusTab) tab.focus();
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activateTab(tab, false));
      tab.addEventListener('keydown', (e) => {
        let nextIndex = null;
        if (e.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIndex = 0;
        else if (e.key === 'End') nextIndex = tabs.length - 1;
        if (nextIndex !== null) {
          e.preventDefault();
          activateTab(tabs[nextIndex], true);
        }
      });
    });
  }

  /* Lightbox viewer for UI showcase screenshots */
  if (viewer && viewer.showModal) {
    const viewerImg = $('img', viewer);
    const viewerCaption = $('figcaption', viewer);
    let lastTrigger = null;

    $$('[data-zoom-src]').forEach((trigger) => {
      trigger.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        lastTrigger = trigger;
        viewerImg.src = trigger.dataset.zoomSrc;
        viewerImg.alt = trigger.dataset.zoomAlt || '';
        if (viewerCaption) viewerCaption.textContent = trigger.dataset.zoomCaption || '';
        viewer.showModal();
      });
    });

    viewer.addEventListener('close', () => {
      if (lastTrigger) {
        lastTrigger.focus({ preventScroll: true });
        lastTrigger = null;
      }
    });
  }

  /* Malaysian ISP quick search filter */
  const ispInput = $('#isp-filter');
  const ispTable = $('#isp-table');
  const ispCount = $('#isp-count');
  if (ispInput && ispTable) {
    const rows = $$('tbody tr', ispTable);
    ispInput.addEventListener('input', () => {
      const q = ispInput.value.trim().toLowerCase();
      let shown = 0;
      rows.forEach((row) => {
        const match = !q || row.textContent.toLowerCase().includes(q);
        row.hidden = !match;
        if (match) shown += 1;
      });
      if (ispCount) {
        ispCount.textContent =
          shown === rows.length
            ? `Memaparkan semua ${rows.length} profil ISP Malaysia.`
            : `${shown} daripada ${rows.length} profil sepadan.`;
      }
    });
  }

  /* Copy buttons for commands & email */
  const liveStatus = $('#copy-status');
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  $$('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = $('#' + btn.dataset.copyTarget);
      if (!target) return;
      const value = target.textContent.trim();
      const ok = await copyText(value);
      const original = btn.dataset.label || btn.textContent;
      btn.dataset.label = original;
      btn.textContent = ok ? 'Disalin' : 'Pilih & salin';
      if (liveStatus) {
        liveStatus.textContent = ok
          ? 'Arahan telah disalin ke papan keratan.'
          : 'Tidak dapat menyalin secara automatik. Pilih teks secara manual.';
      }
      setTimeout(() => {
        btn.textContent = original;
      }, 2200);
    });
  });
})();
