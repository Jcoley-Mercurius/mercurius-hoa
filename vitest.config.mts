import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests need nothing running. Integration tests need the local database
// (`npm run db:start`) and build their own data.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    maxWorkers: 1,
  },
});
