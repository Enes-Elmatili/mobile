// plugins/withNoReleaseLint.js
// ─────────────────────────────────────────────────────────────────────────────
// Désactive le « lint vital » des builds Android release.
//
// Depuis SDK 58, la build EAS Android échoue avant de compiler (12/12/2026,
// versionCode 69) :
//   Could not determine the dependencies of task
//   ':stripe_stripe-react-native:lintVitalAnalyzeRelease'
//   > Could not find com.google.android.gms:play-services-tapandpay:18.8.0.
//
// @stripe/stripe-react-native déclare le SDK push provisioning en compileOnly,
// et celui-ci tire play-services-tapandpay, un SDK Google privé, absent des
// dépôts Maven publics. Seul le classpath du lint le résout ; la compilation
// et l'APK n'en ont pas besoin (voir aussi le -dontwarn de plugins/withR8.js).
//
// checkReleaseBuilds false retire lintVital de la build release. Le lint
// Android n'est qu'une analyse : l'AAB produit est identique.
//
// ⚠️ android/ est régénéré à chaque build : ne pas corriger build.gradle à la main.
// ─────────────────────────────────────────────────────────────────────────────

const { withAppBuildGradle } = require('@expo/config-plugins');

const MARKER = '// FIXED: lint release désactivé — plugins/withNoReleaseLint.js';

module.exports = function withNoReleaseLint(config) {
  return withAppBuildGradle(config, (cfg) => {
    const before = cfg.modResults.contents;
    if (before.includes(MARKER)) return cfg;

    const after = before.replace(
      /^android \{\n/m,
      `android {\n    ${MARKER}\n    lint {\n        checkReleaseBuilds false\n    }\n`,
    );
    if (after === before) {
      throw new Error('[withNoReleaseLint] bloc « android { » introuvable dans app/build.gradle — le template Expo a changé.');
    }
    cfg.modResults.contents = after;
    return cfg;
  });
};
