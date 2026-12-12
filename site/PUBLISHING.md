# GitHub Pages

- 公開先は `fukasawah/fukasawah.github.io` です。リポジトリの Settings → Pages で Source に GitHub Actions を設定します。
- プッシュとプルリクエストでビルド、旧URL・RSSの検証、下書きの除外検証が走ります。公開時は既定ブランチから **Quartz site** を手動実行し、`deploy` を有効にします。
- `fukasawah.dev` に移す場合は Pages の Custom domain と DNS を設定し、Actions のリポジトリ変数 `SITE_BASE_URL` を `fukasawah.dev` に変更します。
- Quartzのバージョンと公式アーカイブのSHA-256は `quartz-version.json` で固定しています。Quartzのソースとnpm依存関係はバージョン管理対象外の `.quartz-runtime/` に展開されます。
