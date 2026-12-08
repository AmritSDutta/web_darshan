// Markdown prompt files are bundled as plain strings by scripts/build.mjs.
declare module "*.md" {
  const text: string;
  export default text;
}
