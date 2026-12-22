// manifest.json を KISS Translator 本体のコードで読み込み、KISS と同じ経路で llama-server に翻訳させる。
// 使い方: bun run verify             起動中のサーバーで翻訳する（URL で接続先を変える）
//         bun run verify --offline   サーバーを使わず、送る内容だけを確かめる
// KISS_REF に KISS Translator のタグやブランチを指定すると、その版で確かめる。ブランチは毎回取得し直す。
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

type Instance = { useBatchFetch?: boolean; pluginConfig: Record<string, unknown> };
type Kiss = {
  package: { parseProviderJson(input: string): { manifest: { services: { id: string }[] }; implementations: Record<string, unknown> } };
  instances: { createServiceInstance(manifest: unknown, serviceId: string, rules: unknown, config: Record<string, unknown>, slug: string): Instance };
  prompts: {
    translationOptions(instance: Instance): Record<string, unknown>;
    withDefaultPromptInput(instance: Instance, capability: string, input: unknown): unknown;
  };
  testInput: {
    createTestInput(capability: string, text: string): object;
    applyTestPrompt(capability: string, input: object, instance: Instance): unknown;
  };
  runtime: { invokeInstance(instance: Instance, capability: string, input: unknown, options: object): { result: Promise<{ items: { text: string }[] }> } };
  languages: { OPT_LANGS_TO: [string, string][] };
};
type Sent = { path: string; body: Record<string, unknown> };

const offline = process.argv.slice(2).includes("--offline");
const baseUrl = process.env.URL || "http://127.0.0.1:21434/v1";
const kissRef = process.env.KISS_REF || "v2.2.10";
// bun の fetch は 127.0.0.1 宛てでも HTTP_PROXY を使う。
process.env.NO_PROXY = [process.env.NO_PROXY, "127.0.0.1"].filter(Boolean).join(",");

function cloneKiss(): string {
  const cache = join(import.meta.dir, "..", "node_modules", ".cache");
  const dir = join(cache, `kiss-translator-${kissRef.replaceAll("/", "-")}`);
  if (existsSync(dir) && /^v\d/.test(kissRef)) return dir;
  mkdirSync(cache, { recursive: true });
  const temporary = `${dir}.${process.pid}`;
  const { exitCode } = Bun.spawnSync(
    ["git", "-c", "advice.detachedHead=false", "clone", "--quiet", "--depth", "1", "--branch", kissRef,
      "https://github.com/fishjar/kiss-translator.git", temporary],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (exitCode !== 0) {
    rmSync(temporary, { recursive: true, force: true });
    process.exit(1);
  }
  rmSync(dir, { recursive: true, force: true });
  renameSync(temporary, dir);
  return dir;
}

const providers = join(cloneKiss(), "src", "providers");
const kiss: Kiss = {
  package: await import(join(providers, "package.js")),
  instances: await import(join(providers, "instances.js")),
  prompts: await import(join(providers, "defaultPrompts.js")),
  testInput: await import(join(providers, "testInput.js")),
  runtime: await import(join(providers, "runtime.js")),
  languages: await import(join(providers, "sdk", "languageDictionary.js")),
};
const { manifest, implementations } = kiss.package.parseProviderJson(await Bun.file(join(import.meta.dir, "..", "manifest.json")).text());
const service = manifest.services[0]!.id;

async function translate(text: string, fromLang: string, toLang: string, config: Record<string, unknown> = {}) {
  const instance = kiss.instances.createServiceInstance(manifest, service, implementations[service], { baseUrl, ...config }, "verify");
  instance.useBatchFetch = false;
  const input = kiss.prompts.withDefaultPromptInput(instance, "translate", {
    ...kiss.prompts.translationOptions(instance),
    items: [{ id: "0", text }],
    sourceLanguage: fromLang,
    targetLanguage: toLang,
    glossary: {},
    context: "Page summary",
    document: { title: "Page title", description: "", summary: "", url: "" },
    textFormat: "text",
  });
  const { items } = await kiss.runtime.invokeInstance(instance, "translate", input, {}).result;
  return items[0]!.text;
}

// KISS の設定画面の「テストを実行」は、一括翻訳に対応しないサービスにも一括翻訳の形で中国語への翻訳を送る。
async function runServiceTest(text: string) {
  const instance = kiss.instances.createServiceInstance(manifest, service, implementations[service], { baseUrl }, "verify");
  instance.useBatchFetch = true;
  const input = kiss.testInput.applyTestPrompt("translate", kiss.testInput.createTestInput("translate", text), instance);
  const { items } = await kiss.runtime.invokeInstance(instance, "translate", input, {}).result;
  return items[0]!.text;
}

let failed = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? `\n     ${detail}` : ""}`);
};
const failure = (action: Promise<unknown>) => action.then(() => undefined, (error: unknown) => String(error));

async function captureRequest(fromLang: string, toLang: string, { config = {}, finishReason = "stop" } = {}) {
  let sent: Sent | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      sent = { path: new URL(request.url).pathname, body: await request.json() as Sent["body"] };
      return Response.json({ choices: [{ finish_reason: finishReason, message: { content: "訳文" } }] });
    },
  });
  const error = await failure(translate("Hello.", fromLang, toLang, { ...config, baseUrl: `${server.url.origin}/v1` }));
  await server.stop(true);
  if (!sent) throw new Error(`KISS sent no request: ${error}`);
  return { ...sent, error };
}

const { baseUrl: defaultUrl } = kiss.instances.createServiceInstance(manifest, service, implementations[service], {}, "verify").pluginConfig;
check(defaultUrl === "http://127.0.0.1:21434/v1", "default to the port that serve.ts uses", String(defaultUrl));
const automatic = await captureRequest("auto", "ja");
check(automatic.error === undefined, "accept a finished translation", automatic.error);
check(automatic.path === "/v1/chat/completions", "post to the chat completions endpoint", automatic.path);
const expected = {
  model: "plamo-3-translate",
  messages: [{ role: "user", content: "Hello." }],
  stream: false,
  chat_template_kwargs: { target_lang: "ja", easy_japanese: false },
  temperature: 0,
  max_tokens: 8192,
  stop: ["<|plamo:tag|>", "<|plamo:bos|>"],
};
check(Bun.deepEquals(automatic.body, expected), "send only the source text and omit a source language left to be detected", JSON.stringify(automatic.body));
const easy = await captureRequest("en", "ja", { config: { easyJapanese: true } });
check(
  Bun.deepEquals(easy.body, { ...expected, chat_template_kwargs: { target_lang: "ja", source_lang: "en", easy_japanese: true } }),
  "send the source language and the Easy Japanese setting",
  JSON.stringify(easy.body.chat_template_kwargs),
);
const cut = await captureRequest("auto", "ja", { finishReason: "length" });
check(/incomplete/i.test(cut.error ?? ""), "reject a translation cut off at the token limit", cut.error);

if (!offline) {
  const hasKana = (s: string) => /[぀-ヿ]/.test(s);
  const hasHan = (s: string) => /[一-鿿]/.test(s);
  const cases: { label?: string; from: string; to: string; text: string; config?: Record<string, unknown>; ok: (translation: string) => boolean }[] = [
    { from: "auto", to: "ja", text: "Local translation keeps your data on your own machine.", ok: hasKana },
    { from: "auto", to: "en", text: "国立国会図書館は、日本で唯一の国立図書館です。", ok: (s) => /[a-z]/i.test(s) && !hasHan(s) && !hasKana(s) },
    { from: "en", to: "zh-CN", text: "The weather is nice today.", ok: (s) => s.includes("气") && !hasKana(s) },
    { from: "auto", to: "zh-TW", text: "The weather is nice today.", ok: (s) => s.includes("氣") && !hasKana(s) },
    { from: "zh-CN", to: "ja", text: "今天天气很好。", ok: hasKana },
    { from: "auto", to: "ja", text: "PLaMo uses <|plamo:tag|> and <|plamo:msg|> in its prompt format.", ok: (s) => hasKana(s) && s.includes("<\u200b|plamo:tag|>") && s.includes("<\u200b|plamo:msg|>") },
    { label: "ignore an unsupported source language", from: "pt", to: "ja", text: "Hoje o tempo está bom.", ok: hasKana },
    { from: "ja", to: "ja", text: "地震発生時には、速やかに安全な場所へ避難してください。", config: { easyJapanese: true }, ok: (s) => hasKana(s) && !s.includes("速やか") },
    { from: "auto", to: "en", text: "地震が起きました。", config: { easyJapanese: true }, ok: (s) => /[a-z]/i.test(s) && !hasKana(s) },
  ];
  for (const { label, from, to, text, config, ok } of cases) {
    let translation = "";
    const error = await failure(translate(text, from, to, config).then((result) => { translation = result; }));
    check(!error && ok(translation), `${label ? `${label}: ` : ""}${from}->${to}${config ? ` ${JSON.stringify(config)}` : ""}`, `${text}\n  => ${error ?? translation}`);
  }

  for (const text of ["Hello", "The weather is nice today.\nIt will rain tomorrow."]) {
    let translation = "";
    const error = await failure(runServiceTest(text).then((result) => { translation = result; }));
    check(!error && hasHan(translation) && !translation.includes("|"), "service test in the KISS settings", `${text}\n  => ${error ?? translation}`);
  }

  // モデルカードの対応表にない翻訳先。拒否しないと、別の言語の訳が正常な応答として返る。
  const unsupported = ["cs", "da", "el", "fi", "mt", "nb", "pt", "ro", "sv", "tr", "uk"];
  const wrong: string[] = [];
  for (const [toLang] of kiss.languages.OPT_LANGS_TO) {
    const error = await failure(translate("Hello.", "auto", toLang));
    if (error?.includes("HTTP 400") !== (unsupported.includes(toLang) ? true : undefined)) wrong.push(`${toLang} (${error ?? "accepted"})`);
  }
  check(wrong.length === 0, "reject only the unsupported KISS target languages", wrong.join(", "));
}
process.exit(failed ? 1 : 0);
