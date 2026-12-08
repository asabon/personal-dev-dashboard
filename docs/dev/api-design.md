# GitHub API 設計 (API Design)

## 1. 概要

本アプリケーションは GitHub REST API と GraphQL API を併用し、最小限のリクエスト数で必要なデータを効率よく集約します。

---

## 2. API エンドポイント詳細

### 2.1 GitHub Actions 使用量取得 (REST API + GraphQL)

ユーザー個人および Organization の今月の GitHub Actions 使用状況を取得します。

> [!NOTE]
> **パブリックリポジトリの除外仕様**  
> サマリー API (`billing/usage/summary`) はパブリックリポジトリの無料実行時間も合算して返却するため、本アプリではまず明細版 API (`billing/usage?year={YYYY}&month={M}`) を優先して取得し、`repositoryName` ごとの公開状態 (`isPrivate`) を GraphQL のエイリアスクエリで一括判定・キャッシュします。  
> Public と確定できたリポジトリ（`isPrivate === false`）を除外して Private 分のみを集計（`aggregationMode: 'private-only'`）し、明細版 API や GraphQL 判定が利用できない場合は従来の `billing/usage/summary` へフォールバック（`aggregationMode: 'gross-fallback'`）します。

- **Primary Endpoint (明細版)**:
  - ユーザー: `GET https://api.github.com/users/{username}/settings/billing/usage?year={YYYY}&month={M}`
  - Organization: `GET https://api.github.com/organizations/{org}/settings/billing/usage?year={YYYY}&month={M}`
- **Fallback Endpoint (サマリー版)**:
  - `GET https://api.github.com/users/{username}/settings/billing/usage/summary?product=actions`
  - `GET https://api.github.com/organizations/{org}/settings/billing/usage/summary?product=actions`
- **権限 (Scopes)**: `user` (個人) / `admin:org` (Organization) — Classic PAT
- **Headers**:
  ```http
  Authorization: Bearer <PAT>
  Accept: application/vnd.github+json
  X-GitHub-Api-Version: 2022-11-28
  ```
- **レスポンス例**:
  ```json
  {
    "total_minutes_used": 1240,
    "total_paid_minutes_used": 0,
    "included_minutes": 2000,
    "minutes_used_breakdown": {
      "UBUNTU": 1100,
      "MACOS": 140,
      "WINDOWS": 0
    }
  }
  ```
- **集計仕様**:
  - `usageItems` 配列から各ランナー OS（Linux/Ubuntu, macOS, Windows）の実稼働時間を抽出。
  - GitHub Actions の課金・無料枠ルールに基づき、各 OS の消費倍率（**Ubuntu: 1倍、macOS: 10倍、Windows: 2倍**）を適用して無料枠換算使用量（`totalMinutesUsed`）を算出。
  - 内訳（`breakdown`）には各 OS の実稼働時間を保持。
- **更新頻度**: 15分〜30分おき（または手動リフレッシュ）。毎分更新する必要はないため、キャッシュしてレートリミットを節約します。

---

### 2.2 PR 一覧 & CI ステータス同時取得 (GraphQL API)

REST API で個別に runs を叩くのではなく、GraphQL の `statusCheckRollup` を用いて **「PR 情報 + その最新コミットで走っている全 Actions / Check 実行結果」を 1 リクエストで一括取得** します。

- **Endpoint**: `POST https://api.github.com/graphql`
- **Headers**:
  ```http
  Authorization: Bearer <PAT>
  Content-Type: application/json
  ```
- **Query 例**:
  ```graphql
  query GetRepositoryPRsAndChecks($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      nameWithOwner
      isPrivate
      pullRequests(first: 20, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          id
          number
          title
          url
          updatedAt
          author {
            login
            avatarUrl
          }
          headRefName
          commits(last: 1) {
            nodes {
              commit {
                oid
                abbreviatedOid
                statusCheckRollup {
                  state # SUCCESS, FAILURE, PENDING, EXPECTED
                  contexts(first: 20) {
                    nodes {
                      ... on CheckRun {
                        id
                        name
                        status # QUEUED, IN_PROGRESS, COMPLETED
                        conclusion # SUCCESS, FAILURE, NEUTRAL, CANCELLED, TIMED_OUT, ACTION_REQUIRED
                        detailsUrl
                      }
                      ... on StatusContext {
                        id
                        context
                        state # SUCCESS, PENDING, FAILURE, ERROR
                        targetUrl
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  ```

#### 自分の全リポジトリの一括取得 (`viewer.repositories`)

ログインユーザーが所有するリポジトリ（`affiliations: [OWNER], isArchived: false, first: 100`）については、設定画面での個別登録を不要とし、`viewer.repositories` クエリによって **1 回の GraphQL リクエストで全所有リポジトリの Open PR・CI 状態および最終更新日時 (`pushedAt` / `updatedAt`) を一括取得** します。指定された外部リポジトリのみ個別に `repository(owner, name)` クエリで取得します。

---

### 2.3 ユーザー情報取得 (認証検証用 REST API)

トークン入力時に有効性を検証し、ユーザー名を取得します。

- **Endpoint**: `GET https://api.github.com/user`
- **利用目的**:
  - トークンの疎通確認（無効ならエラー表示）
  - ユーザー名（`login`）の取得（Actions 使用量 API のパスパラメータに使用）

---

### 2.4 Actions ワークフロー実行履歴取得 (REST API)

監視対象リポジトリごとの直近の Actions ワークフロー実行履歴を取得し、`Actions Status` カードで横断集計します。

- **Endpoint**: `GET https://api.github.com/repos/{owner}/{repo}/actions/runs?per_page=30`
- **利用目的**:
  - PR 以外のトリガー（`push` マージ、タグ `release`、`schedule`、`workflow_dispatch` 等）も含めたワークフロー稼働状況の監視
  - 同一ワークフロー単位で最新実行状態を判定し、実行中（`in_progress` / `queued`）および未解決の失敗（`failure` / `timed_out` / `action_required` / `startup_failure`）を抽出表示
  - **close 済み PR の除外**: GraphQL で記録したリポジトリごとの Open PR 一覧と照合し、既に close / マージされた PR に紐づくワークフロー実行（失敗含む）は監視対象（Attention）から除外（過去に終了した PR の失敗残留を防止）
- **レート制限保護 & スマート差分ポーリング**:
  - 自動取得された所有リポジトリのうち、Open PR があるものや直近アクティブなリポジトリのみをポーリング対象に選出（長期間更新のない休眠リポジトリや古いフォークへの無駄なポーリングを除外）
  - **スマート差分スキップ**: GraphQL で取得した各リポジトリの `pushedAt` / `updatedAt` が前回取得時から変化しておらず、かつ進行中（`in_progress` / `queued`）の Run がない場合は、TTL（20秒）経過後であっても REST API 呼び出しをスキップ（最大10分間）し、定常時の無駄なポーリング通信をゼロに抑制
  - 短時間メモリキャッシュ（TTL 20秒）、最大20リポジトリまでの取得上限、および API 残数が 100 未満になった際の一時スキップ保護を実施

---

## 3. レートリミットとキャッシュ戦略

| API 種別 | 制限（PAT 認証時） | 本アプリの戦略 |
| :--- | :--- | :--- |
| **REST API** | 5,000 requests / hour | Actions使用量はローカルキャッシュ（有効期限15分）し、連続呼び出しを防ぐ |
| **GraphQL API** | 5,000 points / hour | エイリアスを活用して複数リポジトリを1リクエストに集約。自動更新は 60 秒間隔（または手動） |

- 各レスポンスヘッダー（`x-ratelimit-remaining`, `x-ratelimit-reset`）を監視し、残り枠が少なくなった場合は UI に警告を表示します。
