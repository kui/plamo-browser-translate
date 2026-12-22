# plamo-browser-translate

翻訳モデル PLaMo 3 Translate をローカルで実行し、Chrome のページ翻訳に使う。原文も訳文も PC の外に出ない。

## 必要なもの

- llama.cpp: Mac は `brew install llama.cpp`、Windows は `winget install ggml.llamacpp` のあと新しいターミナルを開く
- [mise](https://mise.jdx.dev/): [有効化](https://mise.jdx.dev/getting-started.html#activate-mise)しておく
- Chrome 拡張の [KISS Translator](https://github.com/fishjar/kiss-translator) v2.2.9 以降

## 使い始める

1. リポジトリを取得し、Bun を入れる。以降のコマンドもこのフォルダで実行する。

   ```bash
   git clone https://github.com/kui/plamo-browser-translate
   cd plamo-browser-translate
   mise install
   ```

2. サーバーを起動する。初回はモデル（約 1.8 GB）をダウンロードする。`Listening on` と表示されたら準備完了で、ターミナルを閉じてもよい。

   ```bash
   bun run serve start
   ```

3. ツールバーの KISS Translator のアイコンから **設定** を開く。**APIプラグイン** で `https://github.com/kui/plamo-browser-translate` を入力して **ダウンロードしてインストール** を押す。
4. **サービス設定** で **追加** → **プラグインインターフェース** → **PLaMo 3 Translate · 翻訳** を選ぶ。
5. **リクエストタイムアウト** を 300 秒にして保存する。順番を待つ時間も数えられるので、既定の 120 秒では、長い段落や段落の多いページの翻訳が間に合わないことがある。
6. 同じ画面の **機能テスト** で **テストを実行** を押し、エラーが出ないことを確かめる。
7. **ウェブ翻訳** で、**翻訳サービス** を **PLaMo 3 Translate · 翻訳** に、**翻訳先の言語** を日本語にして保存する。
8. 外国語のページを開き、Alt+Q（Mac は Option+Q）を押す。もう一度押すと元に戻る。

## やりたいこと別のコマンド

| やりたいこと | すること |
|---|---|
| サーバーを止める | `bun run serve stop` |
| サーバーの状態とアドレス・ポートを確かめる | `bun run serve status`。`PORT` を指定しなければ全ポートのサーバーを表示する。翻訳を受け付けるサーバーがあるときだけ、終了コードが 0 になる |
| モデルを変える | 止めてから `bun run serve start 8b`（`0.8b`、`2b`（既定）、`8b`、`31b`。速さなら小さいもの、質なら大きいもの） |
| やさしい日本語に訳す | **サービス設定** の **PLaMo 3 Translate · 翻訳** で **日本語への翻訳を、やさしい日本語にする** をオンにする。日本語のページも訳すなら、**原文の言語** を日本語にする |
| ログオン時に自動で起動する（Windows） | `bun run autostart install`（モデルは `bun run autostart install 8b` のように選ぶ） |
| 自動起動をやめる | `bun run autostart uninstall`。実行中のサーバーは `bun run serve stop` で止める |
| `manifest.json` や `template-prelude.jinja` を書き換えて確かめる | `bun install` のあと、サーバーを起動し直して `bun run verify`。`manifest.json` を変えたら `version` を上げる。同じ版のままだと、KISS Translator が更新を受け付けない。`KISS_REF=master bun run verify` のように、KISS Translator の版を選べる |
| `serve.ts` や `autostart.ts` を書き換えて確かめる | `bun install` のあと `bun run typecheck`、`bun run lint`、`bun test`。`autostart.ts` のテストは Windows でだけ動く |

## 設定

環境変数で変える。Mac は `PORT=8001 bun run serve start`、PowerShell は `$env:PORT = 8001; bun run serve start` のように渡す。`bun run autostart install` を実行したときの値は、自動起動にも使われる。

| 変数 | 既定値 | 意味 |
|---|---|---|
| `QUANT` | `Q4_K_M` | GGUF の量子化 |
| `PORT` | `21434` | ポート。変えたら `bun run serve stop` にも同じ `PORT` を渡し、KISS Translator の **サービス設定** の **サーバーの URL** も変える。`bun run verify` には `URL=http://127.0.0.1:<ポート>/v1` を渡す |
| `SLEEP_IDLE_SECONDS` | `300` | この秒数だけ使われないと、モデルをメモリから外す。`-1` で無効 |
| `MODELS_DIR` | `~/.cache/plamo-browser-translate/models` | モデルの保存先 |

## うまくいかないとき

- KISS Translator が v2.2.9 以降に更新されたら動かなくなった: 以前 **インポート** した **PLaMo 3 Translate** は使えない。このリポジトリを更新し、`bun run serve stop` のあと「使い始める」の手順で追加し直して、**サービス設定** で古いほうを削除する。
- サーバーのログ: `~/.cache/plamo-browser-translate/<ポート>.log`
- 自動起動しない（Windows）: リポジトリの `serve.log` を見る。`bun` と `llama-server` は、ユーザー環境変数の `PATH` に必要。mise で入れた `bun` は、[shims](https://mise.jdx.dev/dev-tools/shims.html) のフォルダを自分で `PATH` に加える。
- 翻訳先の言語で `HTTP 400` になる: 対応は 53 言語で、一覧は [`template-prelude.jinja`](template-prelude.jinja) にある。
- 段落の多いページで、後ろのほうが訳されない: **リクエストタイムアウト** を上限の 600 秒まで上げるか、小さいモデルに変える。
- 訳文からコピーした `<|plamo:tag|>` などのトークンが効かない: `<` の後ろに、見えない文字（ゼロ幅スペース）が入っている。消してから使う。
- 長い段落でエラーになる: 原文と訳を合わせて 16384 トークン、訳だけで 8192 トークンが上限。

## ライセンス

モデルは PLaMo コミュニティライセンスに従う。非商用なら無償。商用利用の条件は、[ライセンス](https://huggingface.co/pfnet/plamo-3-translate-2b-GGUF/blob/main/LICENSE/ja)を参照する。
