import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['src/player.mjs'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  loader: { '.html': 'text', '.css': 'text' },
  charset: 'utf8',
  outfile: 'drime-player.js',
  banner: { js: '/*! DRIME Player 4.2 | bguilbeau/plugin-drime | generated with npm run build */' },
})
