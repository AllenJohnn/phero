import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.js'],
    include: [
      'tests/adapters/chatgpt-completeness.test.js',
      'tests/adapters/chatgpt-api-client.test.js',
      'tests/adapters/chatgpt-api-parsers.test.js',
      'tests/adapters/chatgpt-stress.test.js',
      'tests/adapters/api-pagination.test.js',
      'tests/core/role-counts.test.js',
      'tests/drift/api-drift.test.js',
      'tests/fuzz/capture-chaos.test.js',
      'tests/fuzz/properties.test.js'
    ]
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  }
});
