import { defineConfig } from 'vitest/config';
import path from 'node:path';

const source = (name: string) => path.resolve(__dirname, `packages/${name}/src/index.ts`);
export default defineConfig({
  resolve: { alias: { '@openhdl/model': source('model'), '@openhdl/hdl': source('hdl'), '@openhdl/ipxact': source('ipxact'), '@openhdl/wave': source('wave'), '@openhdl/protocol': source('protocol') } },
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts', 'apps/web/test/**/*.test.ts'], testTimeout: 60000 },
});
