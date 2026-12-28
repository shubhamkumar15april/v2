// Writes the app target into the code: `isDemoMode()` becomes `true` or `false` before compiling, so webpack leaves the
// other app's screens out. See app-target.ts.
module.exports = function appTargetLoader(source) {
  return source.replace(/(?<!function )\bisDemoMode\(\)/g, String(this.getOptions().demo));
};
