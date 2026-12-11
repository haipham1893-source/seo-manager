// Bundle the server into one CommonJS file. Native modules stay external and are shipped
// next to it in node_modules (see Dockerfile).
import { build } from "esbuild";

await build({
  entryPoints: ["src/server.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: "dist/server.cjs",
  external: ["better-sqlite3"],
  sourcemap: true,
  logLevel: "info",
});
