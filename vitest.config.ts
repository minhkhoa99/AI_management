import swc from 'unplugin-swc';
import { defineConfig, type Plugin } from 'vitest/config';

/** Imports `.sql` files and scripts of skills as their text, like the esbuild `text` loader used for the bundle. */
const filesAsTextPlugin: Plugin = {
  name: 'files-as-text',
  enforce: 'pre',
  transform(sourceText, moduleId) {
    return /\.(sql|skill\.mjs)$/.test(moduleId)
      ? { code: `export default ${JSON.stringify(sourceText)};`, map: null }
      : undefined;
  },
};

export default defineConfig({
  plugins: [
    filesAsTextPlugin,
    // SWC emits decorator metadata, which NestJS dependency injection needs (esbuild does not).
    swc.vite({
      tsconfigFile: false,
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
          useDefineForClassFields: false,
        },
      },
    }),
  ],
  test: {
    environment: 'node',
    include: [
      'apps/server/src/**/*.test.ts',
      'apps/web/src/**/*.test.ts',
      'packages/*/src/**/*.test.ts',
      'bin/**/*.test.mjs',
      'scripts/**/*.test.mjs',
    ],
  },
});
