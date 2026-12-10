import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// The workspace packages are taken from source, so the editor and the server always agree on the model.
const source = (name: string) => path.resolve(__dirname, `../../packages/${name}/src/index.ts`);

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@openhdl/model': source('model'), '@openhdl/hdl': source('hdl'), '@openhdl/ipxact': source('ipxact'), '@openhdl/wave': source('wave') } },
  server: { port: 4300, proxy: { '/api': `http://localhost:${process.env.OPENHDL_API_PORT ?? 4310}` } },
  build: { chunkSizeWarningLimit: 1200 },
});
