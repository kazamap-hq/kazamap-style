import { defineConfig } from "vitest/config"

// What runs in Node. The adapter on a real map in a browser is apart: npm run test:e2e (vitest.e2e.config.ts)
export default defineConfig({
    test: { include: ["test/*.test.ts"] },
})
