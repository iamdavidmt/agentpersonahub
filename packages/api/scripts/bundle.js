// Bundles the compiled output into a single Lambda-compatible zip.
// Run after tsc: node scripts/bundle.js
import { build } from 'esbuild'
import { execSync } from 'child_process'
import { mkdirSync } from 'fs'

mkdirSync('dist', { recursive: true })

await build({
  entryPoints: ['src/lambda.ts'],
  bundle: true,
  platform: 'node',
  target: 'node26',
  format: 'esm',
  outfile: 'dist/lambda.mjs',
  external: ['@aws-sdk/*'],
  banner: {
    // Required for ESM Lambda with dynamic require usage in some deps
    js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
  },
})

execSync('cd dist && zip -r ../lambda.zip lambda.mjs', { stdio: 'inherit' })
console.log('Bundle complete: lambda.zip')
