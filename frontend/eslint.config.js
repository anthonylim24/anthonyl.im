import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import stylex from '@stylexjs/eslint-plugin'
import tseslint from 'typescript-eslint'
import repo from './eslint-rules/repo.js'

const APP = ['src/**/*.{ts,tsx}']
const TESTS = ['src/**/__tests__/**', 'src/**/*.test.{ts,tsx}', 'src/test/**']

// typescript-eslint has no TypeScript 7 compiler API yet (needs 7.1).
// `typescript` is 6.0.x for lint; `typescript7` is the ~7.0.2 typechecker.
export default tseslint.config(
  { ignores: ['dist'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      '@stylexjs': stylex,
      repo,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: APP,
    ignores: TESTS,
    rules: {
      'repo/no-raw-fetch': 'error',
      'repo/effect-run-via-runtime': 'error',
      'repo/no-effect-layers': 'error',
      'repo/effect-no-throw-in-gen': 'error',
      'repo/storage-keys-from-constants': 'error',
      'repo/schema-decode-only-for-errors': 'error',
      'repo/lazy-via-lazy-retry': 'error',
      'repo/no-react-activity': 'error',
      'repo/use-effect-event-only-in-cloud-sync': 'error',
      'repo/stylex-no-ampersand-selectors': 'error',
      'repo/stylex-no-define-vars': 'error',
      'repo/ime-via-composing': 'error',
      '@stylexjs/no-unused': 'error',
    },
  },
  { files: ['src/pages/Trips/**/*.tsx'], ignores: TESTS, rules: { 'repo/trips-portal-scope': 'error', 'repo/trips-no-native-pickers': 'error', 'repo/trips-controls-styled': 'error' } },
  { files: ['src/pages/Trips/**/*.{ts,tsx}'], ignores: TESTS, rules: { 'repo/trips-maplibre-only': 'error' } },
  { files: ['src/pages/Trips/**/*.{ts,tsx}'], ignores: [...TESTS, 'src/pages/Trips/glass/**'], rules: { 'repo/trips-glass-lazy': 'error' } },
  // The one place each thing is allowed.
  { files: ['src/effect/http.ts', 'src/lib/apiBase.ts'], rules: { 'repo/no-raw-fetch': 'off' } },
  { files: ['src/effect/runtime.ts'], rules: { 'repo/effect-run-via-runtime': 'off' } },
  { files: ['src/effect/**'], rules: { 'repo/schema-decode-only-for-errors': 'off' } },
  { files: ['src/lib/lazyRetry.ts'], rules: { 'repo/lazy-via-lazy-retry': 'off' } },
  { files: ['src/hooks/useCloudSync.ts'], rules: { 'repo/use-effect-event-only-in-cloud-sync': 'off' } },
  { files: ['src/lib/ime.ts'], rules: { 'repo/ime-via-composing': 'off' } },
)
