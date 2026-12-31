import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  return {
    base: './',
    build: {
      // The file:// edition needs one self-contained module and embedded fonts.
      ...(offline && { modulePreload: false, assetsInlineLimit: Infinity }),
      rolldownOptions: {
        output: {
          codeSplitting: offline ? false : {
            // The renderer imports core. Claim core first so both stay cacheable
            // and edits to the game don't invalidate the engine chunks.
            groups: [
              { name: 'three-core', test: /\/three\/build\/three\.core\.js$/ },
              { name: 'three-webgl', test: /\/three\/build\/three\.module\.js$/ },
            ],
          },
        },
      },
    },
  };
});
