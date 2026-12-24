# TypeScript / React / UI レビューチェックリスト

`local-review` スキルの **Stage 2（プロジェクト固有ベースライン照合）** で確認する TypeScript・React コンポーネント・Tailwind CSS レイアウトのチェック項目です。
本リストは最低限のベースラインであり、レビュー範囲の上限ではありません（Stage 1 の自由推論を先に実施してください）。
CodeRabbit 等でプロジェクト固有規約や非自明な仕様に関する新たな指摘を受けた際は、既存項目への統合を優先しつつ本ファイルに還元してください。

---

## 1. 状態遷移・初期ロード・自動更新の整合性

- [ ] **初回ロード中（`isLoading=true`）の正常バッジ誤表示防止**:
  - データがまだ未取得で空配列（`[]`）のときに、`All Passed` や `0 PR`、`異常なし` などの「正常完了バッジ」がヘッダーやサマリーに表示されないか。
- [ ] **バックグラウンド自動更新（`isSilent=true`）時のちらつき防止**:
  - 定期ポーリング更新時に毎回 `isLoading: true` になって既存カード一覧がアンマウント（スピナー表示やアコーディオン開閉状態のリセット）されないか。既存データ保持時は `isLoading: false` を維持しているか。
- [ ] **部分失敗・警告（`warning` / `incompleteCoverage` / `systemError`）時の表示**:
  - 一部リポジトリや Organization の取得が失敗・スキップされた際、取得できた分だけで `All Passed` や `異常なし` と表示していないか（ヘッダー件数表示とポーリング対象の除外ポリシー、および「未取得」と「取得済み 0 件」の区別も一致させる）。
  - カード内のエラー/警告状態と、上部 `DashboardSummaryBar` の `FeatureAlert` / `systemError`（デバッグモードの `error` シナリオ含む）が一致しているか。
  - グローバルな認証エラー（401）で各 Feature 取得をスキップする際、同一エラーを各カードに重複設定していないか、また `isSummaryPending` の滞留や未更新の保持データ由来の古いアラート表示が起きていないか。
- [ ] **空状態（Empty State）とエラー状態の優先順位**:
  - 「0件のリポジトリは非表示」などのフィルタで、`error` を持つリポジトリまで非表示になっていないか（`pullRequests.length > 0 || Boolean(repo.error)`）。
  - 赤いエラーバナーの直下に、緑チェックマーク付きで「現在、失敗状態の項目はありません」という空状態メッセージが重複表示されないか。

---

## 2. 集約・ソート・データ変換ロジック

- [ ] **Map / Set 集約キーの衝突防止**:
  - 複数フィールドを文字列結合してキーを作る際、異なる属性値同士が衝突しないよう一意な ID（`workflowId ?? workflowName`）やスコーププレフィックス（`pr:${headBranch}` vs `workflow-latest`）を付与しているか。
- [ ] **進行中（Active / `in_progress`）状態の保護**:
  - 「同一ワークフローの最新実行のみを採用する」集約処理において、長時間実行中の古い `in_progress` Run が、後から開始して先に完了した `success` Run によって上書き・隠蔽されないか。
- [ ] **サマリーバッジの個数表示と `All` 表記・残余（Other）ラベルの整合性**:
  - 状態別個数バッジ（`Running`, `Failed`, `Passed` 等）を並記する際、すべてのアイテムが正常完了しているとき（`passedChecks === totalChecks` 等）のみ `All ...`（`All Passed`, `All Online`, `All 目安以下`）を表示し、一部が異なる状態のときは各状態の個数バッジ（0件は非表示）を色固定で並記しているか。
  - `total - passed - failed - running` のように残余（catch-all）をまとめて表示する際、`SKIPPED` 以外に `NEUTRAL`・`STALE`・`ACTION_REQUIRED` 等も含まれうる場合は、特定状態名（`Skipped`）ではなく中立的なラベル（`Other` 等）を使用しているか。
- [ ] **独立した並列非同期処理（`Promise.all`）の部分失敗耐性と前回データ保持**:
  - 複数リポジトリのデータを `Promise.all` で並列取得する際、1つのリポジトリの取得失敗で全体が reject されないよう、各要素の非同期処理内で `try / catch` してエラーレコードを返しているか。
  - 再取得失敗時に前回取得成功時のデータ（`pullRequests` 等）を空配列で上書き消去せず保持し、エラーバナーと併せて表示しているか。また、再取得エラーがある場合はサマリーバーやカードヘッダーで `異常なし` / `All Passed` と表示しないようガードしているか。
- [ ] **非同期リフレッシュの世代管理（Stale Refresh 破棄）**:
  - ログアウト後や重複リフレッシュ時に、古い非同期リクエストの完了結果が新しい React State を上書きしないよう、`refreshGenerationRef` 等で世代チェックを行っているか。
- [ ] **Feature Module 契約の遵守**:
  - 任意カード追加・変更時に `src/App.tsx` や `src/components/SettingsModal.tsx`、`src/features/registry.ts` に機能固有の分岐を追加していないか。

---

## 3. レスポンシブ UI・アクセシビリティ・Tailwind CSS レイアウト

- [ ] **アコーディオン開閉ヘッダーのキーボード操作対応**:
  - クリックで開閉するカードヘッダー（`div` 等）に `role="button"`、`tabIndex={0}`、`aria-expanded={!isCollapsed}`、および `Enter` / `Space` キーの `onKeyDown` ハンドラが設定されているか。
- [ ] **アニメーションの視差効果軽減（Reduced Motion）対応**:
  - スピナー等の回転アニメーションに `motion-safe:animate-spin` を使用し、OS の視覚効果軽減設定を尊重しているか。
- [ ] **モバイル幅（`sm:` 未満・360px幅）での横あふれ防止**:
  - `flex-wrap` コンテナ内の子要素に不要な `shrink-0` が付いて折り返しを阻害していないか。
  - ヘッダー右側のサマリーバッジ群など、複数バッジ（エラー＋Running＋Failed 等）が同時に並びうるコンテナに `flex-wrap` が指定されているか。
  - 可変長テキスト（リポジトリ名、ブランチ名、PR/Run タイトル）の親要素に `min-w-0`、テキスト要素に `truncate` または `break-all` が適切に設定されているか。
