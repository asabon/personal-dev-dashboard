import type { RateLimitInfo } from '../services/githubApi';

export interface DebugScenarioOption<T> {
  id: string;
  label: string;
  category?: string;
  value: T;
}

export const RATE_LIMIT_DEBUG_SCENARIOS: DebugScenarioOption<RateLimitInfo>[] = [
  {
    id: 'healthy',
    category: 'API 残量',
    label: '潤沢 (4892 / 5000)',
    value: {
      remaining: 4892,
      limit: 5000,
      resetAt: new Date(Date.now() + 1000 * 60 * 45),
    },
  },
  {
    id: 'low',
    category: 'API 残量',
    label: '残少 (15 / 5000)',
    value: {
      remaining: 15,
      limit: 5000,
      resetAt: new Date(Date.now() + 1000 * 60 * 10),
    },
  },
  {
    id: 'exhausted',
    category: 'API 残量',
    label: '枯渇 (0 / 5000)',
    value: {
      remaining: 0,
      limit: 5000,
      resetAt: new Date(Date.now() + 1000 * 60 * 25),
    },
  },
];

export interface OverallDebugPreset {
  id: string;
  label: string;
  badgeTone: 'emerald' | 'amber' | 'rose' | 'slate' | 'violet';
  scenarioIds: {
    actionsUsage: string;
    selfHostedRunners: string;
    rateLimit: string;
  };
}

export const OVERALL_DEBUG_PRESETS: OverallDebugPreset[] = [
  {
    id: 'healthy',
    label: '健全 (Healthy)',
    badgeTone: 'emerald',
    scenarioIds: {
      actionsUsage: 'normal',
      selfHostedRunners: 'all-idle',
      rateLimit: 'healthy',
    },
  },
  {
    id: 'warning',
    label: '警告 (Warning)',
    badgeTone: 'amber',
    scenarioIds: {
      actionsUsage: 'warning',
      selfHostedRunners: 'offline-running',
      rateLimit: 'healthy',
    },
  },
  {
    id: 'critical',
    label: '障害・枯渇 (Critical)',
    badgeTone: 'rose',
    scenarioIds: {
      actionsUsage: 'critical',
      selfHostedRunners: 'all-offline',
      rateLimit: 'low',
    },
  },
  {
    id: 'empty',
    label: '空状態 (Empty)',
    badgeTone: 'slate',
    scenarioIds: {
      actionsUsage: 'empty',
      selfHostedRunners: 'empty',
      rateLimit: 'healthy',
    },
  },
  {
    id: 'error',
    label: 'API 障害 (Error)',
    badgeTone: 'violet',
    scenarioIds: {
      actionsUsage: 'error',
      selfHostedRunners: 'error',
      rateLimit: 'exhausted',
    },
  },
];
