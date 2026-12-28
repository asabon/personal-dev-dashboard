import { useState, useEffect, useCallback, useRef } from 'react';
import { FolderGit2, AlertCircle, ShieldCheck } from 'lucide-react';
import type {
  AppSettings,
  DashboardState,
  RepositoryDashboardData,
} from './types';
import { loadSettings, saveSettings, clearSettings, createDefaultSettings } from './services/storage';
import {
  GitHubAuthError,
  clearRepositoryVisibilityCache,
  clearRepoRunnersCache,
  fetchRepositoryPRs,
  fetchViewerOwnedRepositoriesAndPRs,
  getLatestRateLimit,
  selectActiveRepositoriesForPolling,
} from './services/githubApi';
import { Header } from './components/Header';
import { DashboardSummaryBar } from './components/DashboardSummaryBar';
import { SettingsModal } from './components/SettingsModal';
import { OnboardingModal } from './components/OnboardingModal';
import { dashboardFeatures, isFeatureEnabled } from './features/registry';
import type { FeatureDataState } from './features/types';
import {
  DEMO_SETTINGS,
  DEMO_PROJECTS,
} from './data/mockData';
import { DebugBar } from './components/DebugBar';
import {
  RATE_LIMIT_DEBUG_SCENARIOS,
  type OverallDebugPreset,
} from './data/coreDebugScenarios';

const VIEW_MODE_STORAGE_KEY = 'dashboard_view_mode';

/**
 * Personal Dev Dashboard のルートアプリケーションコンポーネント
 */
export function App() {
  const isDemoMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === 'true';
  const isDebugMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === 'true';
  const isMockMode = isDemoMode || isDebugMode;

  const [settings, setSettings] = useState<AppSettings>(() => {
    if (isMockMode) return DEMO_SETTINGS;
    return loadSettings();
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [hasFetchedRepos, setHasFetchedRepos] = useState(isMockMode);
  const [isAuthError, setIsAuthError] = useState(false);
  const [pendingRecoveryFeatureIds, setPendingRecoveryFeatureIds] = useState<string[]>([]);

  // 表示モード（簡易 / 詳細）。デフォルトはスマホ・タブレット幅なら compact、PCなら expanded
  const [viewMode, setViewMode] = useState<'compact' | 'expanded'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === 'compact' || saved === 'expanded') {
        return saved;
      }
      if (window.innerWidth < 768) {
        return 'compact';
      }
    }
    return 'expanded';
  });

  const handleToggleViewMode = () => {
    setViewMode((prev) => {
      const next = prev === 'compact' ? 'expanded' : 'compact';
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
        } catch {
          // localStorage 使用不可時は何もしない
        }
      }
      return next;
    });
  };

  const [state, setState] = useState<DashboardState>(() => {
    if (isDebugMode) {
      const initialRateLimit = RATE_LIMIT_DEBUG_SCENARIOS.find((s) => s.id === 'healthy') ?? RATE_LIMIT_DEBUG_SCENARIOS[0];
      return {
        isLoading: false,
        isRefreshing: false,
        lastRefreshedAt: new Date(),
        rateLimit: initialRateLimit.value,
        projects: DEMO_PROJECTS,
        error: null,
      };
    }
    if (isDemoMode) {
      return {
        isLoading: false,
        isRefreshing: false,
        lastRefreshedAt: new Date(),
        rateLimit: {
          remaining: 4892,
          limit: 5000,
          resetAt: new Date(Date.now() + 1000 * 60 * 45),
        },
        projects: DEMO_PROJECTS,
        error: null,
      };
    }
    return {
      isLoading: false,
      isRefreshing: false,
      lastRefreshedAt: null,
      rateLimit: null,
      projects: [],
      error: null,
    };
  });

  const [featureStates, setFeatureStates] = useState<Record<string, FeatureDataState>>(() => {
    if (isDebugMode) {
      return Object.fromEntries(
        dashboardFeatures.map((feature) => {
          const normalScenario = feature.debugScenarios?.find((s) => s.id === 'normal') ?? feature.debugScenarios?.[0];
          return [
            feature.id,
            normalScenario?.state ?? { data: feature.demoData ?? null, error: null, isLoading: false },
          ];
        })
      );
    }
    if (!isDemoMode) return {};
    return Object.fromEntries(
      dashboardFeatures
        .filter((feature) => feature.demoData !== undefined)
        .map((feature) => [feature.id, { data: feature.demoData, error: null, isLoading: false }])
    );
  });
  const featureStatesRef = useRef(featureStates);
  useEffect(() => {
    featureStatesRef.current = featureStates;
  }, [featureStates]);

  const projectsRef = useRef(state.projects);
  useEffect(() => {
    projectsRef.current = state.projects;
  }, [state.projects]);

  const refreshGenerationRef = useRef(0);

  // デバッグモード用の選択状態
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    isDebugMode ? 'healthy' : null
  );
  const [featureScenarioSelections, setFeatureScenarioSelections] = useState<Record<string, string>>(() => {
    if (!isDebugMode) return {};
    return Object.fromEntries(dashboardFeatures.map((f) => [f.id, 'normal']));
  });
  const [rateLimitScenarioId, setRateLimitScenarioId] = useState<string>('healthy');

  // デバッグモード: 全体プリセット選択ハンドラ
  const handleSelectPreset = useCallback((preset: OverallDebugPreset) => {
    setSelectedPresetId(preset.id);
    setRateLimitScenarioId(preset.scenarioIds.rateLimit);

    const rateLimitScenario = RATE_LIMIT_DEBUG_SCENARIOS.find((s) => s.id === preset.scenarioIds.rateLimit);

    setState((prev) => ({
      ...prev,
      rateLimit: rateLimitScenario ? rateLimitScenario.value : prev.rateLimit,
    }));

    const newFeatureSelections: Record<string, string> = {};
    const newFeatureStates: Record<string, FeatureDataState> = {};

    dashboardFeatures.forEach((feature) => {
      const targetScenarioId = (preset.scenarioIds as Record<string, string>)[feature.id] || 'normal';
      const scenario = feature.debugScenarios?.find((s) => s.id === targetScenarioId) ?? feature.debugScenarios?.[0];
      newFeatureSelections[feature.id] = scenario?.id || targetScenarioId;
      if (scenario) {
        newFeatureStates[feature.id] = scenario.state;
      }
    });

    setFeatureScenarioSelections(newFeatureSelections);
    setFeatureStates((prev) => ({ ...prev, ...newFeatureStates }));
  }, []);

  // デバッグモード: 個別 Feature シナリオ選択ハンドラ
  const handleSelectFeatureScenario = useCallback((featureId: string, scenarioId: string) => {
    setSelectedPresetId(null);
    setFeatureScenarioSelections((prev) => ({ ...prev, [featureId]: scenarioId }));

    const targetFeature = dashboardFeatures.find((f) => f.id === featureId);
    const scenario = targetFeature?.debugScenarios?.find((s) => s.id === scenarioId);
    if (scenario) {
      setFeatureStates((prev) => ({
        ...prev,
        [featureId]: scenario.state,
      }));
    }
  }, []);

  // デバッグモード: 個別 Rate Limit シナリオ選択ハンドラ
  const handleSelectRateLimitScenario = useCallback((scenarioId: string) => {
    setSelectedPresetId(null);
    setRateLimitScenarioId(scenarioId);
    const scenario = RATE_LIMIT_DEBUG_SCENARIOS.find((s) => s.id === scenarioId);
    if (scenario) {
      setState((prev) => ({
        ...prev,
        rateLimit: scenario.value,
      }));
    }
  }, []);

  // 初回アクセス（PAT 未設定）の判定（デモ・デバッグモード時はオンボーディング非表示）
  const needsOnboarding = !isMockMode && !settings.pat;

  // データ取得関数
  const refreshData = useCallback(async (isSilent = false) => {
    if (isMockMode) {
      if (!isSilent) {
        setState((prev) => ({ ...prev, isRefreshing: true }));
        setTimeout(() => {
          setState((prev) => ({ ...prev, isRefreshing: false, lastRefreshedAt: new Date() }));
        }, 500);
      }
      return;
    }

    if (!settings.pat || !settings.username) return;

    const currentGeneration = ++refreshGenerationRef.current;

    if (!isSilent) {
      clearRepoRunnersCache();
      clearRepositoryVisibilityCache();
      setState((prev) => ({ ...prev, isRefreshing: true }));
    }

    try {
      const enabledFeatures = dashboardFeatures.filter(
        (feature) => isFeatureEnabled(feature, settings.features)
      );
      const enabledFeatureIds = new Set(enabledFeatures.map((feature) => feature.id));
      setFeatureStates((previous) => {
        const next = { ...previous };
        for (const feature of dashboardFeatures) {
          if (!enabledFeatureIds.has(feature.id)) {
            delete next[feature.id];
          } else {
            const prevData = previous[feature.id]?.data ?? null;
            next[feature.id] = {
              data: prevData,
              error: null,
              // 初回取得時（データ未保持時）のみ isLoading: true にして自動更新時のちらつきを防止
              isLoading: prevData == null,
            };
          }
        }
        return next;
      });

      setState((prev) => ({
        ...prev,
        isLoading: prev.projects.length === 0,
      }));

      // 1. 自分の全リポジトリ（非アーカイブ・最大100件）を 1 回の GraphQL で一括取得
      let ownedProjects: RepositoryDashboardData[] = [];
      let detectedAuthError = false;
      let authErrorMessage: string | null = null;
      const repoFetchErrors: string[] = [];
      try {
        ownedProjects = await fetchViewerOwnedRepositoriesAndPRs(settings.pat);
      } catch (err: any) {
        if (err instanceof GitHubAuthError) {
          detectedAuthError = true;
          authErrorMessage = err.message;
        }
        const errorMsg = err?.message || '所有リポジトリ情報の取得に失敗しました';
        ownedProjects = projectsRef.current.filter(
          (p) => p.owner.toLowerCase() === settings.username.toLowerCase()
        );
        repoFetchErrors.push(errorMsg);
      }

      // 2. 指定された外部リポジトリ（自分のリポジトリ一括取得に含まれないもの）のメタデータを取得
      const ownedMap = new Map(
        ownedProjects.map((p) => [p.fullName.toLowerCase(), p])
      );
      const externalRepoNames = detectedAuthError
        ? []
        : settings.repositories.filter(
            (r) => !ownedMap.has(r.trim().toLowerCase())
          );

      const externalProjects = await Promise.all(
        externalRepoNames.map(async (repoFullName) => {
          const [owner, name] = repoFullName.split('/');
          if (!owner || !name) {
            return {
              owner: '',
              name: '',
              fullName: repoFullName,
              isPrivate: false,
              error: 'リポジトリ名が不正です (owner/repo 形式である必要があります)',
            } as RepositoryDashboardData;
          }
          try {
            return await fetchRepositoryPRs(settings.pat, owner, name);
          } catch (err: any) {
            if (err instanceof GitHubAuthError) {
              detectedAuthError = true;
              authErrorMessage = err.message;
            }
            const prevRepo = projectsRef.current.find(
              (p) => p.fullName.toLowerCase() === repoFullName.toLowerCase()
            );
            return {
              owner,
              name,
              fullName: repoFullName,
              isPrivate: prevRepo?.isPrivate ?? false,
              error: err?.message || 'リポジトリ情報の取得に失敗しました',
            } as RepositoryDashboardData;
          }
        })
      );

      for (const proj of externalProjects) {
        if (proj.error) {
          repoFetchErrors.push(`${proj.fullName}: ${proj.error}`);
        }
      }

      const successfulExternalProjects = externalProjects.filter((p) => !p.error);
      const mergedProjectsMap = new Map<string, RepositoryDashboardData>();
      for (const proj of [...ownedProjects, ...successfulExternalProjects]) {
        const key = proj.fullName.toLowerCase();
        if (!mergedProjectsMap.has(key)) {
          mergedProjectsMap.set(key, proj);
        }
      }
      const mergedProjects = Array.from(mergedProjectsMap.values());

      // リネーム後も正規 fullName で Runner ポーリングできるよう、成功した取得結果の正規名を使用する
      const successfulConfiguredRepoSet = new Set<string>();
      const successfulConfiguredRepos: string[] = [];
      const addSuccessfulConfiguredRepo = (fullName: string) => {
        const key = fullName.trim().toLowerCase();
        if (!key || successfulConfiguredRepoSet.has(key)) return;
        successfulConfiguredRepoSet.add(key);
        successfulConfiguredRepos.push(fullName.trim());
      };

      for (const repoFullName of settings.repositories) {
        const ownedMatch = ownedMap.get(repoFullName.trim().toLowerCase());
        if (ownedMatch) {
          addSuccessfulConfiguredRepo(ownedMatch.fullName);
        }
      }
      for (const proj of successfulExternalProjects) {
        addSuccessfulConfiguredRepo(proj.fullName);
      }

      const combinedRepoError = detectedAuthError
        ? authErrorMessage
        : repoFetchErrors.length > 0
          ? `リポジトリ情報の取得で一部エラーが発生しました: ${repoFetchErrors.join(' / ')}`
          : null;

      if (refreshGenerationRef.current !== currentGeneration) return;
      setHasFetchedRepos(true);
      setIsAuthError(detectedAuthError);

      // 認証エラー時は後続の Feature API リクエストも 401 で失敗するためスキップする
      // グローバルな PAT エラーを各カードへ重複表示しないよう error は null にし、isLoading のみ解除する
      if (detectedAuthError) {
        setPendingRecoveryFeatureIds(enabledFeatures.map((feature) => feature.id));
        setFeatureStates((previous) => {
          const next = { ...previous };
          for (const feature of enabledFeatures) {
            next[feature.id] = {
              data: previous[feature.id]?.data ?? null,
              error: null,
              isLoading: false,
            };
          }
          return next;
        });
        setState((prev) => ({
          ...prev,
          projects: mergedProjects,
          rateLimit: getLatestRateLimit(),
          isLoading: false,
          isRefreshing: false,
          error: combinedRepoError,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        projects: mergedProjects,
        isLoading: false,
        error: combinedRepoError,
      }));

      // 3. アクティブな自分のリポジトリ＋メタデータ取得に成功した手動登録リポジトリを対象に各 Feature を並列取得
      //    （直前の GraphQL 取得で pushedAt/updatedAt が記録済みのため、変化がないランナー0台リポジトリの REST ポーリングは自動スキップされる）
      const activePollingRepos = selectActiveRepositoriesForPolling(
        ownedProjects,
        successfulConfiguredRepos
      );

      await Promise.all(
        enabledFeatures.map(async (feature) => {
          try {
            const data = await feature.loadData({
              pat: settings.pat,
              username: settings.username,
              repositories: activePollingRepos,
              monitoredOrgs: settings.monitoredOrgs || [],
              settings: settings.features[feature.id] ?? {
                enabled: feature.alwaysEnabled ?? feature.defaultEnabled,
                options: {},
              },
              previousData: featureStatesRef.current[feature.id]?.data,
            });
            if (refreshGenerationRef.current !== currentGeneration) return;
            setFeatureStates((previous) => ({
              ...previous,
              [feature.id]: { data, error: null, isLoading: false },
            }));
            setPendingRecoveryFeatureIds((previous) =>
              previous.includes(feature.id)
                ? previous.filter((id) => id !== feature.id)
                : previous
            );
          } catch (err: any) {
            if (refreshGenerationRef.current !== currentGeneration) return;
            console.warn(`Dashboard feature (${feature.id}) fetch failed:`, err);
            setFeatureStates((previous) => ({
              ...previous,
              [feature.id]: {
                data: previous[feature.id]?.data ?? null,
                error: err.message || '機能データの取得に失敗しました',
                isLoading: false,
              },
            }));
            setPendingRecoveryFeatureIds((previous) =>
              previous.includes(feature.id)
                ? previous.filter((id) => id !== feature.id)
                : previous
            );
          }
        })
      );

      if (refreshGenerationRef.current !== currentGeneration) return;
      setState((prev) => ({
        ...prev,
        rateLimit: getLatestRateLimit(),
        lastRefreshedAt: new Date(),
        isRefreshing: false,
        error: combinedRepoError,
      }));
    } catch (err: any) {
      if (refreshGenerationRef.current !== currentGeneration) return;
      console.error('Refresh error:', err);
      setState((prev) => ({
        ...prev,
        isLoading: false,
        isRefreshing: false,
        error: err.message || 'データの取得中にエラーが発生しました',
      }));
    }
  }, [
    settings.pat,
    settings.username,
    settings.repositories,
    settings.features,
    settings.monitoredOrgs,
  ]);

  // 設定変更または初回ロード時のデータ取得
  useEffect(() => {
    if (settings.pat && settings.username) {
      refreshData();
    }
  }, [
    settings.pat,
    settings.username,
    settings.repositories,
    settings.features,
    settings.monitoredOrgs,
    refreshData,
  ]);

  // 自動更新タイマーの設定
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (settings.refreshIntervalSec > 0 && settings.pat && !isMockMode) {
      timerRef.current = window.setInterval(() => {
        refreshData(true);
      }, settings.refreshIntervalSec * 1000);
    }

    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
      }
    };
  }, [settings.refreshIntervalSec, settings.pat, isMockMode, refreshData]);

  // オンボーディング完了ハンドラ
  const handleOnboardingComplete = (pat: string, username: string) => {
    const updated: AppSettings = {
      ...settings,
      pat,
      username,
    };
    saveSettings(updated);
    setSettings(updated);
  };

  // 設定保存ハンドラ
  const handleSaveSettings = (newSettings: AppSettings) => {
    saveSettings(newSettings);
    setSettings(newSettings);

    // 既存の自動取得済み所有リポジトリを維持しつつ、外部リポジトリを新しい順序に即座に並べ替える
    setState((prev) => {
      const ownedProjects = prev.projects.filter(
        (p) =>
          newSettings.username &&
          p.owner.toLowerCase() === newSettings.username.toLowerCase()
      );
      const ownedSet = new Set(ownedProjects.map((p) => p.fullName.toLowerCase()));
      const repoMap = new Map(
        prev.projects.map((p) => [p.fullName.toLowerCase(), p])
      );
      const reorderedExternal = newSettings.repositories
        .filter((name) => !ownedSet.has(name.toLowerCase()))
        .map((name) => repoMap.get(name.toLowerCase()))
        .filter((p): p is RepositoryDashboardData => Boolean(p));
      return { ...prev, projects: [...ownedProjects, ...reorderedExternal] };
    });
  };

  // ログアウト / リセットハンドラ
  const handleLogout = () => {
    if (window.confirm('ダッシュボードの設定とトークンを消去して初期化しますか？')) {
      refreshGenerationRef.current += 1;
      clearSettings();
      clearRepoRunnersCache();
      clearRepositoryVisibilityCache();
      setSettings({
        ...createDefaultSettings(),
      });
      setFeatureStates({});
      setHasFetchedRepos(false);
      setIsAuthError(false);
      setPendingRecoveryFeatureIds([]);
      setState({
        isLoading: false,
        isRefreshing: false,
        lastRefreshedAt: null,
        rateLimit: null,
        projects: [],
        error: null,
      });
      setIsSettingsOpen(false);
    }
  };

  const validProjects = state.projects.filter((p) => !p.error && Boolean(p.owner));
  const effectiveMonitoredRepos = hasFetchedRepos
    ? validProjects.map((p) => p.fullName)
    : validProjects.length > 0
      ? validProjects.map((p) => p.fullName)
      : settings.repositories;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col selection:bg-indigo-500/30 selection:text-indigo-200">
      {/* Header */}
      <Header
        username={settings.username}
        isRefreshing={state.isRefreshing}
        lastRefreshedAt={state.lastRefreshedAt}
        rateLimit={state.rateLimit}
        viewMode={viewMode}
        onToggleViewMode={handleToggleViewMode}
        onRefresh={() => refreshData()}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Debug Mode Controller */}
      {isDebugMode && (
        <DebugBar
          features={dashboardFeatures}
          selectedPresetId={selectedPresetId}
          featureScenarioSelections={featureScenarioSelections}
          rateLimitScenarioId={rateLimitScenarioId}
          onSelectPreset={handleSelectPreset}
          onSelectFeatureScenario={handleSelectFeatureScenario}
          onSelectRateLimitScenario={handleSelectRateLimitScenario}
        />
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        {isDemoMode && (
          <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500" />
              </span>
              <span>
                <strong className="font-semibold text-indigo-200">デモモード表示中:</strong>{' '}
                サンプルデータで各機能をプレビューしています（実際の GitHub API 通信は行われません）。
              </span>
            </div>
            <a
              href="./"
              className="inline-flex items-center gap-1 font-medium text-indigo-400 hover:text-indigo-300 hover:underline shrink-0"
            >
              通常モード（PAT入力）へ戻る &rarr;
            </a>
          </div>
        )}

        {state.error && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-sm flex items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
            <span>{state.error}</span>
          </div>
        )}

        {/* Dashboard Status Highlights */}
        {(() => {
          const enabledDashboardFeatures = dashboardFeatures.filter((feature) =>
            isFeatureEnabled(feature, settings.features)
          );
          const featureErrors = Array.from(
            new Set(
              enabledDashboardFeatures.flatMap((feature) => {
                const featureState = featureStates[feature.id];
                const extractedErrors =
                  featureState?.data == null ? [] : (feature.getErrors?.(featureState.data) ?? []);
                return [
                  ...(featureState?.error ? [featureState.error] : []),
                  ...extractedErrors,
                ];
              })
            )
          );
          const hasExplicitFeatureLoading = enabledDashboardFeatures.some((feature) =>
            Boolean(featureStates[feature.id]?.isLoading)
          );
          const hasPendingRecovery = enabledDashboardFeatures.some((feature) =>
            pendingRecoveryFeatureIds.includes(feature.id)
          );
          const isSummaryPending =
            !isAuthError &&
            (hasExplicitFeatureLoading ||
              hasPendingRecovery ||
              (!isMockMode &&
                (!hasFetchedRepos ||
                  enabledDashboardFeatures.some((feature) => {
                    const featureState = featureStates[feature.id];
                    return Boolean(!featureState?.error && featureState?.data == null);
                  }))));

          return (
            <DashboardSummaryBar
              systemError={state.error}
              isAuthError={isAuthError}
              onOpenSettings={() => setIsSettingsOpen(true)}
              featureErrors={isAuthError ? [] : featureErrors}
              isPending={isSummaryPending}
              featureAlerts={
                isAuthError || hasPendingRecovery
                  ? []
                  : enabledDashboardFeatures.flatMap((feature) => {
                      const data = featureStates[feature.id]?.data;
                      return data == null ? [] : (feature.getAlerts?.(data) ?? []);
                    })
              }
            />
          );
        })()}

        {/* GitHub Section (Pattern B: セクション見出し + カード群) */}
        <section aria-label="GitHub" className="space-y-4 sm:space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-200 shadow-sm">
                <FolderGit2 className="w-4 h-4 text-indigo-400" />
              </div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-100">
                GitHub
              </h2>
              {settings.username && (
                <span className="text-xs text-slate-400">
                  Logged in as <span className="text-slate-200 font-medium font-mono">@{settings.username}</span>
                </span>
              )}
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-900/90 text-slate-400 border border-slate-800">
                {effectiveMonitoredRepos.length} {effectiveMonitoredRepos.length === 1 ? 'repo' : 'repos'}
              </span>
            </div>
            <div className="hidden sm:block flex-1 h-px bg-gradient-to-r from-slate-800 via-slate-800/50 to-transparent" />
            {state.rateLimit && (
              <div
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-300 cursor-help shrink-0"
                title={`GitHub API レート制限の残数（1時間上限: ${state.rateLimit.limit}回）\n枠のリセット予定: ${state.rateLimit.resetAt.toLocaleTimeString()}`}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>API残数:</span>
                <span className="font-mono font-medium text-slate-100">
                  {state.rateLimit.remaining}
                </span>
                <span className="text-slate-500">/ {state.rateLimit.limit}</span>
              </div>
            )}
          </div>

          {dashboardFeatures.map((feature) => {
            if (!isFeatureEnabled(feature, settings.features)) return null;
            const FeatureCard = feature.Card;
            return (
              <FeatureCard
                key={feature.id}
                state={featureStates[feature.id] ?? { data: null, error: null, isLoading: false }}
                isCompact={viewMode === 'compact'}
              />
            );
          })}
        </section>
      </main>

      {/* Footer */}
      <footer className="mt-auto py-6 border-t border-slate-900 text-center text-xs text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <span>Personal Dev Dashboard</span>
          <a
            href="https://github.com/asabon/personal-dev-dashboard/releases"
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[11px] text-slate-400 hover:text-indigo-400 transition-colors"
          >
            v{__APP_VERSION__}
          </a>
          <span>•</span>
          <a
            href="https://github.com/asabon/personal-dev-dashboard"
            target="_blank"
            rel="noreferrer"
            className="hover:text-slate-400 transition-colors"
          >
            GitHub
          </a>
        </div>
      </footer>

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        onClose={() => setIsSettingsOpen(false)}
        onSave={handleSaveSettings}
        onLogout={handleLogout}
      />

      {/* Onboarding Modal */}
      {needsOnboarding && (
        <OnboardingModal onComplete={handleOnboardingComplete} />
      )}
    </div>
  );
}

export default App;
