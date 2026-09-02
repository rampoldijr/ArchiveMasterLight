const path = require('path');

const PROTECTED_CATALOG_FILES = new Set([
  '.archive-state.json',
  'labels.pdf',
]);

function isCatalogInfrastructureName(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return true;
  if (PROTECTED_CATALOG_FILES.has(n)) return true;
  if (n.startsWith('build-report') && n.endsWith('.json')) return true;
  // 14.8: verification reports are protected artifacts (dynamic name)
  if (n.startsWith('verification - ') && n.endsWith('.json')) return true;
  if (n.endsWith('.archive')) return true;
  if (n === 'catalog.html') return true;
  if (n.startsWith('catalog ') && n.endsWith('.html')) return true;
  if (n.endsWith(' - catalog.html')) return true;
  if (n.endsWith('catalog master.html')) return true;
  return false;
}

function safeResolve(root, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) return null;
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.split('/').some((part) => part === '..')) return null;
  const rootAbs = path.resolve(root);
  const target = path.resolve(rootAbs, ...normalized.split('/').filter(Boolean));
  const relative = path.relative(rootAbs, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return target;
}

function isProtectedCatalogPath(root, relativePath) {
  const target = safeResolve(root, relativePath);
  if (!target) return true;
  const name = path.basename(target).toLowerCase();
  return isCatalogInfrastructureName(name);
}

module.exports = { PROTECTED_CATALOG_FILES, safeResolve, isProtectedCatalogPath, isCatalogInfrastructureName };