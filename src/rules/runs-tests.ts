// A general guess at whether a shell command runs tests, from the names of the tools and scripts it calls.
const end = String.raw`(?=$|[\s;)"'])`
const script = String.raw`(?:\w+[:_-])*(?:tests?|e2e|spec)(?:[:_-]\w+)*`
// Global options of a package manager whose value is the next word. Any other option is a flag without one.
// `-w` names a workspace in npm, but is the `--workspace-root` flag in pnpm.
const valued = String.raw`(?:--prefix|--workspace|--filter|--cwd|--dir|-C|-F|(?<=\bnpm\s[^;&|]*)-w)`
const installs = /\b(?:pip3?|npm|pnpm|yarn|bun|apt|apt-get|brew|poetry|uv|gem|cargo|playwright|cypress)\s+(?:(?:pip|tool)\s+)?(?:install(?:-deps)?|add|ci|i)(?=\s|$)/
const runners = [
  // Test runners called by name.
  String.raw`(?:^|[\s/])(?:pytest|py\.test|unittest|vitest|jest|mocha|ava|rspec|phpunit|ctest|tox|nox|nextest|karma|jasmine)(?=$|[\s;)"'@])`,
  String.raw`\bcypress\s+run\b`,
  // A test script of a package manager: `npm test`, `yarn workspace web test:e2e`.
  String.raw`\b(?:npm|pnpm|yarn|bun)\s+(?:(?:${valued}(?:\s+|=)\S+|workspace\s+\S+|(?!${valued}\s)-\S+)\s+)*(?:run\s+)?(?:t|${script})${end}`,
  // A test target or subcommand of another tool: `go test`, `make e2e`, `node --test`.
  String.raw`\b(?:deno|go|cargo|dotnet|mvnw?|gradlew?|make|just|task|rake|rails|mix|swift|flutter|dart|bazel|turbo|nx|ng|composer|hatch|manage\.py|playwright|node)\b.*?(?:\s|:|--)${script}${end}`,
  String.raw`\b(?:mvnw?|gradlew?)\b.*?\s(?:verify|package|build|check)${end}`,
  // A test script file that is executed.
  String.raw`(?:^\s*|(?:bash|sh|python3?|node)\s+|\./)(?:[\w.-]+/)*[\w-]*(?:test|e2e)[\w-]*\.(?:sh|py|js|mjs|cjs|ts)${end}`,
].map(source => new RegExp(source))

export function runsTests(command: string) {
  return command.split(/&&|\|\|?|\(|\{/).some(part =>
    !installs.test(part) && runners.some(runner => runner.test(part.replace(/["']/g, ' ').trim())))
}
