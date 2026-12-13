# fukasawah Vault

リポジトリのルートでインストールコマンドを実行します。

## フォルダごとのノートテンプレート

`npm.cmd run obsidian:install` で個人用プラグイン「fukasawah Vault」を `vault/.obsidian/plugins/` に配置します。初回は Obsidian の「設定 → コミュニティプラグイン」で「fukasawah Vault」を有効にします。一覧に表示されない場合は、保管庫を開き直します。

初期設定では、`notes/` 以下に空の Markdown ノートを作ると `templates/Note.md` の内容が入ります。「設定 → fukasawah Vault」で対象フォルダとテンプレートを追加・変更・削除できます。親フォルダとサブフォルダにそれぞれ設定がある場合は、ノートに近い方を使います。

プラグインのソースは `obsidian-plugins/fukasawah-vault/` にあります。編集後はインストールコマンドを再実行し、Obsidian でプラグインをオフにしてからオンにすると変更を読み込めます。

## 貼り付け画像のファイル名

「fukasawah Vault」が有効な場合、貼り付け画像には `2026-12-13-02-48-55.png` のように日時で名前が付きます。保存先は Obsidian の「ファイルとリンク → 新規添付ファイルのデフォルト場所」の設定に従います。

## Quartzプレビュー（Windows）

右下のステータスバーの「プレビュー起動」を押します。起動完了後に http://localhost:8080/ を開き、「プレビュー停止」を押すと終了します。コマンドパレットの「Quartzプレビューを起動／停止」でも切り替えられます。Node.js と npm が PATH に必要です。
