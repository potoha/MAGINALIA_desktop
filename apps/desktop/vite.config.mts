import { readFileSync } from "node:fs";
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

  if (mode === "export-preview-frame") {
    // 印刷ビュー: the Vivliostyle page inside the sandboxed preview iframe. Written next to vivliostyle-page.js.
    const frameHtml = readFileSync(path.join(desktopRoot, "src/features/export-preview/page/export-preview-frame.html"), "utf8");
    return {
      root: desktopRoot,
      plugins: [{
        // A sandboxed frame without allow-same-origin cannot load a file: script, so the page carries its bundle inline.
        name: "emit-export-preview-frame-html",
        generateBundle(this: { emitFile(file: { type: "asset"; fileName: string; source: string }): void }, _options: unknown, bundle: Record<string, { type: string; code?: string }>) {
          const chunk = bundle["export-preview-frame.js"];
          const code = (chunk?.code ?? "").replace(/<\/script/giu, "<\\/script");
          this.emitFile({ type: "asset", fileName: "export-preview-frame.html", source: frameHtml.replace("<!--INLINE_SCRIPT-->", () => `<script>${code}</script>`) });
        }
      }],
      build: {
        outDir: path.join(desktopRoot, "dist/vivliostyle"),
        emptyOutDir: false,
        lib: {
          entry: path.join(desktopRoot, "src/features/export-preview/page/export-preview-frame.ts"),
          name: "MaginaliaExportPreviewFrame",
          formats: ["iife"],
          fileName: () => "export-preview-frame.js"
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
        "@maginalia/writing-core": path.join(desktopRoot, "../../packages/writing-core/src/index.ts"),
      "@maginalia/exo-protocol": path.join(desktopRoot, "../../packages/exo-protocol/src/index.ts")
      }
    },
    build: {
      outDir: path.join(desktopRoot, "dist/renderer"),
      emptyOutDir: true
    }
  };
});
