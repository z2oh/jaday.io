// ============================================================================
//  Justified layout.
//
//  Pure layout math: given each item's aspect ratio, computes rows of items that fill the container
//  width at roughly the target row height. Because manifests carry each photo's dimensions, the
//  whole page can be laid out before a single image has loaded.
// ============================================================================

// Returns { boxes: [{ x, y, width, height }], height } for the given aspect ratios.
//  - width: container width in px.
//  - rowHeight: target row height in px.
//  - gap: space between items in px.
//  - maxRowHeight: rows may grow up to this tall to avoid leaving a lone item on a short row.
export function justify(aspects, { width, rowHeight, gap = 4, maxRowHeight = rowHeight * 1.5 }) {
    const boxes = new Array(aspects.length);
    if (width <= 0) return { boxes: aspects.map(() => ({ x: 0, y: 0, width: 0, height: 0 })), height: 0 };

    let y = 0;
    let rowStart = 0;
    let rowAspect = 0;

    // Height at which items [rowStart, end) exactly fill the width.
    const fillHeight = (end, aspect) => (width - gap * (end - rowStart - 1)) / aspect;

    const placeRow = (end, height, justified) => {
        let x = 0;
        for (let i = rowStart; i < end; i++) {
            const left = Math.round(x);
            x += aspects[i] * height;
            // Snap the last item of a justified row to the right edge to avoid subpixel gaps.
            const right = justified && i === end - 1 ? width : Math.round(x);
            boxes[i] = { x: left, y: Math.round(y), width: right - left, height: Math.round(height) };
            x += gap;
        }
        y += Math.round(height) + gap;
        rowStart = end;
        rowAspect = 0;
    };

    for (let i = 0; i < aspects.length; i++) {
        const withoutHeight = i > rowStart ? fillHeight(i, rowAspect) : Infinity;
        rowAspect += aspects[i];
        const withHeight = fillHeight(i + 1, rowAspect);
        if (withHeight > rowHeight) continue;

        // Adding item i made the row too short. Close the row with or without it, whichever lands
        // closer to the target height (compared as ratios).
        if (withoutHeight <= maxRowHeight && rowHeight / withHeight > withoutHeight / rowHeight) {
            rowAspect -= aspects[i];
            placeRow(i, withoutHeight, true);
            rowAspect = aspects[i];
            // A panorama may fill a row on its own.
            if (fillHeight(i + 1, rowAspect) <= rowHeight) placeRow(i + 1, fillHeight(i + 1, rowAspect), true);
        } else {
            placeRow(i + 1, withHeight, true);
        }
    }

    // The last row is left unjustified at the target height, unless that would overflow.
    if (rowStart < aspects.length) {
        const height = Math.min(rowHeight, fillHeight(aspects.length, rowAspect));
        placeRow(aspects.length, height, false);
    }

    return { boxes, height: Math.max(0, y - gap) };
}

// The target row height for a container of the given width.
export function targetRowHeight(containerWidth) {
    return Math.round(Math.min(400, Math.max(180, containerWidth * 0.32)));
}
