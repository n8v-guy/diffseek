import { TEST_SUFFIXES } from './project.config.ts';

const testPath = `(?:${[...TEST_SUFFIXES, '.fixture.ts', '.support.ts']
  .map((suffix) => RegExp.escape(suffix))
  .join('|')})$`;

export default {
  "extends": "dependency-cruiser/configs/recommended-strict",
  "forbidden": [
    {
      "name": "no-orphans",
      "severity": "ignore"
    },
    {
      "name": "not-to-test",
      "severity": "error",
      "from": {
        "pathNot": testPath
      },
      "to": {
        "path": testPath
      }
    },
    {
      "name": "public-entry-only",
      "severity": "error",
      "comment": "App is one package. Each directory under modules or adapters is a package. Only its index.ts is public.",
      "from": {
        "path": "^(entrypoints|scripts|src/(app|(modules|adapters)/[^/]+))/"
      },
      "to": {
        "path": "^src/(app|(modules|adapters)/[^/]+)/.*\\.ts$",
        "pathNot": [
          "^$1/",
          "^src/(app|(modules|adapters)/[^/]+)/index\\.ts$"
        ]
      }
    },
    {
      "name": "layer-direction",
      "severity": "error",
      "from": { "path": "^src/(modules|adapters)/" },
      "to": {
        "path": "^src/(adapters|app)/",
        "pathNot": "^src/$1/"
      }
    },
    {
      "name": "entrypoints-use-app-layer",
      "severity": "error",
      "from": { "path": "^entrypoints/" },
      "to": { "path": "^src/(adapters|modules)/" }
    },
    {
      "name": "source-does-not-use-tooling",
      "severity": "error",
      "from": { "path": "^src/" },
      "to": {
        "path": "^(config|entrypoints|scripts)/.*\\.(ts|tsx|mts|cts)$",
        "pathNot": "\\.d\\.(ts|mts|cts)$"
      }
    },
    {
      "name": "lower-layers-do-not-use-node",
      "severity": "error",
      "from": { "path": "^src/(adapters|modules)/" },
      "to": { "dependencyTypes": ["core"] }
    }
  ],
  "options": {
    "enhancedResolveOptions": {
      "conditionNames": ["import", "types", "default"],
      "exportsFields": ["exports"]
    },
    "tsConfig": { "fileName": "tsconfig.json" },
    "tsPreCompilationDeps": true
  }
};
