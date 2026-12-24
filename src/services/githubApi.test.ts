import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  GitHubAuthError,
  clearRepositoryVisibilityCache,
  clearRepoRunnersCache,
  fetchActionsUsage,
  fetchOrgActionsUsage,
  fetchRepositoryPRs,
  fetchViewerOwnedRepositoriesAndPRs,
  selectActiveRepositoriesForPolling,
} from './githubApi';

describe('githubApi - Actions 使用量および倍率計算テスト', () => {
  const TEST_PAT = 'ghp_TEST_TOKEN_12345';
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    clearRepoRunnersCache();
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

  it('fetchViewerOwnedRepositoriesAndPRs は 1 回の GraphQL クエリで自分の全リポジトリを一括取得すること', async () => {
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
      },
      {
        owner: 'asabon',
        name: 'old-fork',
        fullName: 'asabon/old-fork',
        isPrivate: false,
        isFork: true,
        pushedAt: '2025-01-01T00:00:00Z', // 古いフォーク
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        owner: 'asabon',
        name: `recent-${i + 1}`,
        fullName: `asabon/recent-${i + 1}`,
        isPrivate: false,
        isFork: false,
        pushedAt: '2026-11-01T00:00:00Z',
      })),
      {
        owner: 'asabon',
        name: 'dormant-2023',
        fullName: 'asabon/dormant-2023',
        isPrivate: false,
        isFork: false,
        pushedAt: '2023-05-01T00:00:00Z', // 3年前の休眠リポジトリ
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

  it('fetchViewerOwnedRepositoriesAndPRs は HTTP 401 の場合に GitHubAuthError と分かりやすいメッセージを投げること', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 401 }));

    await expect(fetchViewerOwnedRepositoriesAndPRs(TEST_PAT)).rejects.toThrow(GitHubAuthError);
    await expect(fetchViewerOwnedRepositoriesAndPRs(TEST_PAT)).rejects.toThrow(
      'トークンが無効または有効期限切れです。設定（⚙️）から PAT を更新してください。'
    );
  });

  it('fetchRepositoryPRs は HTTP 401 の場合に GitHubAuthError と分かりやすいメッセージを投げること', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 401 }));

    await expect(fetchRepositoryPRs(TEST_PAT, 'owner', 'repo')).rejects.toThrow(GitHubAuthError);
    await expect(fetchRepositoryPRs(TEST_PAT, 'owner', 'repo')).rejects.toThrow(
      'トークンが無効または有効期限切れです。設定（⚙️）から PAT を更新してください。'
    );
  });
});
