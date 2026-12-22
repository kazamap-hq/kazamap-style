import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"

// The MapLibre adapter on a real map in Chromium (real WebGL, no network). Kept apart from `npm test` because it needs a downloaded browser
// (npx playwright install chromium)
export default defineConfig({
    // maplibre-gl 6 loads its worker from a file next to it, which Vite's pre-bundling does not copy.
    // The rest is pre-bundled up front: found while a test runs, it would reload the page under the test
    optimizeDeps: { exclude: ["maplibre-gl"], include: ["ansuko", "@maplibre/maplibre-gl-style-spec"] },
    test: {
        name: "e2e",
        include: ["test/e2e/*.test.ts"],
        browser: { enabled: true, provider: playwright(), headless: true, instances: [{ browser: "chromium" }], viewport: { width: 400, height: 300 } },
    },
})
