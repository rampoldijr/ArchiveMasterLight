const fs = require('fs/promises');
const { thumbnailCacheKey } = require('./thumbnailEstimation.cjs');

function createThumbnailCache() {
  const entries = new Map();
  return {
    async get(filePath, quality) {
      const stat = await fs.stat(filePath);
      const value = entries.get(thumbnailCacheKey(filePath, stat, quality));
      return value ? Buffer.from(value) : null;
    },
    async set(filePath, quality, buffer) {
      const stat = await fs.stat(filePath);
      entries.set(thumbnailCacheKey(filePath, stat, quality), Buffer.from(buffer));
      if (entries.size > 512) entries.delete(entries.keys().next().value);
    },
    clear() { entries.clear(); },
  };
}

module.exports = { createThumbnailCache };
