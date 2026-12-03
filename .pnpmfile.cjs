/**
 * `vite` 8 and `@vitejs/devtools` (which `@nuxt/devtools` 4 depends on) list
 * each other as peers. pnpm 9.4 stalls on that cycle: `pnpm add` and any fresh
 * resolution stop after the last package and never write the lockfile (9.15
 * and 10 did the same, 2026-12-03). Dropping vite's side, which is optional,
 * breaks the cycle. Remove this file once pnpm resolves it unaided.
 */
function readPackage(pkg) {
  if (pkg.name === "vite") {
    delete pkg.peerDependencies?.["@vitejs/devtools"];
    delete pkg.peerDependenciesMeta?.["@vitejs/devtools"];
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
