import path from 'path'
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'
import { TimingSequencer } from './scripts/vitestSequencer.ts'

// Playwright owns ./e2e — keep vitest out so it doesn't try to import
// @playwright/test and fail with a misleading resolution error.
const exclude = ['node_modules/**', 'dist/**', 'e2e/**', '.{git,cache,output,temp}/**']

// Tests that depend on platform objects (AbortSignal, DOMException, streams)
// being the same realm as the code under test. vmThreads runs each file in a
// `node:vm` context, where `instanceof` against those can differ from a
// browser. Add a file here rather than loosening its assertions.
const realmSensitive = ['src/lib/__tests__/apiService.test.ts']

// Component tests (.tsx) get jest-dom's matchers; plain .ts tests do not pay
// for loading them unless they are listed here. A .ts test that calls
// toBeInTheDocument / toHaveAttribute and the like goes on this list.
const domMatchers = [
  'src/lib/__tests__/bootScript.test.ts',
  'src/lib/__tests__/lazyRetry.test.ts',
  'src/pages/Trips/__tests__/bootAccent.test.ts',
]
const setup = ['./src/test/setup.ts']
const withMatchers = [...setup, './src/test/jestDom.ts']

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'happy-dom',
      globals: true,
      css: true,
      sequence: { sequencer: TimingSequencer },
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            // One happy-dom per worker instead of one per file: about half
            // the wall time of the default pool, still isolated per file.
            pool: 'vmThreads',
            setupFiles: setup,
            include: ['**/*.test.ts'],
            exclude: [...exclude, ...realmSensitive, ...domMatchers],
          },
        },
        {
          extends: true,
          test: {
            name: 'dom',
            pool: 'vmThreads',
            setupFiles: withMatchers,
            include: ['**/*.test.tsx', ...domMatchers],
            exclude: [...exclude, ...realmSensitive],
          },
        },
        {
          extends: true,
          test: {
            name: 'realm',
            pool: 'forks',
            setupFiles: withMatchers,
            include: realmSensitive,
            exclude,
          },
        },
      ],
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
  }),
)
