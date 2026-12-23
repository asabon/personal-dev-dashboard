# Changelog

Personal Dev Dashboard のリリースごとの変更履歴です。

---

## [v1.9.0] - 2026-12-24

### ⚠️ 破壊的変更・リファクタリング / Breaking Changes & Refactoring

- **`Actions Status` と `Open PRs` 機能を削除し、`Actions Usage` / `Self-hosted Runners` に特化** (#84)
  - 監視対象を「GitHub Actions 使用状況」と「Self-hosted Runner 稼働状況」に絞り込み、不要となった `Actions Status` カード・`Open PRs` カードおよび関連する API 取得処理・モックデータ・デバッグシナリオ・型定義・テストを大幅に削除しました（約 4,600 行削除、純減 約 4,200 行）。
  - 状況サマリーバー (`DashboardSummaryBar`) およびデバッグバー (`DebugBar`) も残る 2 機能に合わせて整理しました。
  - 設定画面 (`SettingsModal`) での所有リポジトリ自動監視の説明を更新し、直近アクティブな所有リポジトリ（上限 20 件）の Self-hosted Runner を自動監視しつつ、古い所有リポジトリ・フォーク・外部リポジトリを手動でピン留めできる仕様に調整しました。
  - `README.md` の概要・特徴・機能説明を新構成に合わせて更新しました。

### 📖 ドキュメント・開発基盤 / Documentation & Developer Experience

- **Dependabot 設定と `CODEOWNERS` の追加** (#86)
  - `.github/dependabot.yml` および `.github/CODEOWNERS` を追加し、npm / GitHub Actions 依存関係の自動更新とレビュー体制を整備しました。
- **依存関係の更新** (#87, #88, #92)
  - GitHub Actions グループ（5 件）、npm minor/patch グループ（11 件）、および `undici`（7.29.1 → 7.30.5）を更新しました。
- **`.flow` ディレクトリの Git 追跡除外** (#82)
  - `.flow` ディレクトリを `.gitignore` に追加し、Git 追跡から除外しました。

---

## [v1.8.2] - 2026-12-08

### 🐛 バグ修正・改善 / Bug Fixes & Improvements

- **Actions Usage 親カードのサマリーバッジをコンパクト表記に改善** (#80)
  - 親カード右側の全体サマリーバッジについて、`All 目安以下` / `{N} 超過` / `{N} やや速い` / `{N} 目安以下` のテキスト付き表記から、ステータスアイコン＋アカウント数のみのコンパクト表記（例: `[✓ 2]`, `[! 1] [✓ 1]`）へ変更し、視認性と省スペース性を向上させました。
  - 各バッジには `title` 属性および `aria-label`・`role` 属性を付与し、ホバー時のツールチップ表示およびスクリーンリーダー向けアクセシビリティを維持しています。

---

## [v1.8.1] - 2026-12-08

### 🐛 バグ修正・改善 / Bug Fixes & Improvements

- **ユーザー向け Billing Usage API のリポジトリ名単体表記に対応** (#77)
  - `GET /users/{username}/settings/billing/usage` の `usageItems` で `repositoryName` が `owner/repo` 形式ではなくリポジトリ名単体（例: `"asabon.github.io"`）で返却されるケースにおいて、GraphQL の公開状態判定がスキップされ Public リポジトリ分も加算されてしまう不具合を修正しました。
  - `organizationName` またはアカウント名（`username` / `orgName`）でオーナーを自動補完して `owner/repo` 形式へ正規化するよう改善し、実レスポンス形式を用いた回帰テストを追加しました。

---

## [v1.8.0] - 2026-12-08

### 🚀 新機能 / Features

- **Actions Usage の集計から Public リポジトリの無料実行時間を除外** (#73, #74)
  - 従来のサマリー API（`billing/usage/summary`）に加え、明細版 Billing Usage API（`billing/usage`）と GraphQL のエイリアスクエリによる公開状態（`isPrivate`）一括判定を組み合わせ、**Public と確認できたリポジトリの無料実行時間を除外** して無料枠消費の実態に近い数値を表示するよう改善しました。
  - リポジトリの公開状態判定には PAT スコープおよび世代ガード付きのインメモリキャッシュ（TTL 30 分）を導入し、API レート制限の消費を抑えつつログアウト・手動更新時の安全性を確保しました。
  - 明細版 API が利用できない環境や公開判定失敗時は自動的に従来の `billing/usage/summary` へフォールバックし、リポジトリ名欠損・削除済み等の不明分は安全側として集計に含めます。
  - `ActionsUsage` カード上に集計状態バッジ（`Public 除外` / `Public 含む`）および除外された Public 分・総計の補足表示を追加しました。

### 📖 ドキュメント・開発基盤 / Documentation & Developer Experience

- **AI レビュー連携ワークフローと `agent-devflow` 設定の整備** (#72, #75)
  - PR の AI レビュー状態に応じて `ai: not-reviewed` / `ai: changes-requested` / `ai: approved` ラベルを自動更新する GitHub Actions ワークフロー（`.github/workflows/ai-review-status.yml`）を導入しました。
  - `agent-devflow` スキル用のプロジェクトバインディング設定（`.flow/agent-devflow/project.md`）を追加しました。

---

## [v1.7.0] - 2026-11-07

### 🚀 新機能 / Features

- **所有リポジトリの自動一括取得とスマート差分ポーリングの導入** (#68)
  - PAT 入力時やダッシュボード初期化時に、トークン権限でアクセス可能な所有リポジトリ（本人所有および所属 Organization）を GraphQL で自動一括取得し、手動でリポジトリ名を入力・登録する手間を解消しました。
  - 設定画面（⚙️）を刷新し、自動検出された所有リポジトリの個別監視トグル（有効 / 無効）と、他オーナーの外部リポジトリの追加・管理を分かりやすく分離しました。
  - GraphQL によるリポジトリのアクティビティ（最新コミット時刻・最終プッシュ時刻・Open PR 等）の一括検出と、前回ポーリングから変更のないリポジトリのワークフロー取得をスキップするスマート差分ポーリング機構を導入し、GitHub API レート制限の消費を大幅に削減しました。
- **README 用スクリーンショットの自動撮影スクリプトの追加** (#69)
  - デモモード（`?demo=true`）を活用して、ブラウザ自動操作（Puppeteer）により README 向けのプレビュー画像（簡易表示・詳細表示）を自動生成するスクリプト（`npm run capture-screenshots`）を導入しました。

### 🐛 バグ修正・改善 / Bug Fixes & Improvements

- **close 済み PR に紐づく Actions ワークフロー失敗の Attention 除外** (#70)
  - `Actions Status` カードにおいて、クローズまたはマージ済みの Pull Request に紐づく古いワークフロー失敗が Attention / Failed として未解決のまま残り続けてしまう問題を解消しました。
  - GraphQL による Open PR 一覧や REST API フォールバック、TTL 付きインメモリキャッシュ（60 秒）による PR 状態判定を導入し、アクティブな障害のみを精度高く抽出します。
  - `push` イベントのマージコミットなど、非 PR ワークフローの失敗が誤って除外されないよう判定ロジックを保護しました。

### 📖 ドキュメント・開発基盤 / Documentation & Developer Experience

- **スキル主導のリリース運用への刷新** (#64)
  - Release Drafter を廃止し、差分解析から `CHANGELOG.md`、Draft Release、PR 作成までを一気通貫で自動化するスキル主導のリリースフローに移行しました。
- **ローカル事前レビューの 2 段階化とテスト完全性ルールの制定** (#65, #66, #67)
  - PR 作成前の事前レビュースキルを 2 段階方式（自由推論による深掘り ＋ リポジトリ固有チェックリスト照合）に改善し、`local-review` に改称しました。
  - 実装都合による安易な既存テストの削除や緩和を厳禁とする単体テスト完全性ルール（`testing-integrity`）を制定しました。

---

## [v1.6.0] - 2026-11-07

### 🚀 新機能 / Features

- **GitHub セクション見出しの導入** (#62)
  - 将来的な他サービス連携を見据え、GitHub 関連カード群の上部に `GitHub` セクション見出しを新設し、ログイン中アカウント表示（`Logged in as @username`）と API レート制限残数をセクションヘッダーへ集約しました。
- **`Actions Status` カードの新設** (#62)
  - 監視対象リポジトリ群の GitHub Actions ワークフロー実行履歴を横断監視し、**「現在実行中（Running/Queued）」** および **「最新実行が失敗（Failed）のまま未解決」** のワークフローのみを自動抽出して表示する常設カードを追加しました。
  - 失敗していたワークフローが再実行（re-run）や後続コミット・後続タグで成功すると、一覧から自動で消えて `All Passed` になります。
  - 後続の実行や再実行が `cancelled` / `skipped` / `neutral` で終わった場合でも、成功するまでは直前の未解決の失敗ステータスを保持・復元します。
- **`Open PRs` カードの表示整理とサマリーバッジ仕様の統一** (#62)
  - 旧「監視対象リポジトリ」カードを `Open PRs` に改称し、Open PR が 0 件（かつエラーなし）のリポジトリサブカードを自動で非表示にしました。
  - 全カード（`Actions Usage` / `Self-hosted Runners` / `Actions Status` / `Open PRs`）のサマリーバッジを「状態別の件数表示（0件は非表示）＋全件正常時は `All ...` 表記」に統一しました。

### 🐛 バグ修正・改善 / Bug Fixes & Improvements

- リポジトリ PR 再取得エラー時に前回取得成功時の PR 一覧を消去せず保持し、エラーバナーと併記するよう改善 (#62)
- ログアウト後や重複リフレッシュ時に古い非同期リクエスト結果が画面を上書きしないよう世代管理を追加 (#62)
- 開閉可能なカードヘッダーのキーボード操作（`Enter` / `Space`）対応および `motion-safe:animate-spin` による視覚効果軽減対応 (#62)

### 📖 ドキュメント・開発基盤 / Documentation & Developer Experience

- 全カードのサマリーバッジ表示仕様を `docs/dev/ui-design.md` に明文化 (#62)
- AI 事前コードレビュースキル (`code-review`)、PR 指摘対応スキル (`address-review-comments`)、および開発ループ・指示チートシート (`docs/dev/release-flow.md`) を整備 (#62)

---

## [v1.5.6] - 2026-10-05

### 🚀 新機能 / Features

- 各カードの利用状況や異常シナリオをシミュレーションできるデバッグモード (`?debug=true`) の追加 (#59)

### 🐛 バグ修正 / Bug Fixes

- 簡易表示モードでエラー・障害発生時も自動展開せず手動操作でのみ開くよう改善 (#60)

---

## [v1.5.5] - 2026-10-04

### 🚀 新機能 / Features

- 監視リポジトリカードのサマリーバッジ表示を整理 (#55)

### 🐛 バグ修正 / Bug Fixes

- カードヘッダーのサマリーバッジ順を進行中・状態の順に統一 (#56)

### 📖 ドキュメント / Documentation

- PR の承認・マージをユーザー専任とするルールを `AGENTS.md` に追加 (#57)

---

## [v1.5.4] - 2026-10-01

### 🚀 新機能 / Features

- Actions 使用状況カードのサマリーバッジ表示を改善 (#51)

### 🧰 保守・ビルド・CI / Maintenance & Chore

- 一時ファイル用ディレクトリ（`scratch/`, `temp/`）を `.gitignore` に追加し CLI ルールを更新 (#53)

---

## [v1.5.3] - 2026-09-30

### ♻️ リファクタリング / Refactoring

- ダッシュボード機能のモジュール化と拡張基盤（Feature Module）の導入 (#46)

### 🐛 バグ修正 / Bug Fixes

- Self-hosted Runners カードのサマリーバッジ表示を整理 (#48)

---

## [v1.5.2] - 2026-09-23

### 🚀 新機能 / Features

- Self-hosted Runners カードのサマリーバッジ・表示モード連動を統一 (#42)
- Actions 使用状況カードの表示階層を監視リポジトリと統一し全体サマリーバッジを導入 (#41)

---

## [v1.5.1] - 2026-09-23

### 🚀 新機能 / Features

- GitHub Actions 使用状況でアカウント個別の開閉（折りたたみ・展開）に対応 (#39)

### 🐛 バグ修正 / Bug Fixes

- Self-hosted Runner のサマリー表示で実行中と待機中を排他集計するよう修正 (#38)

### 📖 ドキュメント / Documentation

- `v1.5.0` の機能追加と UI 改善に伴う `README.md` の更新 (#36)

---

## [v1.5.0] - 2026-09-23

### 🚀 新機能 / Features

- スマホ向け簡易表示モード（Compact Mode）と Actions 使用状況の常時並列表示の追加 (#34)

---

## [v1.4.0] - 2026-09-22

### 🐛 バグ修正 / Bug Fixes

- Actions 使用量の OS 消費倍率計算とカード表記・ツールチップの適正化 (#32)

---

## [v1.3.0] - 2026-09-22

### 🚀 新機能 / Features

- Actions 使用量カードのアカウント名明示と Organization 無料枠使用量の表示に対応 (#30)

---

## [v1.2.0] - 2026-09-22

### 🚀 新機能 / Features

- トークン不要のデモモード (`?demo=true`) の追加とプレビュー画像の掲載 (#28)
- Vitest による単体テスト基盤の導入と主要ロジック・コンポーネントテストの実装 (#27)

### 🐛 バグ修正 / Bug Fixes

- Actions 使用量カードの表示方針を整理し使用量・残量・単位表記を統一 (#25)

---

## [v1.1.0] - 2026-09-21

### 🚀 新機能 / Features

- 設定画面での監視リポジトリ表示順並び替え機能の追加 (#22)
- Actions 無料枠の日割りペース比較機能と本日目安ラインの追加 (#21)

---

## [v1.0.0] - 2026-09-21

### 🚀 新機能 / Features

- Self-hosted Runner 稼働状況監視のサポート（集約パネル & オプトイン設定） (#16)
- 自分のリポジトリからのワンクリック追加機能の実装 (#15)

### 📖 ドキュメント / Documentation

- ロードマップ整理と `.gitattributes` による改行コード (LF) の統一 (#17)

---

## [v0.2.0] - 2026-09-21

### 🐛 バグ修正 / Bug Fixes

- ヘッダーの API 残数表示ラベルとツールチップ説明の改善 (#11)
- Actions 使用量取得 API を新仕様（`billing/usage/summary`）に移行 (#10)
- Actions 使用量取得エンドポイント・スコープの修正とバージョン表示の追加 (#8)

### 📖 ドキュメント / Documentation

- ドキュメントの `user/`・`dev/` 再編と PAT セットアップガイドの追加 (#7)
- `README.md` に CI / Release バッジと本番デプロイ先 URL を追加 (#6)

---

## [v0.1.0] - 2026-09-19

### 🚀 新機能 / Features

- Phase 1 MVP ダッシュボード実装 (React 19 + TypeScript + Vite + Tailwind CSS) (#2)
- GitHub Actions CI およびリリース駆動 GitHub Pages CD ワークフローの構築 (#3, #4)
- 仕様ドキュメントの整理と `main` 直接コミット防止フックの追加 (#1)

