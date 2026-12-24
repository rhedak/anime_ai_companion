// An Intel build on an Apple Silicon Mac runs translated (Rosetta): everything works, but pages in the built-in browser load several times
// slower, and nothing else says why. macOS only: on Windows on ARM there is no other build to switch to.
function translationWarning({ platform, translated, packaged }) {
  if (platform !== "darwin" || !translated) return null;
  return {
    message: "This is the Intel build, on an Apple Silicon Mac",
    detail:
      "macOS has to translate it as it runs, so it is much slower than it should be, most of all web pages in the built-in browser. " +
      (packaged
        ? "Download the Apple Silicon (arm64) version and install it over this one. Your settings and chats stay."
        : "In the app folder, delete node_modules/electron/dist and run: npm_config_arch=arm64 node node_modules/electron/install.js"),
  };
}

module.exports = { translationWarning };
