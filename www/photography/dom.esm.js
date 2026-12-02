import { justify, targetRowHeight } from './layout.esm.js';

// ============================================================================
//  Photo grids.
//
//  A PhotoGrid renders entries as absolutely positioned tiles. Layout is computed from manifest
//  dimensions, so tiles have their final size before images load and the page never shifts.
// ============================================================================

const GAP = 4;

export class PhotoGrid {
    // - entries: ManifestEntry[] to render.
    // - firstIndex: lightbox index of the first entry; tiles carry `data-index` for click handling.
    // - showGallery: include the entry's gallery title in the hover label (used by tag views).
    // - eager: number of leading images to load eagerly (above-the-fold content).
    constructor(entries, { firstIndex = 0, showGallery = false, eager = 0 } = {}) {
        this.entries = entries;
        this.element = document.createElement('div');
        this.element.className = 'photo-grid';
        this.tiles = entries.map((entry, i) => createTile(entry, firstIndex + i, {
            showGallery,
            eager: i < eager,
            highPriority: i < Math.min(eager, 3),
        }));
        this.element.append(...this.tiles);
        this.width = 0;
        this.height = 0;
    }

    // Lays out tiles for the given container width. Returns the grid height.
    layout(width) {
        if (width === this.width) return this.height;
        this.width = width;

        const { boxes, height } = justify(this.entries.map(e => e.aspect), {
            width,
            rowHeight: targetRowHeight(width),
            gap: GAP,
        });

        for (let i = 0; i < this.tiles.length; i++) {
            const { x, y, width: w, height: h } = boxes[i];
            const style = this.tiles[i].style;
            style.transform = `translate(${x}px, ${y}px)`;
            style.width = `${w}px`;
            style.height = `${h}px`;
            const img = this.tiles[i].querySelector('img');
            if (img) img.sizes = `${w}px`;
        }

        this.height = height;
        this.element.style.height = `${height}px`;
        return height;
    }
}

function createTile(entry, index, { showGallery, eager, highPriority }) {
    const a = document.createElement('a');
    a.className = 'tile';
    a.href = entry.type === 'video' ? entry.video : entry.image;
    a.dataset.index = index;

    if (entry.type === 'video') {
        const video = document.createElement('video');
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.preload = 'none';
        video.poster = entry.large_thumbnail;
        video.dataset.src = entry.video;
        video.setAttribute('aria-label', entry.name);
        a.append(video);
        videoObserver.observe(video);
    } else {
        const img = document.createElement('img');
        img.alt = entry.name;
        img.width = entry.width;
        img.height = entry.height;
        img.decoding = 'async';
        img.loading = eager ? 'eager' : 'lazy';
        if (highPriority) img.fetchPriority = 'high';
        img.sizes = '400px';
        img.srcset = entry.thumbnailSrcset;
        img.src = entry.small_thumbnail;
        if (img.complete) {
            a.classList.add('loaded');
        } else {
            img.addEventListener('load', () => a.classList.add('loaded'), { once: true });
        }
        a.append(img);
    }

    const label = document.createElement('span');
    label.className = 'tile-label';
    label.textContent = entry.name;
    if (showGallery) {
        const gallery = document.createElement('span');
        gallery.className = 'tile-gallery';
        gallery.textContent = entry.gallery.title;
        label.append(gallery);
    }
    a.append(label);

    return a;
}

// Videos only load and play while near the viewport.
const videoObserver = new IntersectionObserver((records) => {
    for (const { target: video, isIntersecting } of records) {
        if (isIntersecting) {
            if (!video.src) video.src = video.dataset.src;
            video.play().catch(() => {});
            video.closest('.tile')?.classList.add('loaded');
        } else if (video.src) {
            video.pause();
        }
    }
}, { rootMargin: '400px 0px' });

// ============================================================================
//  Gallery sections.
// ============================================================================

// Creates a <section> for a gallery: header plus a slot for its grid once the manifest loads.
export function createGallerySection(gallery) {
    const section = document.createElement('section');
    section.className = 'gallery';
    section.id = gallery.path;
    section.dataset.path = gallery.path;

    const header = document.createElement('header');
    header.className = 'gallery-header';
    const title = document.createElement('h2');
    title.className = 'collection-header';
    const link = document.createElement('a');
    link.href = `#${gallery.path}`;
    link.innerHTML = gallery.title;
    title.append(link);
    const subtitle = document.createElement('h3');
    subtitle.className = 'collection-subheader';
    subtitle.innerHTML = gallery.subtitle;
    header.append(title, subtitle);

    section.append(header);
    return section;
}

// ============================================================================
//  Captions, shown in the lightbox.
// ============================================================================

const captionCache = new WeakMap();

// Returns the lightbox caption HTML for an entry, including its EXIF block and tags.
export function captionHTML(entry) {
    if (!captionCache.has(entry)) captionCache.set(entry, createCaptionElement(entry).innerHTML);
    return captionCache.get(entry);
}

function createCaptionElement(manifestEntry) {
    const captionWrapper = document.createElement('div');
    captionWrapper.className = 'pswp-caption-content';

    const titleBox = document.createElement('div');
    titleBox.className = 'title-box';

    const header = document.createElement('h2');
    header.className = 'image-name';
    header.innerHTML = manifestEntry.name;

    const location = document.createElement('h3');
    location.className = 'image-location';
    location.innerHTML = manifestEntry.location;

    const datetime = document.createElement('h3');
    datetime.className = 'image-datetime';
    datetime.innerHTML = manifestEntry.datetime;

    titleBox.append(header, location, datetime);

    if (manifestEntry.tags.length > 0) {
        const tags = document.createElement('div');
        tags.className = 'image-tags';
        for (const tag of manifestEntry.tags) {
            const a = document.createElement('a');
            a.className = 'tag-chip';
            a.href = `#tag/${encodeURIComponent(tag)}`;
            a.textContent = tag;
            tags.append(a);
        }
        titleBox.append(tags);
    }

    const subHeader = document.createElement('h3');
    subHeader.className = 'image-caption';

    let resolvedCaption = manifestEntry.caption;

    // Replace markdown-italicized text, like _this_, with emphasis elements.
    resolvedCaption = resolvedCaption.replace(/_([^\[\]]*?)_/g, (_match, content) => {
        return `<em>${content}</em>`;
    });

    // Replace extra photo links, like [link to extra 1](extra_1) with anchor elements.
    resolvedCaption = resolvedCaption.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, text, key) => {
        // Prefer matching an extra if there are any available, otherwise treat this as a normal link.
        const extraUrl = manifestEntry.extras.find(extra => extra.toLowerCase().includes(key.toLowerCase()));
        return `<a href="${extraUrl ?? key}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    });

    subHeader.innerHTML = resolvedCaption;

    captionWrapper.append(titleBox, subHeader, createExifBlockElement(manifestEntry));
    return captionWrapper;
}

// Creates the EXIF block DOM for a given gallery entry, to be used in its caption.
function createExifBlockElement(manifestEntry) {
    const exifDiv = document.createElement('div');
    exifDiv.className = 'exif';
    if (!manifestEntry.exif) return exifDiv;

    const makeSpan = (id, icon, label, value, tooltipText = "") => {
        const span = document.createElement('span');
        span.className = 'exif-row';
        span.id = id;

        const imgIcon = document.createElement('img');
        imgIcon.src = `/assets/svg/exif/${icon}`;
        imgIcon.className = 'exif-icon';

        const text = document.createElement('span');
        text.textContent = `${label} ${value}`;

        if (tooltipText.length > 0) {
            const tooltip = document.createElement('span');
            tooltip.textContent = tooltipText;
            tooltip.className = 'tooltip-text';

            text.appendChild(tooltip);
            text.classList.add('tooltip');
        }

        span.appendChild(imgIcon);
        span.appendChild(text);
        return span;
    };

    const manualLensApertureTooltip = 'This manual lens lacks electronics, meaning the aperture is not captured in EXIF metadata.';

    exifDiv.appendChild(makeSpan('iso', 'equalizer_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', 'ISO', manifestEntry.exif.iso));
    exifDiv.appendChild(makeSpan('shutter', 'shutter_speed_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', '', `${manifestEntry.exif.shutter_speed}s`));
    if (manifestEntry.exif.lens == "Laowa 4mm f/2.8 Fisheye") {
        exifDiv.appendChild(makeSpan('aperture', 'camera_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', 'f/', '?', manualLensApertureTooltip));
        // This lens always erroneously reports 21mm focal length in the EXIF.
        exifDiv.appendChild(makeSpan('focal-length', 'arrows_outward_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', '', '4mm'));
    } else {
        exifDiv.appendChild(makeSpan('aperture', 'camera_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', 'f/', manifestEntry.exif.aperture));
        exifDiv.appendChild(makeSpan('focal-length', 'arrows_outward_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', '', manifestEntry.exif.focal_length));
    }
    exifDiv.appendChild(makeSpan('camera', 'photo_camera_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', '', manifestEntry.exif.camera));
    exifDiv.appendChild(makeSpan('lens', 'circle_24dp_2D2A2A_FILL0_wght400_GRAD0_opsz24.svg', '', manifestEntry.exif.lens));

    return exifDiv;
}
