import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    /** CLI 시험은 자식 프로세스를 띄우므로 기본 5초로는 병렬 부하에서 부족하다. */
    testTimeout: 20_000,
    /** 시험이 사용자 홈의 ~/.parism(영수증, 사용 통계)에 쓰지 않게 한다. */
    globalSetup: ["tests/global-setup.ts"],
    include:   ["tests/**/*.test.ts"],
    coverage:  {
      provider:   "v8",
      include:    ["src/**/*.ts"],
      exclude:    [
        "src/index.ts",
        "src/cli.ts",
        "src/types/**",
        "**/*.test.ts",
        "benchmarks/**",
      ],
      thresholds: {
        statements: 80,
        branches:   80,
        functions:  80,
        lines:      80,
      },
    },
  },
});
