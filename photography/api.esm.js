// ============================================================================
//  Photo data layer.
//
//  Loads collections.json and every collection's manifest.json up front (they are small), and
//  caches them with the Cache API using stale-while-revalidate: repeat visits render instantly from
//  the cached copies while fresh copies are fetched in the background. If anything changed, the
//  `onUpdate` callback passed to `loadPhotoData` fires with the new data.
// ============================================================================

// Where photos and other media are served from.
export const DATA_ROOT = "https://data.jaday.io/photos";

// Where JSON is fetched from. This follows the collections.json preload link in index.html so
// the preloaded response is reused (and so the local dev server can point it at its proxy).
const JSON_ROOT = (() => {
    const preload = document.getElementById('collections-preload');
    return preload ? new URL('.', preload.href).href.replace(/\/$/, '') : DATA_ROOT;
})();

const JSON_CACHE = 'photography-json-v1';

// Returns the parsed JSON at `url`. A cached copy is returned immediately when there is one, and
// `revalidations` receives a promise resolving to the fresh JSON (or null if unchanged).
async function fetchJSON(url, revalidations) {
    let cache = null;
    try { cache = await caches.open(JSON_CACHE); } catch { /* Cache API unavailable */ }

    const fetchAndStore = async (init) => {
        const response = await fetch(url, init);
        if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
        const text = await response.text();
        cache?.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } })).catch(() => {});
        return text;
    };

    const cached = await cache?.match(url).then(r => r?.text()).catch(() => null);
    if (cached == null) {
        return JSON.parse(await fetchAndStore());
    }

    // Revalidate against the server (cheap 304s via ETag), bypassing heuristic HTTP caching.
    revalidations.push(fetchAndStore({ cache: 'no-cache' })
        .then(fresh => fresh === cached ? null : JSON.parse(fresh))
        .catch(() => null));
    return JSON.parse(cached);
}

// Loads all photo data. Returns a PhotoData whose `manifests` are promises resolving in parallel;
// `ready` resolves once every manifest is loaded. If a background revalidation finds changed data,
// `onUpdate()` is called once all revalidations settle, so callers can reload and re-render.
export async function loadPhotoData({ onUpdate } = {}) {
    const revalidations = [];
    const collections = await fetchJSON(`${JSON_ROOT}/collections.json`, revalidations);

    const galleries = collections.map((collection, index) => {
        const gallery = new Gallery(collection, index);
        gallery.loaded = fetchJSON(`${JSON_ROOT}/${collection.path}/manifest.json`, revalidations)
            .then(manifest => { gallery.setEntries(manifest); return gallery; });
        return gallery;
    });

    const ready = Promise.all(galleries.map(g => g.loaded));
    ready.then(() => Promise.all(revalidations)).then(results => {
        if (onUpdate && results.some(r => r !== null)) onUpdate();
    });

    return new PhotoData(galleries, ready);
}

export class PhotoData {
    constructor(galleries, ready) {
        this.galleries = galleries;
        this.ready = ready.then(() => this);
    }

    galleryByPath(path) {
        return this.galleries.find(g => g.path === path);
    }

    // Returns [{ tag, count }] for every tag in use, most-used first. Requires `ready`.
    tags() {
        const counts = new Map();
        for (const entry of this.allEntries()) {
            for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
        return [...counts].map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    }

    // Returns every entry with the given tag, in gallery order. Requires `ready`.
    entriesWithTag(tag) {
        return this.allEntries().filter(entry => entry.tags.includes(tag));
    }

    allEntries() {
        return this.galleries.flatMap(g => g.entries);
    }
}

// A collection from collections.json, plus its entries once its manifest.json has loaded.
export class Gallery {
    constructor(collection, index) {
        this.title = collection.title;
        this.subtitle = collection.subtitle;
        this.path = collection.path;
        this.index = index;
        this.entries = null;
    }

    setEntries(manifest) {
        if (!Array.isArray(manifest)) {
            throw new Error(`Invalid manifest.json for ${this.path}`);
        }
        const root = `${DATA_ROOT}/${this.path}`;
        this.entries = manifest.map(data => new ManifestEntry(data, root, this));
    }
}

// A photo or video from a manifest.json, with all paths resolved to URLs.
export class ManifestEntry {
    constructor(data, root, gallery) {
        Object.assign(this, data);
        this.gallery = gallery;

        this.small_thumbnail = `${root}/${this.small_thumbnail}`;
        this.large_thumbnail = `${root}/${this.large_thumbnail}`;
        this.extras = (this.extras ?? []).map(extra => `${root}/${extra}`);
        this.tags = (this.tags ?? []).map(tag => String(tag).trim().toLowerCase()).filter(Boolean);
        this.caption ??= '';

        if (Object.hasOwn(this, 'image')) {
            this.image = `${root}/${this.image}`;
            this.type = 'image';
        } else if (Object.hasOwn(this, 'video')) {
            this.video = `${root}/${this.video}`;
            this.type = 'video';
        }
    }

    get aspect() {
        return this.width / this.height;
    }

    // Thumbnail srcset. Small thumbnails are 512px on the long edge and large ones are 1024px.
    get thumbnailSrcset() {
        const scale = (longEdge) => Math.round(this.width * Math.min(1, longEdge / Math.max(this.width, this.height)));
        return `${this.small_thumbnail} ${scale(512)}w, ${this.large_thumbnail} ${scale(1024)}w`;
    }

    // Full-size srcset for the lightbox, so small screens get the large thumbnail.
    get imageSrcset() {
        const large = Math.round(this.width * Math.min(1, 1024 / Math.max(this.width, this.height)));
        return `${this.large_thumbnail} ${large}w, ${this.image} ${this.width}w`;
    }
}
