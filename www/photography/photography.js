import { loadPhotoData } from './api.esm.js';
import { PhotoGrid, createGallerySection, captionHTML } from './dom.esm.js';

import PhotoSwipeLightbox from './photoswipe/photoswipe-lightbox.esm.js';
import PhotoSwipeDynamicCaption from './photoswipe/photoswipe-dynamic-caption-plugin.esm.js';
import PhotoSwipeVideoPlugin from './photoswipe/photoswipe-video-plugin.esm.js';

// ============================================================================
//  App state.
//
//  Routes (location.hash):
//    #                  all galleries
//    #<gallery path>    all galleries, scrolled to that gallery
//    #tag/<tag>         every photo with that tag
// ============================================================================

const main = document.getElementById('galleries');
const tocGalleries = document.getElementById('toc-galleries');
const tocTags = document.getElementById('toc-tags');
const tocTagsHeading = document.getElementById('toc-tags-heading');
const footer = document.getElementById('footer-element');

const saveData = navigator.connection?.saveData === true;

const app = {
    data: null,
    view: null,        // { kind: 'all' | 'tag', tag?, grids: PhotoGrid[], items: [], done: Promise }
    renderToken: 0,    // Incremented on each render so stale async renders bail out.
};

// ============================================================================
//  Lightbox.
// ============================================================================

const lightbox = new PhotoSwipeLightbox({
    pswpModule: () => import('./photoswipe/photoswipe.esm.js'),
    paddingFn: () => ({ top: 8, bottom: 8, left: 8, right: 8 }),
});

// Show the grid thumbnail that's already decoded as the placeholder while the full image loads.
lightbox.addFilter('itemData', (itemData) => {
    const img = itemData.element?.querySelector('img');
    if (img?.currentSrc) itemData.msrc = img.currentSrc;
    return itemData;
});

new PhotoSwipeDynamicCaption(lightbox, {
    type: 'auto',
    captionContent: (slide) => captionHTML(slide.data.entry),
});
new PhotoSwipeVideoPlugin(lightbox, {});
lightbox.init();

// Tag chips in captions close the lightbox; the link then navigates to the tag view (or, if it's
// the tag already being viewed, leaves the grid showing).
document.addEventListener('click', (e) => {
    if (e.target.closest('.pswp .tag-chip')) lightbox.pswp?.close();
});

function lightboxItem(entry, tile) {
    const common = { width: entry.width, height: entry.height, alt: entry.name, element: tile, entry };
    if (entry.type === 'video') {
        return { ...common, type: 'video', videoSrc: entry.video };
    }
    return { ...common, src: entry.image, srcset: entry.imageSrcset };
}

main.addEventListener('click', (e) => {
    const tile = e.target.closest('.tile');
    if (!tile || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    lightbox.loadAndOpen(Number(tile.dataset.index), app.view.items);
});

// Warm the full-size image when the pointer rests on a tile, so the lightbox opens sharp.
let hoverTimer = 0;
main.addEventListener('pointerover', (e) => {
    const tile = e.target.closest('.tile');
    clearTimeout(hoverTimer);
    if (!tile || saveData) return;
    hoverTimer = setTimeout(() => preloadFullImage(app.view.items[tile.dataset.index]), 80);
});
main.addEventListener('pointerdown', (e) => {
    const tile = e.target.closest('.tile');
    if (tile) preloadFullImage(app.view.items[tile.dataset.index]);
});

const preloaded = new Set();
function preloadFullImage(item) {
    if (!item?.srcset || preloaded.has(item)) return;
    preloaded.add(item);
    // Match the candidate PhotoSwipe will pick: the image fitted to the viewport.
    const scale = Math.min(1, (innerWidth - 16) / item.width, (innerHeight - 16) / item.height);
    const img = new Image();
    img.sizes = `${Math.ceil(item.width * scale)}px`;
    img.srcset = item.srcset;
    img.src = item.src;
}

// ============================================================================
//  Rendering.
// ============================================================================

function contentWidth() {
    const style = getComputedStyle(main);
    return Math.floor(main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
}

function newView(kind, extra = {}) {
    app.renderToken++;
    spyPath = null;
    nav.classList.remove('show-title');
    lookahead.disconnect();
    main.replaceChildren();
    footer.hidden = true;
    return { kind, grids: [], items: [], ...extra, token: app.renderToken };
}

function addGrid(view, grid, container) {
    container.append(grid.element);
    grid.layout(contentWidth());
    view.grids.push(grid);
    grid.tiles.forEach((tile, i) => view.items.push(lightboxItem(grid.entries[i], tile)));
    if (!saveData) grid.tiles.forEach(tile => lookahead.observe(tile));
}

// Renders every gallery in order. Each gallery appears as soon as it and all galleries above it
// have loaded, so nothing above the viewport shifts.
function renderAll() {
    const view = newView('all');
    app.view = view;
    view.done = (async () => {
        let eager = 8;
        for (const gallery of app.data.galleries) {
            await gallery.loaded;
            if (view.token !== app.renderToken) return;
            const section = createGallerySection(gallery);
            main.append(section);
            const grid = new PhotoGrid(gallery.entries, { firstIndex: view.items.length, eager });
            eager = Math.max(0, eager - gallery.entries.length);
            addGrid(view, grid, section);
            scheduleCurrentGallery();
        }
        footer.hidden = false;
    })();
    return view;
}

function renderTag(tag) {
    const view = newView('tag', { tag });
    app.view = view;
    view.done = (async () => {
        await app.data.ready;
        if (view.token !== app.renderToken) return;
        const entries = app.data.entriesWithTag(tag);

        const section = document.createElement('section');
        section.className = 'gallery tag-view';
        const header = document.createElement('header');
        header.className = 'gallery-header';
        const title = document.createElement('h2');
        title.className = 'collection-header';
        title.textContent = `#${tag}`;
        const subtitle = document.createElement('h3');
        subtitle.className = 'collection-subheader';
        subtitle.textContent = entries.length === 1 ? '1 photo' : `${entries.length} photos`;
        const back = document.createElement('a');
        back.className = 'tag-view-back';
        back.href = '#';
        back.textContent = 'All galleries';
        header.append(title, subtitle, back);
        section.append(header);
        main.append(section);

        addGrid(view, new PhotoGrid(entries, { showGallery: true, eager: 8 }), section);
        footer.hidden = false;
        scrollTo(0, 0);
        setActiveToc({ tag });
        scheduleCurrentGallery();
    })();
    setActiveToc({ tag });
    return view;
}

// Relayout on width changes, keeping the content at the top of the viewport in place.
let resizeFrame = 0;
new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
        if (!app.view) return;
        const width = contentWidth();
        if (app.view.grids.every(g => g.width === width)) return;
        const anchor = scrollAnchor();
        app.view.grids.forEach(grid => grid.layout(width));
        restoreScrollAnchor(anchor);
    });
}).observe(main);

function scrollAnchor() {
    const section = [...main.children].find(s => s.offsetTop + s.offsetHeight > scrollY);
    if (!section) return null;
    return { section, ratio: (scrollY - section.offsetTop) / section.offsetHeight };
}

function restoreScrollAnchor(anchor) {
    if (anchor?.section.isConnected) {
        scrollTo(0, anchor.section.offsetTop + anchor.ratio * anchor.section.offsetHeight);
    }
}

// ============================================================================
//  Prefetching.
//
//  Native lazy loading only looks ~1-2 viewports ahead. Tiles within three viewports below are
//  switched to eager so scrolling rarely catches up with loading thumbnails.
// ============================================================================

const lookahead = new IntersectionObserver((records) => {
    for (const { target, isIntersecting } of records) {
        if (!isIntersecting) continue;
        const img = target.querySelector('img');
        if (img) img.loading = 'eager';
        lookahead.unobserve(target);
    }
}, { rootMargin: '0px 0px 300% 0px' });

// Hovering a gallery in the table of contents warms its first rows.
function prefetchGallery(path) {
    if (saveData) return;
    const section = document.getElementById(path);
    section?.querySelectorAll('.tile img[loading="lazy"]').forEach((img, i) => {
        if (i < 8) img.loading = 'eager';
    });
}

// ============================================================================
//  Table of contents.
// ============================================================================

function renderToc() {
    tocGalleries.replaceChildren(...app.data.galleries.map(gallery => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = `#${gallery.path}`;
        a.dataset.path = gallery.path;
        const title = document.createElement('span');
        title.className = 'toc-title';
        title.innerHTML = gallery.title;
        const subtitle = document.createElement('span');
        subtitle.className = 'toc-subtitle';
        subtitle.innerHTML = gallery.subtitle;
        a.append(title, subtitle);
        a.addEventListener('pointerenter', () => prefetchGallery(gallery.path));
        li.append(a);
        return li;
    }));

    app.data.ready.then(() => {
        const tags = app.data.tags();
        tocTagsHeading.hidden = tags.length === 0;
        tocTags.replaceChildren(...tags.map(({ tag, count }) => {
            const a = document.createElement('a');
            a.className = 'tag-chip';
            a.href = `#tag/${encodeURIComponent(tag)}`;
            a.dataset.tag = tag;
            a.textContent = tag;
            const n = document.createElement('span');
            n.className = 'tag-count';
            n.textContent = count;
            a.append(n);
            return a;
        }));
        if (app.view?.kind === 'tag') setActiveToc({ tag: app.view.tag });
    });
}

// Marks the current gallery or tag in the menu, and shows it in the sticky header.
function setActiveToc({ path = null, tag = null }) {
    for (const a of tocGalleries.querySelectorAll('a')) a.classList.toggle('active', a.dataset.path === path);
    for (const a of tocTags.querySelectorAll('a')) a.classList.toggle('active', a.dataset.tag === tag);

    const gallery = path && app.data?.galleryByPath(path);
    if (gallery) {
        navTitle.innerHTML = gallery.title;
        navSubtitle.innerHTML = gallery.subtitle;
        document.title = `${navTitle.textContent} · Photography`;
    } else if (tag) {
        const count = app.view?.kind === 'tag' ? app.view.items.length : 0;
        navTitle.textContent = `#${tag}`;
        navSubtitle.textContent = count === 0 ? '' : count === 1 ? '1 photo' : `${count} photos`;
        document.title = `#${tag} · Photography`;
    }
}

// Scrollspy: the current gallery is the last one whose top has passed under the header. The
// header shows its name only once the gallery's own heading has scrolled under the bar, so the
// name is never on screen twice.
let spyFrame = 0;
let spyPath = null;
function updateCurrentGallery() {
    spyFrame = 0;
    const line = nav.offsetHeight;
    let current = main.firstElementChild;
    for (const section of main.children) {
        if (section.getBoundingClientRect().top > line + 1) break;
        current = section;
    }

    const heading = current?.querySelector('.collection-header');
    nav.classList.toggle('show-title', !!heading && heading.getBoundingClientRect().bottom <= line);

    if (app.view?.kind !== 'all') return;
    const path = current?.dataset.path ?? null;
    if (path && path !== spyPath) {
        spyPath = path;
        setActiveToc({ path });
    }
}
function scheduleCurrentGallery() {
    spyFrame ||= requestAnimationFrame(updateCurrentGallery);
}
addEventListener('scroll', scheduleCurrentGallery, { passive: true });

// The header button opens a dropdown of galleries and tags.
const nav = document.getElementById('nav');
const navButton = document.getElementById('nav-current');
const navTitle = document.getElementById('nav-title');
const navSubtitle = document.getElementById('nav-subtitle');
const navMenu = document.getElementById('nav-menu');

function setMenuOpen(open) {
    navMenu.hidden = !open;
    navButton.setAttribute('aria-expanded', open);
    if (open) {
        cancelAnimationFrame(spyFrame);
        updateCurrentGallery();
        // Start the list at the current gallery rather than the top.
        const active = navMenu.querySelector('a.active');
        navMenu.scrollTop = active ? active.offsetTop - navMenu.clientHeight / 3 : 0;
        (active ?? navMenu.querySelector('a'))?.focus({ preventScroll: true });
    }
}
navButton.addEventListener('click', () => setMenuOpen(navMenu.hidden));
navMenu.addEventListener('click', (e) => {
    if (e.target.closest('a')) setMenuOpen(false);
});
document.addEventListener('pointerdown', (e) => {
    if (!navMenu.hidden && !navMenu.contains(e.target) && !navButton.contains(e.target)) setMenuOpen(false);
});
addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !navMenu.hidden) {
        setMenuOpen(false);
        navButton.focus();
    }
});

// ============================================================================
//  Routing.
// ============================================================================

function parseRoute() {
    const hash = decodeURIComponent(location.hash.slice(1));
    if (hash.startsWith('tag/')) return { tag: hash.slice(4).toLowerCase() };
    return { path: hash || null };
}

async function route({ restoreScroll = null } = {}) {
    if (lightbox.pswp) lightbox.pswp.close();
    const { tag, path } = parseRoute();

    if (tag) {
        if (app.view?.kind !== 'tag' || app.view.tag !== tag) renderTag(tag);
        return;
    }

    if (app.view?.kind !== 'all') renderAll();
    const view = app.view;

    if (path && app.data.galleryByPath(path)) {
        // Wait for this gallery and everything above it, then jump straight there.
        const gallery = app.data.galleryByPath(path);
        await Promise.all(app.data.galleries.slice(0, gallery.index + 1).map(g => g.loaded));
        await nextFrame();
        if (view !== app.view) return;
        document.getElementById(path)?.scrollIntoView({ behavior: 'instant', block: 'start' });
        setActiveToc({ path });
    } else if (restoreScroll != null) {
        await view.done;
        if (view === app.view) scrollTo(0, restoreScroll);
    }
}

const nextFrame = () => new Promise(r => requestAnimationFrame(r));

// Remember scroll position across reloads (the page is built async, so the browser can't).
history.scrollRestoration = 'manual';
addEventListener('pagehide', () => {
    try { sessionStorage.setItem('photography-scroll', JSON.stringify({ hash: location.hash, y: scrollY })); } catch {}
});
function savedScroll() {
    try {
        const saved = JSON.parse(sessionStorage.getItem('photography-scroll'));
        return saved?.hash === location.hash ? saved.y : null;
    } catch { return null; }
}

// ============================================================================
//  Startup.
// ============================================================================

async function start() {
    app.data = await loadPhotoData({ onUpdate: refresh });
    renderToc();
    addEventListener('hashchange', () => route());
    await route({ restoreScroll: location.hash ? null : savedScroll() });
}

// Newer data arrived in the background: reload it and re-render in place.
async function refresh() {
    const y = scrollY;
    app.data = await loadPhotoData();
    await app.data.ready;
    renderToc();
    app.view = null;
    await route({ restoreScroll: y });
}

start();
