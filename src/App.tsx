import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, FolderGit2, AlertCircle, ShieldCheck } from 'lucide-react';
import type {
  AppSettings,
  DashboardState,
  RepositoryDashboardData,
} from './types';
import { loadSettings, saveSettings, clearSettings, createDefaultSettings } from './services/storage';
import {
  clearRepositoryVisibilityCache,
  clearWorkflowRunsCache,
  fetchRepositoryPRs,
  fetchViewerOwnedRepositoriesAndPRs,
  getLatestRateLimit,
  selectActiveRepositoriesForPolling,
} from './services/githubApi';
import { Header } from './components/Header';
import { DashboardSummaryBar } from './components/DashboardSummaryBar';
import { RepositoriesCard } from './components/RepositoriesCard';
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
  REPOSITORIES_DEBUG_SCENARIOS,
  RATE_LIMIT_DEBUG_SCENARIOS,
  OVERALL_DEBUG_PRESETS,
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
      const initialRepos = REPOSITORIES_DEBUG_SCENARIOS.find((s) => s.id === 'normal') ?? REPOSITORIES_DEBUG_SCENARIOS[0];
      const initialRateLimit = RATE_LIMIT_DEBUG_SCENARIOS.find((s) => s.id === 'healthy') ?? RATE_LIMIT_DEBUG_SCENARIOS[0];
      return {
        isLoading: initialRepos.value.isLoading,
        isRefreshing: false,
        lastRefreshedAt: new Date(),
        rateLimit: initialRateLimit.value,
        projects: initialRepos.value.projects,
        error: initialRepos.value.error,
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
  const [repositoriesScenarioId, setRepositoriesScenarioId] = useState<string>('normal');
  const [rateLimitScenarioId, setRateLimitScenarioId] = useState<string>('healthy');

  // デバッグモード: 全体プリセット選択ハンドラ
  const handleSelectPreset = useCallback((preset: OverallDebugPreset) => {
    setSelectedPresetId(preset.id);
    setRepositoriesScenarioId(preset.scenarioIds.repositories);
    setRateLimitScenarioId(preset.scenarioIds.rateLimit);

    const repoScenario = REPOSITORIES_DEBUG_SCENARIOS.find((s) => s.id === preset.scenarioIds.repositories);
    const rateLimitScenario = RATE_LIMIT_DEBUG_SCENARIOS.find((s) => s.id === preset.scenarioIds.rateLimit);

    setState((prev) => ({
      ...prev,
      ...(repoScenario ? repoScenario.value : {}),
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

  // デバッグモード: 個別 Repositories シナリオ選択ハンドラ
  const handleSelectRepositoriesScenario = useCallback((scenarioId: string) => {
    setSelectedPresetId(null);
    setRepositoriesScenarioId(scenarioId);
    const scenario = REPOSITORIES_DEBUG_SCENARIOS.find((s) => s.id === scenarioId);
    if (scenario) {
      setState((prev) => ({
        ...prev,
        projects: scenario.value.projects,
        isLoading: scenario.value.isLoading,
        error: scenario.value.error,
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
      clearWorkflowRunsCache();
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

      // 1. 自分の全リポジトリ（非アーカイブ・最大100件）と Open PR / CI を 1 回の GraphQL で一括取得
      let ownedProjects: RepositoryDashboardData[] = [];
      let ownedErrorProject: RepositoryDashboardData | null = null;
      try {
        ownedProjects = await fetchViewerOwnedRepositoriesAndPRs(settings.pat);
      } catch (err: any) {
        const errorMsg = err?.message || '所有リポジトリ情報の取得に失敗しました';
        ownedProjects = projectsRef.current.filter(
          (p) => p.owner.toLowerCase() === settings.username.toLowerCase()
        );
        ownedErrorProject = {
          owner: '',
          name: settings.username,
          fullName: settings.username,
          isPrivate: false,
          pullRequests: [],
          error: errorMsg,
        };
      }

      // 2. 指定された外部リポジトリ（自分のリポジトリ一括取得に含まれないもの）の PR / CI を取得
      const ownedMap = new Map(
        ownedProjects.map((p) => [p.fullName.toLowerCase(), p])
      );
      const externalRepoNames = settings.repositories.filter(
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
              pullRequests: [],
              error: 'リポジトリ名が不正です (owner/repo 形式である必要があります)',
            } as RepositoryDashboardData;
          }
          try {
            return await fetchRepositoryPRs(settings.pat, owner, name);
          } catch (err: any) {
            const prevRepo = projectsRef.current.find(
              (p) => p.fullName.toLowerCase() === repoFullName.toLowerCase()
            );
            return {
              owner,
              name,
              fullName: repoFullName,
              isPrivate: prevRepo?.isPrivate ?? false,
              pullRequests: prevRepo?.pullRequests ?? [],
              error: err?.message || 'リポジトリ情報の取得に失敗しました',
            } as RepositoryDashboardData;
          }
        })
      );

      const mergedProjects: RepositoryDashboardData[] = [
        ...(ownedErrorProject ? [ownedErrorProject] : []),
        ...ownedProjects,
        ...externalProjects,
      ];

      if (refreshGenerationRef.current !== currentGeneration) return;
      setState((prev) => ({ ...prev, projects: mergedProjects, isLoading: false }));

      // 3. アクティブな自分のリポジトリ＋指定された外部リポジトリを対象に各 Feature を並列取得
      //    （直前の GraphQL 取得で pushedAt/updatedAt が記録済みのため、変化がないリポジトリの REST ポーリングは自動スキップされる）
      const activePollingRepos = selectActiveRepositoriesForPolling(
        ownedProjects,
        settings.repositories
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
          }
        })
      );

      if (refreshGenerationRef.current !== currentGeneration) return;
      setState((prev) => ({
        ...prev,
        rateLimit: getLatestRateLimit(),
        lastRefreshedAt: new Date(),
        isRefreshing: false,
        error: null,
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
      clearWorkflowRunsCache();
      clearRepositoryVisibilityCache();
      setSettings({
        ...createDefaultSettings(),
      });
      setFeatureStates({});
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

  const effectiveMonitoredRepos =
    state.projects.length > 0
      ? state.projects.map((p) => p.fullName)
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
          repositoriesScenarioId={repositoriesScenarioId}
          rateLimitScenarioId={rateLimitScenarioId}
          onSelectPreset={handleSelectPreset}
          onSelectFeatureScenario={handleSelectFeatureScenario}
          onSelectRepositoriesScenario={handleSelectRepositoriesScenario}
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
        <DashboardSummaryBar
          projects={state.projects}
          featureAlerts={dashboardFeatures.flatMap((feature) => {
            if (!isFeatureEnabled(feature, settings.features)) return [];
            const data = featureStates[feature.id]?.data;
            return data == null ? [] : (feature.getAlerts?.(data) ?? []);
          })}
        />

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

          {/* Open PRs Section */}
          <RepositoriesCard
            repositories={effectiveMonitoredRepos}
            projects={state.projects}
            isLoading={state.isLoading}
            isCompact={viewMode === 'compact'}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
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
