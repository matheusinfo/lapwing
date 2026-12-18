// Bundles the Intervals.icu sync server (intervals/server.ts + Lapwing's FIT
// parser and summary calculation) into one file, intervals/dist/server.mjs,
// that runs on plain Node 20+ without node_modules.
import { build } from 'rolldown';

await build({
  input: 'intervals/server.ts',
  platform: 'node',
  logLevel: 'warn',
  output: {
    file: 'intervals/dist/server.mjs',
    format: 'esm',
    codeSplitting: false,
    banner: '// Lapwing Intervals.icu sync server, bundled by scripts/build-intervals.mjs. Source: intervals/.',
  },
});
console.log('intervals/dist/server.mjs');
