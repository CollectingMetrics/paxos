import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit + component tests (audit 04 web). jsdom, no Tailwind: tests assert behaviour and text, not styling.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
