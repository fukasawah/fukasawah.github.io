# GitHub Pages

- 公開先は `fukasawah/fukasawah.github.io` です。リポジトリの Settings → Pages で Source に GitHub Actions を設定します。
- 既定ブランチ（現在は `main`）にプッシュすると、ビルドと検証に成功した場合に自動公開します。プルリクエストのマージも対象です。
- 他のブランチへのプッシュとプルリクエストでは、ビルドと検証だけを実行します。
- 手動で再公開するときは、既定ブランチから **Quartz site** を実行し、`deploy` を有効にします。
- `fukasawah.dev` に移す場合は Pages の Custom domain と DNS を設定し、Actions のリポジトリ変数 `SITE_BASE_URL` を `fukasawah.dev` に変更します。
- Quartzのバージョンと公式アーカイブのSHA-256は `quartz-version.json` で固定しています。Quartzのソースとnpm依存関係はバージョン管理対象外の `.quartz-runtime/` に展開されます。
