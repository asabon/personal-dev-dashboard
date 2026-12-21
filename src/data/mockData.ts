import type {
  ActionsUsage,
  ActionsUsageItem,
  AppSettings,
  RepositoryDashboardData,
  SelfHostedRunner,
} from '../types';
import {
  ACTIONS_USAGE_FEATURE_ID,
  SELF_HOSTED_RUNNERS_FEATURE_ID,
} from '../features/ids';

export const DEMO_SETTINGS: AppSettings = {
  pat: 'demo-mock-token',
  username: 'demo-developer',
  repositories: [
    'asabon/personal-dev-dashboard',
    'octocat/frontend-app',
    'octocat/api-gateway',
  ],
  refreshIntervalSec: 60,
  features: {
    [ACTIONS_USAGE_FEATURE_ID]: { enabled: true, options: {} },
    [SELF_HOSTED_RUNNERS_FEATURE_ID]: { enabled: true, options: {} },
  },
  monitoredOrgs: ['demo-org'],
};

export const DEMO_USAGE: ActionsUsage = {
  accountName: 'demo-developer',
  accountType: 'user',
  totalMinutesUsed: 550,
  includedMinutes: 2000,
  usagePercentage: 28,
  breakdown: {
    ubuntu: 550,
    macOS: 0,
    windows: 0,
  },
  lastUpdated: new Date().toISOString(),
  aggregationMode: 'private-only',
  grossTotalMinutesUsed: 980,
  publicMinutesExcluded: 430,
};

export const DEMO_ORG_USAGE: ActionsUsage = {
  accountName: 'demo-org',
  accountType: 'org',
  totalMinutesUsed: 1240,
  includedMinutes: 2000,
  usagePercentage: 62,
  breakdown: {
    ubuntu: 1100,
    macOS: 140,
    windows: 0,
  },
  lastUpdated: new Date().toISOString(),
  aggregationMode: 'private-only',
  grossTotalMinutesUsed: 1540,
  publicMinutesExcluded: 300,
};

export const DEMO_USAGE_MAP: Record<string, ActionsUsageItem> = {
  'demo-developer': {
    usage: DEMO_USAGE,
    error: null,
  },
  'demo-org': {
    usage: DEMO_ORG_USAGE,
    error: null,
  },
};

export const DEMO_PROJECTS: RepositoryDashboardData[] = [
  {
    owner: 'asabon',
    name: 'personal-dev-dashboard',
    fullName: 'asabon/personal-dev-dashboard',
    isPrivate: false,
  },
  {
    owner: 'octocat',
    name: 'frontend-app',
    fullName: 'octocat/frontend-app',
    isPrivate: true,
  },
  {
    owner: 'octocat',
    name: 'api-gateway',
    fullName: 'octocat/api-gateway',
    isPrivate: true,
  },
];

export const DEMO_RUNNERS: SelfHostedRunner[] = [
  {
    id: 101,
    name: 'gpu-worker-node-01',
    os: 'Linux',
    status: 'online',
    busy: false,
    labels: ['self-hosted', 'Linux', 'X64', 'gpu-nvidia'],
    scopeType: 'org',
    scopeName: 'demo-org',
  },
  {
    id: 102,
    name: 'm2-mac-builder-02',
    os: 'macOS',
    status: 'online',
    busy: true,
    labels: ['self-hosted', 'macOS', 'ARM64', 'xcode-16'],
    scopeType: 'org',
    scopeName: 'demo-org',
  },
  {
    id: 103,
    name: 'ci-backup-box-03',
    os: 'Linux',
    status: 'offline',
    busy: false,
    labels: ['self-hosted', 'Linux', 'X64'],
    scopeType: 'repo',
    scopeName: 'octocat/frontend-app',
  },
];
