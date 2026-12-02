const esbuild = require('esbuild');

esbuild.buildSync({
  entryPoints: [
    'src/events/jsonStream.ts',
    'src/events/filter.ts',
    'src/events/retention.ts',
    'src/notify/format.ts',
    'src/install/hookCommand.ts',
  ],
  outdir: 'out/test',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  logLevel: 'info',
});
