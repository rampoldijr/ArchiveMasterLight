import { defineConfig, type Plugin } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

// Content-Security-Policy injected as a <meta> tag per build mode.
// - Dev  : allows inline module scripts (Vite React refresh preamble) and the
//          HMR WebSocket. NO unsafe-eval. Valid for http://localhost:5173.
// - Build: strict production policy. NO unsafe-inline scripts, NO unsafe-eval.
//          Inline styles are still required by Radix UI inline style attributes.
// Both allow fonts.googleapis.com / fonts.gstatic.com because the app loads
// Inter + JetBrains Mono from Google Fonts at runtime (src/styles/fonts.css).
const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' media:",
  "frame-src 'self' media:",
  "connect-src 'self' ws://localhost:5173 http://localhost:5173",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ')

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' media:",
  "frame-src 'self' media:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ')

function cspMetaTag(csp: string) {
  return {
    tag: 'meta',
    attrs: { 'http-equiv': 'Content-Security-Policy', content: csp },
    injectTo: 'head-prepend',
  } as const
}

function cspPlugin(mode: 'serve' | 'build'): Plugin {
  const csp = mode === 'build' ? PROD_CSP : DEV_CSP
  return {
    name: `html-csp-${mode}`,
    apply: mode,
    transformIndexHtml() {
      return {
        html: '',
        tags: [cspMetaTag(csp)],
      }
    },
  }
}

function figmaAssetResolver() {
  return {
    name: 'figma-asset-resolver',
    resolveId(id) {
      if (id.startsWith('figma:asset/')) {
        const filename = id.replace('figma:asset/', '')
        return path.resolve(__dirname, 'src/assets', filename)
      }
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [
    figmaAssetResolver(),
    cspPlugin('serve'),
    cspPlugin('build'),
    // The React and Tailwind plugins are both required for Make, even if
    // Tailwind is not being actively used – do not remove them
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      // Alias @ to the src directory
      '@': path.resolve(__dirname, './src'),
    },
  },

  // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
  assetsInclude: ['**/*.svg', '**/*.csv'],
  build: {
    rollupOptions: {
      external: ['sharp', 'pdfkit', 'exifr', 'node:crypto'],
    },
  },
})
