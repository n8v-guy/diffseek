const prettier = 'prettier --config config/prettier.config.ts --write --ignore-unknown';

export default {
  '*.{ts,tsx}': [
    'eslint --config config/eslint.config.ts --fix --max-warnings 0',
    prettier,
  ],
  '!(*.ts|*.tsx)': [prettier],
};
