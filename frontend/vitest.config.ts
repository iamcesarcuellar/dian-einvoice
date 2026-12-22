import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// The unit tests run with the Vite config of the app (Vue plugin, @ alias) in a simulated browser.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'happy-dom',
      include: ['src/**/*.test.ts'],
      clearMocks: true,
      // Only with --coverage, which make coverage passes: the lines of each .ts and .vue file of src that the tests
      // run, with V8's coverage. A file that no test loads counts too, with none of its lines run. make coverage's
      // script reads the summary (docs/coverage.md); lcov.info gives each file's lines and how often the tests ran them.
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,vue}'],
        exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
        reporter: ['json-summary', 'lcovonly'],
        reportsDirectory: 'coverage',
      },
    },
  }),
)
