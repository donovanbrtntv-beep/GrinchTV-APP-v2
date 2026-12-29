import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'rust-desktop/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
