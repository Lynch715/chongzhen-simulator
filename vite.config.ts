import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
// @ts-expect-error The same JavaScript collector is callable from Node tooling.
import { collectEvents } from './scripts/collect_events.mjs';

export default defineConfig(() => {
  collectEvents();
  return {
    base:'./',
    plugins:[{
      name:'font-license',
      generateBundle() {
        const license=readFileSync(new URL('./public/fonts/OFL.txt',import.meta.url),'utf8');
        // The portal's asset endpoint serves JSON and WOFF2 files.
        this.emitFile({type:'asset',fileName:'fonts/OFL.json',source:JSON.stringify({license})});
      },
    }],
  };
});
