// Fonte única de verdade para classificação por extensão.
// Dados: extensions.json (compartilhado com o renderer via src/engine/extensions.ts).
const path = require('path');
const data = require('./extensions.json');

const CATEGORY_MAP = {};
for (const [key, cat] of Object.entries(data.categories)) {
  for (const ext of cat.extensions) {
    CATEGORY_MAP[ext] = key;
  }
}

function normalizeExtension(ext) {
  if (ext == null) return '';
  return String(ext).trim().toLowerCase().replace(/^\./, '');
}

function getCategoryKey(ext) {
  return CATEGORY_MAP[normalizeExtension(ext)] || 'other';
}

function getCategoryLabel(ext) {
  const key = getCategoryKey(ext);
  return data.categories[key] ? data.categories[key].label : 'Other';
}

// Valor de categoria legado (usado na UI, catálogo e organização por categoria).
function getCategory(ext) {
  const key = getCategoryKey(ext);
  const LABELS = {
    text: 'Documents',
    sheets: 'Sheets',
    presentations: 'Presentations',
    images: 'Photos',
    raw: 'RAW',
    videos: 'Videos',
    audio: 'Audio',
    archives: 'Archives',
    executables: 'Executables',
    other: 'Other',
  };
  return LABELS[key] || 'Other';
}

// Valor de tipo legado (image/video/pdf/sheet/doc/archive/file/audio/executable).
function getFileType(ext) {
  const key = getCategoryKey(ext);
  switch (key) {
    case 'images':
    case 'raw':
      return 'image';
    case 'videos':
      return 'video';
    case 'audio':
      return 'audio';
    case 'sheets':
      return 'sheet';
    case 'presentations':
      return 'doc';
    case 'archives':
      return 'archive';
    case 'executables':
      return 'executable';
    case 'text':
      return normalizeExtension(ext) === 'pdf' ? 'pdf' : 'doc';
    default:
      return 'file';
  }
}

function isImageExtension(ext) {
  const key = getCategoryKey(ext);
  return key === 'images' || key === 'raw';
}

function isKnownExtension(ext) {
  return Object.prototype.hasOwnProperty.call(CATEGORY_MAP, normalizeExtension(ext));
}

function allCategories() {
  return Object.entries(data.categories).map(([key, cat]) => ({
    key,
    label: cat.label,
    extensions: cat.extensions.slice(),
  }));
}

function allExtensions() {
  return Object.keys(CATEGORY_MAP);
}

module.exports = {
  categories: data.categories,
  normalizeExtension,
  getCategoryKey,
  getCategoryLabel,
  getCategory,
  getFileType,
  isImageExtension,
  isKnownExtension,
  allCategories,
  allExtensions,
};
