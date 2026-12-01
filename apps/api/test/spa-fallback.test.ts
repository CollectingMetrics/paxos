import { describe, expect, it } from "vitest";
import { isSpaPath } from "../src/app.js";

describe("single-page app fallback", () => {
  it("serves the app for page routes, including guardian links", () => {
    for (const p of ["/", "/login", "/dashboard", "/dashboard/incidents/8b7f3c3e-2f0a-4c1e-9f5e-0c3a3b8e9d11", "/t/TprDrI2PXjYSGyt9_yCJYUKRGYErjezp"]) {
      expect(isSpaPath(p)).toBe(true);
    }
  });

  it("answers 404 for dotfiles and file-like paths, so /.env never looks like it exists", () => {
    for (const p of ["/.env", "/.git/config", "/package.json", "/prisma/schema.prisma", "/dist/server.js", "/wp-login.php", "/a/.hidden"]) {
      expect(isSpaPath(p)).toBe(false);
    }
  });
});
