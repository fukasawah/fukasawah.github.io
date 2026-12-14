# fukasawah のナレッジベース

## セットアップ

Node.js は `.node-version` のバージョンを使います。Windows では Git for Windows を使用します。クローン後、リポジトリのルートで次を実行します。

```powershell
npm ci --ignore-scripts
npm run setup
git config --local core.hooksPath git-hooks
```

npm ci でKaTeX と画像処理用の sharp をインストールします。初回セットアップで Quartz と依存関係を準備します。Git フックはコミット対象の `vault/notes/` 内の Markdown に作成・更新・公開日時を記録します。

## 記事を書く

1. Obsidianで `vault/` を「フォルダーを保管庫として開く」で開きます。
2. `notes/` 以下にMarkdownを作ります。フォルダー分けは自由です。ノートへのリンクは `[[notes/totp|表示名]]` と書きます。
3. 下書きは先頭のプロパティに `draft: true` を設定します。公開記事から下書きへのリンクや埋め込みがあるとビルドが止まります。公開リポジトリに入れられないファイルは `vault/private/` に置きます。

日常の編集先は `vault/notes/` です。記事一覧とタグ一覧はビルド時に生成します。Obsidianのテンプレートフォルダは `templates` を指定します。`vault/templates/` は公開対象から外れます。

公開URLは通常、ファイルの配置で決まります。URLを固定する場合は `permalink`、旧URLを残す場合は `aliases` を設定します。

## 手元で確認する

```powershell
npm run preview
```

[http://localhost:8080/](http://localhost:8080/) を開きます。

配信用HTMLを生成するには `npm.cmd run build` を実行します。出力先は `public/` です。公開用ビルドは検証に通った時点で出力を更新します。プレビューでは日付やリンクが未確定の記事も確認できます。

本文画像はプレビューでも公開版でも遅延読み込みします。プレビューでは原本を表示します。公開ビルドではPNG・JPEGからWebPの表示候補を生成し、変換結果を `.quartz-runtime/image-cache/` に保存します。

Quartzの公開ビルドでは、添付ファイルの直接リンクを含むPNG・JPEG・WebPを1枚2 MiB以下、長辺1920px以下に制限します。どちらかを超えた場合は圧縮・縮小します。従来の添付URLと形式を維持し、Vaultの原本は変更しません。上限は `core/images.mts` の `maxImageBytes` と `maxImageEdge` で設定します。上限を超えたアニメーション画像は自動変換せずビルドを止めます。

テーマの配色や部品は `quartz.config.yaml`、見た目は `site/custom.scss` で編集します。対応ブラウザと表示確認の手順は [デザインガイドライン](site/DESIGN.md)、公開手順は [GitHub Pages](site/PUBLISHING.md) にあります。

画像変換の単体テストは `npm ci --ignore-scripts` の後に `npm test` で実行できます。Quartz のセットアップは不要です。画像データの変換は `core/images.mts`、Quartz の公開対象の選別・ファイル出力・HTML への反映は `site/quartz/image-pipeline.ts` が担当します。
