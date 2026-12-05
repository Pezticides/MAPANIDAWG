// https://docs.expo.dev/guides/using-eslint/
// Shared lint rules for application, test, and configuration source files.
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
    settings: {
      "import/resolver": [
        {
          alias: {
            map: [["@", "./src"]],
            extensions: [".ts", ".tsx", ".js", ".jsx", ".css"],
          },
        },
        "node",
      ],
    },
  }
]);
