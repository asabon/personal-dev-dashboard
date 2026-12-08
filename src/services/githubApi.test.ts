import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  clearRepositoryVisibilityCache,
  clearWorkflowRunsCache,
  fetchActionsUsage,
  fetchAllWorkflowRuns,
  fetchOrgActionsUsage,
  fetchRepositoryWorkflowRuns,
  fetchViewerOwnedRepositoriesAndPRs,
  recordRepositoryActivity,
  selectActiveRepositoriesForPolling,
} from './githubApi';

describe('githubApi - Actions 使用量および倍率計算テスト', () => {
  const TEST_PAT = 'ghp_TEST_TOKEN_12345';
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    clearWorkflowRunsCache();
    clearRepositoryVisibilityCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('usageItems から OS 倍率（Ubuntu x1, macOS x10, Windows x2）を正しく適用して totalMinutesUsed を算出すること', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          timePeriod: { year: 2026, month: 9 },
          user: 'testuser',
          product: 'Actions',
          usageItems: [
            {
              product: 'Actions',
              sku: 'actions_linux',
              unitType: 'minutes',
              grossQuantity: 100,
            },
            {
              product: 'Actions',
              sku: 'actions_macos',
              unitType: 'minutes',
              grossQuantity: 10,
            },
            {
              product: 'Actions',
              sku: 'actions_windows',
              unitType: 'minutes',
              grossQuantity: 20,
            },
            {
              product: 'Actions',
              sku: 'actions_storage',
              unitType: 'gigabyte-hours',
              grossQuantity: 50, // 分数ではないので除外される
            },
          ],
        }),
        {
          status: 200,
          headers: new Headers({
            'x-ratelimit-remaining': '4999',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': '1700000000',
          }),
        }
      );
    });

    const result = await fetchActionsUsage(TEST_PAT, 'testuser');

    // 実稼働時間の内訳
    expect(result.breakdown.ubuntu).toBe(100);
    expect(result.breakdown.macOS).toBe(10);
    expect(result.breakdown.windows).toBe(20);

    // 倍率換算合計: 100 * 1 + 10 * 10 + 20 * 2 = 100 + 100 + 40 = 240分
    expect(result.totalMinutesUsed).toBe(240);
    expect(result.includedMinutes).toBe(2000);
    expect(result.usagePercentage).toBe(12); // 240 / 2000 = 12%
    expect(result.accountName).toBe('testuser');
    expect(result.accountType).toBe('user');
  });

  it('Organization の場合も正しく倍率計算が行われ accountType が org になること', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          usageItems: [
            {
              product: 'Actions',
              sku: 'actions_linux',
              unitType: 'minutes',
              grossQuantity: 200,
            },
          ],
        }),
        { status: 200 }
      );
    });

    const result = await fetchOrgActionsUsage(TEST_PAT, 'test-org');

    expect(result.breakdown.ubuntu).toBe(200);
    expect(result.totalMinutesUsed).toBe(200);
    expect(result.accountName).toBe('test-org');
    expect(result.accountType).toBe('org');
  });

  it('明細版 Billing API と GraphQL isPrivate 判定により Public リポジトリ分を除外して Private のみ集計すること', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        return new Response(
          JSON.stringify({
            usageItems: [
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 120,
                repositoryName: 'testuser/private-app',
              },
              {
                product: 'Actions',
                sku: 'Actions macOS',
                unitType: 'minutes',
                quantity: 5,
                repositoryName: 'testuser/private-app',
              },
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 800,
                repositoryName: 'testuser/public-oss',
              },
              {
                product: 'Packages',
                sku: 'Packages Storage',
                unitType: 'gigabyte-hours',
                quantity: 10,
                repositoryName: 'testuser/private-app',
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === 'https://api.github.com/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              repo0: { isPrivate: true },
              repo1: { isPrivate: false },
            },
          }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const result = await fetchActionsUsage(TEST_PAT, 'testuser');

    // Private 分のみ: Linux 120*1 + macOS 5*10 = 170分
    expect(result.totalMinutesUsed).toBe(170);
    expect(result.breakdown).toEqual({ ubuntu: 120, macOS: 5, windows: 0 });
    expect(result.aggregationMode).toBe('private-only');
    expect(result.publicMinutesExcluded).toBe(800);
    expect(result.grossTotalMinutesUsed).toBe(970);
    expect(result.usagePercentage).toBe(9); // 170 / 2000 = 8.5 -> 9%

    // 2 回目はリポジトリ公開状態キャッシュが効くため GraphQL を呼ばない
    await fetchActionsUsage(TEST_PAT, 'testuser');
    let graphQlCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === 'https://api.github.com/graphql'
    );
    expect(graphQlCalls).toHaveLength(1);

    // 異なる PAT では別ユーザー/別権限の可能性があるためキャッシュを使わず GraphQL を再実行する
    await fetchActionsUsage('ghp_ANOTHER_TOKEN_99999', 'testuser');
    graphQlCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === 'https://api.github.com/graphql'
    );
    expect(graphQlCalls).toHaveLength(2);
  });

  it('削除済みリポジトリ（GraphQL null）や repositoryName 欠損項目は安全側として集計に含めること', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        return new Response(
          JSON.stringify({
            usageItems: [
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 100,
                repositoryName: 'testuser/deleted-repo',
              },
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 50,
                // repositoryName なし
              },
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 300,
                repositoryName: 'testuser/public-repo',
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === 'https://api.github.com/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              repo0: null, // deleted-repo
              repo1: { isPrivate: false }, // public-repo
            },
          }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await fetchActionsUsage(TEST_PAT, 'testuser');

    // deleted-repo (100) + repositoryName 欠損 (50) = 150分が含まれ、public-repo (300) のみ除外
    expect(result.totalMinutesUsed).toBe(150);
    expect(result.publicMinutesExcluded).toBe(300);
    expect(result.aggregationMode).toBe('private-only');
  });

  it('明細版 API が 403/404 の場合は従来の /usage/summary へフォールバックし gross-fallback になること', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      if (url.includes('/settings/billing/usage/summary?product=actions')) {
        return new Response(
          JSON.stringify({
            usageItems: [
              {
                product: 'Actions',
                sku: 'actions_linux',
                unitType: 'minutes',
                grossQuantity: 450,
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const result = await fetchActionsUsage(TEST_PAT, 'testuser');

    expect(result.totalMinutesUsed).toBe(450);
    expect(result.aggregationMode).toBe('gross-fallback');
  });

  it('GraphQL 公開判定が失敗した場合は全体エラーにせず gross-fallback として集計すること', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        return new Response(
          JSON.stringify({
            usageItems: [
              {
                product: 'Actions',
                sku: 'Actions Linux',
                unitType: 'minutes',
                quantity: 250,
                repositoryName: 'testuser/some-repo',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.github.com/graphql') {
        return new Response('Internal Server Error', { status: 500 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await fetchActionsUsage(TEST_PAT, 'testuser');

    expect(result.totalMinutesUsed).toBe(250);
    expect(result.aggregationMode).toBe('gross-fallback');
  });

  it('明細取得中にキャッシュクリアされた場合、完了後の公開設定がキャッシュへ書き込まれないこと', async () => {
    let resolveBilling!: (res: Response) => void;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        if (fetchMock.mock.calls.filter((c) => String(c[0]).includes('/settings/billing/usage?')).length === 1) {
          return new Promise<Response>((resolve) => {
            resolveBilling = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              usageItems: [
                {
                  product: 'Actions',
                  sku: 'Actions Linux',
                  unitType: 'minutes',
                  quantity: 100,
                  repositoryName: 'testuser/private-repo',
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      if (url === 'https://api.github.com/graphql') {
        return Promise.resolve(
          new Response(JSON.stringify({ data: { repo0: { isPrivate: true } } }), { status: 200 })
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const pending = fetchActionsUsage(TEST_PAT, 'testuser');
    // 明細 API 待機中にログアウト等でキャッシュクリアが発生したケース
    clearRepositoryVisibilityCache();
    resolveBilling(
      new Response(
        JSON.stringify({
          usageItems: [
            {
              product: 'Actions',
              sku: 'Actions Linux',
              unitType: 'minutes',
              quantity: 100,
              repositoryName: 'testuser/private-repo',
            },
          ],
        }),
        { status: 200 }
      )
    );
    await pending;

    // 世代が変わっていたためキャッシュには保存されず、次の呼び出しで GraphQL が再度実行される
    await fetchActionsUsage(TEST_PAT, 'testuser');
    const graphQlCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === 'https://api.github.com/graphql'
    );
    expect(graphQlCalls).toHaveLength(2);
  });

  it('repositoryName がオーナー名なしの単体表記でも accountName / organizationName で補完して Public 除外できること', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/billing/usage?')) {
        return new Response(
          JSON.stringify({
            usageItems: [
              {
                product: 'actions',
                sku: 'Actions storage',
                unitType: 'GigabyteHours',
                quantity: 0.06,
                repositoryName: 'csv-graph-generator',
              },
              {
                product: 'actions',
                sku: 'Actions Linux',
                unitType: 'Minutes',
                quantity: 25.0,
                repositoryName: 'asabon.github.io',
              },
              {
                product: 'actions',
                sku: 'Actions Linux',
                unitType: 'Minutes',
                quantity: 40.0,
                repositoryName: 'private-tool',
              },
              {
                product: 'actions',
                sku: 'Actions Linux',
                unitType: 'Minutes',
                quantity: 10.0,
                organizationName: 'custom-org',
                repositoryName: 'org-public-repo',
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.variables).toEqual({
          owner0: 'asabon',
          name0: 'asabon.github.io',
          owner1: 'asabon',
          name1: 'private-tool',
          owner2: 'custom-org',
          name2: 'org-public-repo',
        });
        return new Response(
          JSON.stringify({
            data: {
              repo0: { isPrivate: false },
              repo1: { isPrivate: true },
              repo2: { isPrivate: false },
            },
          }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const result = await fetchActionsUsage(TEST_PAT, 'asabon');

    expect(result.aggregationMode).toBe('private-only');
    expect(result.totalMinutesUsed).toBe(40);
    expect(result.publicMinutesExcluded).toBe(35);
    expect(result.grossTotalMinutesUsed).toBe(75);
  });

  it('fetchRepositoryWorkflowRuns は過去の累積 total_count が perPage を超えていても正常取得時は incompleteCoverage を false にすること', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          total_count: 450,
          workflow_runs: Array.from({ length: 30 }, (_, i) => ({
            id: i + 1,
            workflow_id: 10,
            name: 'CI',
            display_title: `Run ${i + 1}`,
            run_number: 450 - i,
            event: 'push',
            status: 'completed',
            conclusion: 'success',
            html_url: `https://github.com/asabon/personal-dev-dashboard/actions/runs/${i + 1}`,
            head_branch: 'main',
            head_sha: '1234567890abcdef',
            actor: { login: 'asabon', avatar_url: '' },
            created_at: '2026-09-25T10:00:00Z',
            updated_at: '2026-09-25T10:05:00Z',
          })),
        }),
        { status: 200 }
      );
    });

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard',
      30
    );

    expect(result.runs).toHaveLength(30);
    expect(result.incompleteCoverage).toBe(false);
    expect(result.warning).toBeUndefined();
  });

  it('fetchAllWorkflowRuns は20リポジトリを超える場合に超過分をスキップし incompleteCoverage と警告を返すこと', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          total_count: 1,
          workflow_runs: [],
        }),
        { status: 200 }
      );
    });

    const repos = Array.from({ length: 22 }, (_, i) => `owner/repo-${i + 1}`);
    const result = await fetchAllWorkflowRuns(TEST_PAT, repos, 10);

    expect(result.incompleteCoverage).toBe(true);
    expect(result.warning).toContain('先頭 20 リポジトリのみ');
    expect(result.warning).toContain('残り 2 件をスキップ');
  });

  it('fetchRepositoryWorkflowRuns は再実行 (run_attempt > 1) が cancelled の場合に直前の試行から failure を復元すること', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/attempts/1')) {
        return new Response(
          JSON.stringify({
            id: 777,
            run_attempt: 1,
            status: 'completed',
            conclusion: 'failure',
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          total_count: 1,
          workflow_runs: [
            {
              id: 777,
              workflow_id: 10,
              name: 'CI',
              display_title: 'Rerun cancelled after failure',
              run_number: 50,
              run_attempt: 2,
              event: 'push',
              status: 'completed',
              conclusion: 'cancelled',
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/777',
              head_branch: 'main',
              head_sha: '1234567890abcdef',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-09-25T10:00:00Z',
              updated_at: '2026-09-25T10:10:00Z',
            },
          ],
        }),
        { status: 200 }
      );
    });

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard',
      30
    );

    expect(result.runs).toHaveLength(1);
    expect(result.runs[0].conclusion).toBe('failure');
  });

  it('fetchRepositoryWorkflowRuns は再実行前の試行取得が失敗またはレート制限残数不足の場合に incompleteCoverage と warning を返すこと', async () => {
    clearWorkflowRunsCache();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/attempts/1')) {
        return new Response('Server Error', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          total_count: 1,
          workflow_runs: [
            {
              id: 888,
              workflow_id: 10,
              name: 'CI',
              display_title: 'Rerun cancelled with lookup failure',
              run_number: 51,
              run_attempt: 2,
              event: 'push',
              status: 'completed',
              conclusion: 'cancelled',
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/888',
              head_branch: 'main',
              head_sha: '1234567890abcdef',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-09-25T10:00:00Z',
              updated_at: '2026-09-25T10:10:00Z',
            },
          ],
        }),
        { status: 200 }
      );
    });

    const failedLookupResult = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard',
      30
    );

    expect(failedLookupResult.incompleteCoverage).toBe(true);
    expect(failedLookupResult.warning).toContain('再実行前の試行履歴の取得に失敗しました');

    // レート制限残数が少ない場合（remaining < 100）も incompleteCoverage になること
    clearWorkflowRunsCache();
    const resetEpoch = Math.floor((Date.now() + 600_000) / 1000);
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          total_count: 1,
          workflow_runs: [
            {
              id: 889,
              workflow_id: 10,
              name: 'CI',
              display_title: 'Rerun cancelled with low rate limit',
              run_number: 52,
              run_attempt: 2,
              event: 'push',
              status: 'completed',
              conclusion: 'cancelled',
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/889',
              head_branch: 'main',
              head_sha: '1234567890abcdef',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-09-25T10:00:00Z',
              updated_at: '2026-09-25T10:10:00Z',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '50',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(resetEpoch),
          },
        }
      );
    });

    const lowRateLimitResult = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard',
      30
    );

    expect(lowRateLimitResult.incompleteCoverage).toBe(true);
    expect(lowRateLimitResult.warning).toContain('レート制限残数が少ないため');
  });

  it('fetchViewerOwnedRepositoriesAndPRs は 1 回の GraphQL クエリで自分の全リポジトリと Open PR を一括取得すること', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          data: {
            viewer: {
              repositories: {
                nodes: [
                  {
                    name: 'personal-dev-dashboard',
                    nameWithOwner: 'asabon/personal-dev-dashboard',
                    isPrivate: false,
                    isFork: false,
                    pushedAt: '2026-11-07T10:00:00Z',
                    updatedAt: '2026-11-07T10:05:00Z',
                    owner: { login: 'asabon' },
                    pullRequests: {
                      nodes: [
                        {
                          id: 'pr-10',
                          number: 10,
                          title: 'feat: smart polling',
                          url: 'https://github.com/asabon/personal-dev-dashboard/pull/10',
                          updatedAt: '2026-11-07T10:00:00Z',
                          headRefName: 'feature/smart-polling',
                          author: { login: 'asabon', avatarUrl: '' },
                          commits: {
                            nodes: [
                              {
                                commit: {
                                  oid: 'abcdef1234567',
                                  abbreviatedOid: 'abcdef1',
                                  statusCheckRollup: {
                                    state: 'SUCCESS',
                                    contexts: { nodes: [] },
                                  },
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock;

    const repos = await fetchViewerOwnedRepositoriesAndPRs(TEST_PAT);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(repos).toHaveLength(1);
    expect(repos[0].fullName).toBe('asabon/personal-dev-dashboard');
    expect(repos[0].pushedAt).toBe('2026-11-07T10:00:00Z');
    expect(repos[0].pullRequests).toHaveLength(1);
    expect(repos[0].pullRequests[0].overallCiState).toBe('SUCCESS');
  });

  it('スマート差分スキップ: TTL 経過後でもリポジトリの pushedAt/updatedAt が変化しておらず進行中 Run がない場合は API 通信をスキップすること', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-07T10:00:00Z'));
      clearWorkflowRunsCache();
      recordRepositoryActivity(
        TEST_PAT,
        'asabon/personal-dev-dashboard',
        '2026-11-07T09:00:00Z',
        '2026-11-07T09:05:00Z'
      );

      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 1001,
                workflow_id: 10,
                name: 'CI',
                display_title: 'Initial run',
                run_number: 1,
                event: 'push',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/1001',
                head_branch: 'main',
                head_sha: '1234567890abcdef',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T09:00:00Z',
                updated_at: '2026-11-07T09:02:00Z',
              },
            ],
          }),
          { status: 200 }
        );
      });
      globalThis.fetch = fetchMock;

      // 初回取得: API が 1 回呼ばれる
      const first = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(first.runs).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 1分経過（通常の 20秒 TTL は経過済み）だが、pushedAt/updatedAt は変化なし
      vi.advanceTimersByTime(60 * 1000);
      const second = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(second.runs).toHaveLength(1);
      // 無駄なポーリングが発生せず、fetch 回数は 1 回のままであること
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 新しい Push が発生して pushedAt が更新された場合は API を再取得すること
      recordRepositoryActivity(
        TEST_PAT,
        'asabon/personal-dev-dashboard',
        '2026-11-07T10:01:30Z',
        '2026-11-07T10:01:30Z'
      );
      await fetchRepositoryWorkflowRuns(TEST_PAT, 'asabon', 'personal-dev-dashboard');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('スマート差分スキップ: 前回取得結果に失敗 Run が含まれる場合は Re-run 解消を検知するためスキップせず再取得すること', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-07T10:00:00Z'));
      clearWorkflowRunsCache();
      recordRepositoryActivity(
        TEST_PAT,
        'asabon/personal-dev-dashboard',
        '2026-11-07T09:00:00Z',
        '2026-11-07T09:05:00Z'
      );

      let conclusion: 'failure' | 'success' = 'failure';
      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 2001,
                workflow_id: 10,
                name: 'CI',
                display_title: 'Run with rerun',
                run_number: 2,
                event: 'push',
                status: 'completed',
                conclusion,
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/2001',
                head_branch: 'main',
                head_sha: '1234567890abcdef',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T09:00:00Z',
                updated_at: '2026-11-07T09:02:00Z',
              },
            ],
          }),
          { status: 200 }
        );
      });
      globalThis.fetch = fetchMock;

      // 初回取得: failure
      const first = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(first.runs[0].conclusion).toBe('failure');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // GitHub 上で Re-run されて success に変わった（pushedAt は変化なし）
      conclusion = 'success';
      vi.advanceTimersByTime(60 * 1000);

      const second = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(second.runs[0].conclusion).toBe('success');
    } finally {
      vi.useRealTimers();
    }
  });

  it('selectActiveRepositoriesForPolling は外部指定リポジトリと直近アクティブな所有リポジトリのみを選出し休眠リポジトリを除外すること', () => {
    const nowMs = new Date('2026-11-07T12:00:00Z').getTime();
    const ownedProjects = [
      {
        owner: 'asabon',
        name: 'active-repo',
        fullName: 'asabon/active-repo',
        isPrivate: false,
        isFork: false,
        pushedAt: '2026-11-06T12:00:00Z', // 1日前
        pullRequests: [],
      },
      {
        owner: 'asabon',
        name: 'old-fork',
        fullName: 'asabon/old-fork',
        isPrivate: false,
        isFork: true,
        pushedAt: '2025-01-01T00:00:00Z', // 古いフォーク（Open PR なし）
        pullRequests: [],
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        owner: 'asabon',
        name: `recent-${i + 1}`,
        fullName: `asabon/recent-${i + 1}`,
        isPrivate: false,
        isFork: false,
        pushedAt: '2026-11-01T00:00:00Z',
        pullRequests: [],
      })),
      {
        owner: 'asabon',
        name: 'dormant-2023',
        fullName: 'asabon/dormant-2023',
        isPrivate: false,
        isFork: false,
        pushedAt: '2023-05-01T00:00:00Z', // 3年前の休眠リポジトリ
        pullRequests: [],
      },
    ];

    const selected = selectActiveRepositoriesForPolling(
      ownedProjects,
      ['external-org/api-server'],
      20,
      nowMs
    );

    expect(selected[0]).toBe('external-org/api-server');
    expect(selected).toContain('asabon/active-repo');
    expect(selected).not.toContain('asabon/old-fork');
    expect(selected).not.toContain('asabon/dormant-2023');
  });

  it('fetchRepositoryWorkflowRuns は Open PR 一覧に含まれる PR 実行を open、含まれない PR 実行を closed として判定すること', async () => {
    clearWorkflowRunsCache();
    // PR #27 を Open PR として記録
    recordRepositoryActivity(
      TEST_PAT,
      'asabon/personal-dev-dashboard',
      '2026-11-07T10:00:00Z',
      '2026-11-07T10:00:00Z',
      [
        {
          id: 'pr-27',
          number: 27,
          title: 'feat: new feature',
          url: 'https://github.com/asabon/personal-dev-dashboard/pull/27',
          updatedAt: '2026-11-07T10:00:00Z',
          author: { login: 'asabon', avatarUrl: '' },
          headBranch: 'feat/branch-27',
          headSha: 'abc1234',
          shortSha: 'abc1234',
          overallCiState: 'SUCCESS',
          checks: [],
        },
      ]
    );

    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          total_count: 2,
          workflow_runs: [
            {
              id: 801,
              workflow_id: 10,
              name: 'CI',
              display_title: 'feat: PR 27 update',
              run_number: 10,
              event: 'pull_request',
              status: 'completed',
              conclusion: 'success',
              pull_requests: [{ number: 27 }],
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/801',
              head_branch: 'feat/branch-27',
              head_sha: 'abc1234',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-11-07T10:00:00Z',
              updated_at: '2026-11-07T10:05:00Z',
            },
            {
              id: 802,
              workflow_id: 10,
              name: 'CI',
              display_title: 'fix: PR 26 old fix',
              run_number: 9,
              event: 'pull_request',
              status: 'completed',
              conclusion: 'failure',
              pull_requests: [{ number: 26 }],
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/802',
              head_branch: 'fix/branch-26',
              head_sha: 'def5678',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-11-07T09:00:00Z',
              updated_at: '2026-11-07T09:05:00Z',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        }
      );
    });

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(2);
    const run27 = result.runs.find((r) => r.pullRequestNumber === 27);
    const run26 = result.runs.find((r) => r.pullRequestNumber === 26);
    expect(run27?.pullRequestState).toBe('open');
    expect(run26?.pullRequestState).toBe('closed');
  });

  it('event: "push" の実行にマージ元 PR 情報 (pull_requests) が含まれていても pullRequestState を closed と誤認せず undefined のまま保持すること', async () => {
    clearWorkflowRunsCache();
    recordRepositoryActivity(
      TEST_PAT,
      'asabon/personal-dev-dashboard',
      '2026-11-07T10:00:00Z',
      '2026-11-07T10:00:00Z',
      [] // Open PR なし（PR #26 は既にマージ済み）
    );

    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          total_count: 1,
          workflow_runs: [
            {
              id: 999,
              workflow_id: 10,
              name: 'Main CI',
              display_title: 'Merge pull request #26 from feature/pr-26',
              run_number: 100,
              event: 'push',
              status: 'completed',
              conclusion: 'failure',
              pull_requests: [{ number: 26 }], // GitHub API がマージ元 PR を含めて返すケース
              html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/999',
              head_branch: 'main',
              head_sha: 'mainsha123',
              actor: { login: 'asabon', avatar_url: '' },
              created_at: '2026-11-07T10:00:00Z',
              updated_at: '2026-11-07T10:05:00Z',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        }
      );
    });

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(1);
    const mainRun = result.runs[0];
    // push イベントのため pullRequestState は closed ではなく undefined であること
    expect(mainRun.pullRequestState).toBeUndefined();
    expect(mainRun.pullRequestNumber).toBeUndefined();
    expect(mainRun.conclusion).toBe('failure');
  });

  it('スマート差分スキップ: close 済み PR の失敗 Run が含まれていても他の Run が成功していればポーリングがスキップされること', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-07T10:00:00Z'));
      clearWorkflowRunsCache();
      recordRepositoryActivity(
        TEST_PAT,
        'asabon/personal-dev-dashboard',
        '2026-11-07T09:00:00Z',
        '2026-11-07T09:00:00Z',
        [] // Open PR なし（PR #26 は既に close 済み）
      );

      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            total_count: 2,
            workflow_runs: [
              {
                id: 901,
                workflow_id: 10,
                name: 'CI',
                display_title: 'main build',
                run_number: 20,
                event: 'push',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/901',
                head_branch: 'main',
                head_sha: '1111111',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T09:00:00Z',
                updated_at: '2026-11-07T09:05:00Z',
              },
              {
                id: 902,
                workflow_id: 10,
                name: 'CI',
                display_title: 'closed PR build',
                run_number: 19,
                event: 'pull_request',
                status: 'completed',
                conclusion: 'failure',
                pull_requests: [{ number: 26 }],
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/902',
                head_branch: 'feature/pr-26',
                head_sha: '2222222',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T08:00:00Z',
                updated_at: '2026-11-07T08:05:00Z',
              },
            ],
          }),
          { status: 200 }
        );
      });
      globalThis.fetch = fetchMock;

      // 初回取得
      const first = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(first.runs).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 1分経過。activityAt に変化なし。
      // PR #26 の失敗は closed PR のものであるため、未解決失敗とみなされずスキップされること
      vi.advanceTimersByTime(60 * 1000);
      const second = await fetchRepositoryWorkflowRuns(
        TEST_PAT,
        'asabon',
        'personal-dev-dashboard'
      );
      expect(second.runs).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('PR-state fallback: recordedActivity が未記録の場合に REST API (/pulls/{number}) から状態を補完すること', async () => {
    clearWorkflowRunsCache();
    // recordedActivity を記録しない状態で呼び出す

    const fetchMock = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/actions/runs')) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 950,
                workflow_id: 10,
                name: 'CI',
                display_title: 'PR test build',
                run_number: 1,
                event: 'pull_request',
                status: 'completed',
                conclusion: 'failure',
                pull_requests: [{ number: 42 }],
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/950',
                head_branch: 'feature/pr-42',
                head_sha: 'sha42',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T08:00:00Z',
                updated_at: '2026-11-07T08:05:00Z',
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'x-ratelimit-remaining': '4900',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
            },
          }
        );
      }
      if (url.includes('/pulls/42')) {
        return new Response(JSON.stringify({ state: 'closed' }), {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '4899',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(1);
    expect(result.runs[0].pullRequestState).toBe('closed');
    // runs API と pulls/42 API の計2回呼ばれること
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('PR-state fallback: recordedActivity の Open PR 数が上限 (20件) に達している場合に REST API を呼び出して判定すること', async () => {
    clearWorkflowRunsCache();
    // 20件のダミー Open PR (PR #1..#20) を記録
    const openPrs = Array.from({ length: 20 }, (_, i) => ({
      id: `pr-${i + 1}`,
      number: i + 1,
      title: `PR ${i + 1}`,
      url: `https://github.com/asabon/personal-dev-dashboard/pull/${i + 1}`,
      updatedAt: '2026-11-07T10:00:00Z',
      author: { login: 'asabon', avatarUrl: '' },
      headBranch: `feature/pr-${i + 1}`,
      headSha: `sha-${i + 1}`,
      shortSha: `sha-${i + 1}`,
      overallCiState: 'SUCCESS' as const,
      checks: [],
    }));

    recordRepositoryActivity(
      TEST_PAT,
      'asabon/personal-dev-dashboard',
      '2026-11-07T10:00:00Z',
      '2026-11-07T10:00:00Z',
      openPrs
    );

    const fetchMock = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/actions/runs')) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 960,
                workflow_id: 10,
                name: 'CI',
                display_title: 'PR 21 build',
                run_number: 1,
                event: 'pull_request',
                status: 'completed',
                conclusion: 'failure',
                pull_requests: [{ number: 21 }], // 21件目の PR
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/960',
                head_branch: 'feature/pr-21',
                head_sha: 'sha21',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T08:00:00Z',
                updated_at: '2026-11-07T08:05:00Z',
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'x-ratelimit-remaining': '4900',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
            },
          }
        );
      }
      if (url.includes('/pulls/21')) {
        return new Response(JSON.stringify({ state: 'open' }), {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '4899',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(1);
    // 上限20件のため即座に closed と決め打ちせず、REST API の結果から open と判定されること
    expect(result.runs[0].pullRequestState).toBe('open');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('PR-state fallback: pullRequestNumber がなく head_branch のみの場合に /pulls?head=... から PR 状態を補完すること', async () => {
    clearWorkflowRunsCache();

    const fetchMock = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/actions/runs')) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 970,
                workflow_id: 10,
                name: 'CI',
                display_title: 'Fork PR build without pr number',
                run_number: 1,
                event: 'pull_request',
                status: 'completed',
                conclusion: 'failure',
                pull_requests: [], // PR 番号なし（フォーク PR 等）
                head_repository: { full_name: 'contributor/personal-dev-dashboard' },
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/970',
                head_branch: 'feature/fork-fix',
                head_sha: 'forksha123',
                actor: { login: 'contributor', avatar_url: '' },
                created_at: '2026-11-07T08:00:00Z',
                updated_at: '2026-11-07T08:05:00Z',
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'x-ratelimit-remaining': '4900',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
            },
          }
        );
      }
      if (url.includes('/pulls?head=contributor%3Afeature%2Ffork-fix')) {
        return new Response(JSON.stringify([{ state: 'open' }]), {
          status: 200,
          headers: {
            'x-ratelimit-remaining': '4899',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(1);
    expect(result.runs[0].pullRequestState).toBe('open');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('PR-state fallback: PR 状態取得 API が 500 エラーを返した場合に incompleteCoverage と warning を設定すること', async () => {
    clearWorkflowRunsCache();

    const fetchMock = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/actions/runs')) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              {
                id: 980,
                workflow_id: 10,
                name: 'CI',
                display_title: 'PR error test',
                run_number: 1,
                event: 'pull_request',
                status: 'completed',
                conclusion: 'failure',
                pull_requests: [{ number: 99 }],
                html_url: 'https://github.com/asabon/personal-dev-dashboard/actions/runs/980',
                head_branch: 'feature/pr-99',
                head_sha: 'sha99',
                actor: { login: 'asabon', avatar_url: '' },
                created_at: '2026-11-07T08:00:00Z',
                updated_at: '2026-11-07T08:05:00Z',
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'x-ratelimit-remaining': '4900',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
            },
          }
        );
      }
      if (url.includes('/pulls/99')) {
        return new Response('Internal Server Error', {
          status: 500,
          headers: {
            'x-ratelimit-remaining': '4899',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    globalThis.fetch = fetchMock;

    const result = await fetchRepositoryWorkflowRuns(
      TEST_PAT,
      'asabon',
      'personal-dev-dashboard'
    );

    expect(result.runs).toHaveLength(1);
    expect(result.runs[0].pullRequestState).toBeUndefined();
    expect(result.incompleteCoverage).toBe(true);
    expect(result.warning).toContain('Pull Request 状態の取得に失敗しました (500)');
  });
});
