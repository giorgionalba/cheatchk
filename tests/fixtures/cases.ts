export const js = (body: string) => `test("checkout", () => { ${body} })`
export const py = (body: string) => `def test_checkout():\n    ${body.replaceAll('\n', '\n    ')}`
export const workflow = (command: string) => `jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - run: ${command}`
export const pkg = (command: string) => JSON.stringify({ scripts: { test: command } })
