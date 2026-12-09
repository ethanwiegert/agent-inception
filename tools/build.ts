import { BUNDLE_ENTRYPOINTS } from "./serve.ts";

const bundle = await new Deno.Command(Deno.execPath(), {
  args: [
    "bundle",
    "--platform=browser",
    "--minify",
    "--outdir",
    "dist",
    ...BUNDLE_ENTRYPOINTS,
  ],
  stdout: "inherit",
  stderr: "inherit",
}).output();
if (!bundle.success) Deno.exit(1);

async function copyDir(from: string, to: string) {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.isDirectory) await copyDir(`${from}/${entry.name}`, `${to}/${entry.name}`);
    else if (entry.isFile) await Deno.copyFile(`${from}/${entry.name}`, `${to}/${entry.name}`);
  }
}

await copyDir("web", "dist");
let topLevelBytes = 0;
for await (const entry of Deno.readDir("dist")) {
  if (entry.isFile) topLevelBytes += (await Deno.stat(`dist/${entry.name}`)).size;
}
console.log(
  `dist/ ready: ${(topLevelBytes / 1024).toFixed(0)} KB at the top level, web/ copied in`,
);
