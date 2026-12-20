import { build } from "esbuild";
import { readFileSync } from "node:fs";
const { name } = JSON.parse(readFileSync("package.json"));
await build({
  entryPoints: ["src/client.jsx"],
  bundle: true,
  loader: { ".svg": "text" },
  format: "cjs",
  target: "es2022",
  charset: "utf8",
  jsx: "automatic",
  external: ["react", "react/jsx-runtime"],
  outfile: "dist/client.js",
  banner: {
    js:
      "window.__ModuleLoader__.load({id:" +
      JSON.stringify(name) +
      ",factory:require=>{var module={exports:{}};var exports=module.exports;",
  },
  footer: { js: ";return module.exports}});" },
});
