import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  if (mode === "vivliostyle") {
    // 0.2.4: the Vivliostyle typesetting page loaded by the hidden PDF window.
    return {
      root: desktopRoot,
      build: {
        outDir: path.join(desktopRoot, "dist/vivliostyle"),
        emptyOutDir: true,
        lib: {
          entry: path.join(desktopRoot, "src/features/export-pdf/page/vivliostyle-page.ts"),
          name: "MaginaliaVivliostylePage",
          formats: ["iife"],
          fileName: () => "vivliostyle-page.js"
        }
      }
    };
  }

  if (mode === "preload") {
    return {
      root: desktopRoot,
      build: {
        outDir: path.join(desktopRoot, "dist/main"),
        emptyOutDir: false,
        lib: {
          entry: {
            preload: path.join(desktopRoot, "src/preload.ts"),
            reviewerPreload: path.join(desktopRoot, "src/reviewer-preload.ts")
          },
          formats: ["cjs"],
          fileName: (_format, entryName) => entryName === "reviewerPreload" ? "reviewer-preload.js" : "preload.js"
        },
        rollupOptions: {
          external: ["electron"]
        }
      }
    };
  }

  return {
    root: path.join(desktopRoot, "src/renderer"),
    base: "./",
    resolve: {
      alias: {
        "@maginalia/writing-core": path.join(desktopRoot, "../../packages/writing-core/src/index.ts")
      }
    },
    build: {
      outDir: path.join(desktopRoot, "dist/renderer"),
      emptyOutDir: true
    }
  };
});
