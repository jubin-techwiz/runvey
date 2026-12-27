import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests hash passwords at the production cost (scrypt N=2^17) while other files
    // parse 30 MB definitions in parallel; 5 s is too tight for that on a loaded machine.
    testTimeout: 20_000,
  },
});
