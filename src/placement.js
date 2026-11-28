(() => {
  'use strict';

  const MIN = 8;
  const MAX_X = 5000;
  const MAX_Y = 15000;
  const GAP = 16;
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

  function snapCoordinate(value, { step, origin = MIN, min = MIN, max = Infinity }) {
    const first = Math.ceil((min - origin) / step - 1e-9);
    const last = Math.floor((max - origin) / step + 1e-9);
    if (first > last) return clamp(value, min, max);
    return Number((origin + clamp(Math.round((value - origin) / step), first, last) * step).toFixed(4));
  }

  function candidates(start, max, step, min = MIN) {
    const values = [start];
    for (let value = start + step; value <= max; value += step) values.push(value);
    for (let value = start - step; value >= min; value -= step) values.push(value);
    // Include the edges even when the drop point does not align with the grid.
    if (!values.includes(min)) values.push(min);
    if (!values.includes(max)) values.push(max);
    return values;
  }

  function findPosition({ origin = {}, viewportWidth, occupied = [], width = 226, height = 100, grid } = {}) {
    width = Math.max(1, finite(width, 226));
    height = Math.max(1, finite(height, 100));
    let right = clamp(finite(viewportWidth, MAX_X + width + MIN) - width - MIN, MIN, MAX_X);
    let bottom = MAX_Y;
    let startX = clamp(finite(origin.x, 24), MIN, right);
    let startY = clamp(finite(origin.y, 24), MIN, bottom);
    let columnStep = Math.max(250, width + GAP);
    let rowStep = Math.max(122, height + GAP);
    if (grid) {
      right = snapCoordinate(right, { step: grid.x, origin: grid.origin, max: right });
      bottom = snapCoordinate(bottom, { step: grid.y, origin: grid.origin, max: bottom });
      startX = snapCoordinate(startX, { step: grid.x, origin: grid.origin, max: right });
      startY = snapCoordinate(startY, { step: grid.y, origin: grid.origin, max: bottom });
      columnStep = Math.ceil(columnStep / grid.x) * grid.x;
      rowStep = Math.ceil(rowStep / grid.y) * grid.y;
    }
    const columns = candidates(startX, right, columnStep);
    const rows = candidates(startY, bottom, rowStep);
    const obstacles = occupied.filter(rect => rect && Number.isFinite(rect.x) && Number.isFinite(rect.y))
      .map(rect => ({
        x: rect.x,
        y: rect.y,
        width: Math.max(1, finite(rect.width, 226)),
        height: Math.max(1, finite(rect.height, 100))
      }));

    for (const y of rows) {
      // A row only needs to test cards whose vertical interval intersects it.
      const rowObstacles = obstacles.filter(rect => y < rect.y + rect.height + GAP && y + height + GAP > rect.y);
      for (const x of columns) {
        if (rowObstacles.every(rect => x >= rect.x + rect.width + GAP || x + width + GAP <= rect.x)) {
          return { x, y };
        }
      }
    }
    throw new RangeError('There is no free space in the sound field for another card.');
  }

  globalThis.SFXPlacement = Object.freeze({ findPosition, snapCoordinate });
})();
