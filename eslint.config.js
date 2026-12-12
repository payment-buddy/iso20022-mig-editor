import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // The `void` convention for an intentionally unhandled promise only
      // means something if an unmarked one is an error.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        // `typeof import("…")` stays allowed: it is how a `vi.mock` factory
        // types the module it wraps.
        { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
      ],
    },
  },
  {
    // The service worker: a static script the build copies as it is (bar the
    // build id), so it is plain JavaScript with a worker's globals.
    files: ['public/sw.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // core/ is pure TypeScript: no React, no UI layer. It may use the DOM
    // globals a browser gives every script (IndexedDB, BroadcastChannel).
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'core/ must not depend on React.' },
            { name: 'react-dom', message: 'core/ must not depend on React.' },
          ],
          patterns: [
            {
              group: [
                'react/*',
                'react-dom/*',
                '@testing-library/*',
                '@/features/**',
                '@/app/**',
                '@/components/**',
              ],
              message: 'core/ must not depend on React or the UI layers.',
            },
          ],
        },
      ],
    },
  },
])
